import { requestLanguage, say } from "./language.ts";
import { load } from "cheerio";
import { execMeter } from "./usage.ts";
import type { Service } from "./service.ts";
import { uid, now, type Row } from "./db.ts";
import { chooseRepos, type Repo } from "./main-model.ts";
import { nextSlot, post, stamp } from "./main-conversation.ts";

const source = "https://github.com/trending";
export function trendingRepos(html: string): Repo[] {
  const $ = load(html),
    seen = new Set<string>(),
    repos: Repo[] = [];
  $("article.Box-row").each((_, row) => {
    const path = $(row).find("h2 a").attr("href") || "";
    if (!/^\/[\w.-]+\/[\w.-]+$/.test(path) || seen.has(path.toLowerCase()))
      return;
    seen.add(path.toLowerCase());
    repos.push({
      id: path.slice(1),
      description: $(row).find("p").first().text().trim().slice(0, 400),
    });
  });
  if (!repos.length) throw Error(say("Could not parse the GitHub Trending list"));
  return repos;
}
async function fetchTrending() {
  const r = await fetch(source, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { Accept: "text/html" },
  });
  if (!r.ok) throw Error(say("GitHub returned {0}", r.status));
  const reader = r.body?.getReader();
  if (!reader) throw Error(say("Empty trending list"));
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > 3_000_000) {
      await reader.cancel();
      throw Error(say("Trending list is too large"));
    }
    chunks.push(value);
  }
  return trendingRepos(Buffer.concat(chunks).toString("utf8"));
}

// Native reminders and source checks are independent of the Codex run queue:
// a slow fetch or ranking call must not hold a due reminder or a progress query.
export class MainAgenda {
  s: Service;
  fetchRepos: () => Promise<Repo[]>;
  choose: typeof chooseRepos;
  active = new Map<string, Promise<void>>();
  timer?: ReturnType<typeof setInterval>;
  constructor(s: Service, fetchRepos = fetchTrending, choose = chooseRepos) {
    this.s = s;
    this.fetchRepos = fetchRepos;
    this.choose = choose;
  }
  start() {
    this.timer = setInterval(() => this.tick(), 1000);
  }
  async stop() {
    clearInterval(this.timer);
    await Promise.allSettled(this.active.values());
  }
  tick(at = new Date()) {
    const { db } = this.s;
    const due = db.all(
      `SELECT t.*,g.title,g.description,g.constraints_json,g.updated FROM main_tasks t JOIN goals g ON g.id=t.goal_id
      WHERE g.state='active' AND (t.mode!='work' OR g.id IN (SELECT id FROM dispatchable_goals)) AND t.next_at<=? ORDER BY t.next_at`,
      at.toISOString(),
    );
    for (const t of due) {
      if (t.mode === "trending") {
        if (this.active.has(t.goal_id) || this.active.size >= 2) continue;
        const task = requestLanguage.run(t.language, () => this.watch(t, at)).finally(() =>
          this.active.delete(t.goal_id),
        );
        this.active.set(t.goal_id, task);
        void task.catch((err) =>
          console.error(
            "热榜处理失败",
            err instanceof Error ? err.name : "error",
          ),
        );
      } else
        requestLanguage.run(t.language, () => db.tx(() => {
          if (t.mode === "reminder") {
            const late = +at - Date.parse(t.next_at) > 60_000;
            post(
              db,
              "assistant",
              "reminder",
              say("{0}: {1}", late ? say("Delayed reminder (scheduled for ") + stamp(t.next_at) + say(")") : say("Reminder"), t.description),
              [t.goal_id],
              `remind:${t.goal_id}:${t.next_at}`,
            );
            if (t.cadence === "once")
              db.run(
                "UPDATE goals SET state='completed',updated=? WHERE id=?",
                now(),
                t.goal_id,
              );
          } else {
            // The original dispatch already covers work that was due while
            // its directory was unavailable. Resume the normal cadence.
            if (
              t.cadence !== "once" &&
              db.one(
                "SELECT 1 FROM directory_holds WHERE goal_id=? AND resolved_at>=? LIMIT 1",
                t.goal_id,
                t.next_at,
              )
            ) {
              db.run(
                "UPDATE main_tasks SET next_at=? WHERE goal_id=?",
                this.next(t, at),
                t.goal_id,
              );
              return;
            }
            const limits = {
              ...this.s.config(),
              ...JSON.parse(
                db.one(
                  "SELECT config FROM goal_limits WHERE goal_id=?",
                  t.goal_id,
                )?.config || "{}",
              ),
            };
            const day = new Date(at);
            day.setHours(0, 0, 0, 0);
            const count = db.must(
              "SELECT count(*) n FROM agent_runs WHERE goal_id=? AND created>=?",
              t.goal_id,
              day.toISOString(),
            ).n;
            const last = db.one(
              "SELECT finished FROM agent_runs WHERE goal_id=? ORDER BY created DESC LIMIT 1",
              t.goal_id,
            );
            if (
              count >= limits.budget ||
              (last &&
                (!last.finished ||
                  +at - Date.parse(last.finished) <
                    limits.cooldown * 60_000)) ||
              db.one(
                "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN('queued','dispatching')",
                t.goal_id,
              )
            ) {
              db.run(
                "UPDATE main_tasks SET next_at=?,last_note=? WHERE goal_id=?",
                new Date(+at + 60_000).toISOString(),
                say("Waiting for current work, cooldown, or run quota"),
                t.goal_id,
              );
              return;
            }
            db.run(
              "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,workload,image_message) VALUES(?,?,'goal',?,?,?,'queued',?,?)",
              uid(),
              t.goal_id,
              t.goal_id,
              t.description,
              now(),
              t.workload ?? null,
              t.image_message,
            );
          }
          db.run(
            "UPDATE main_tasks SET next_at=?,attempted=?,last_note=? WHERE goal_id=?",
            this.next(t, at),
            at.toISOString(),
            t.mode === "reminder" ? say("Reminder sent in main chat") : say("Work queued"),
            t.goal_id,
          );
        }));
    }
  }
  private next(t: Row, at: Date) {
    return t.cadence === "once" ? null : nextSlot(t.cadence, t.clock, at, t.second_clock);
  }
  private current(t: Row) {
    return this.s.db.one(
      `SELECT 1 FROM goals g JOIN main_tasks t ON t.goal_id=g.id WHERE g.id=? AND g.state='active' AND t.next_at=? AND g.updated=? AND g.constraints_json=?`,
      t.goal_id,
      t.next_at,
      t.updated,
      t.constraints_json,
    );
  }
  private async watch(t: Row, at: Date) {
    const { db } = this.s,
      checked = at.toISOString();
    db.run(
      "UPDATE main_tasks SET attempted=? WHERE goal_id=?",
      checked,
      t.goal_id,
    );
    let phase = say("read the trending list");
    try {
      const items = await this.fetchRepos();
      phase = say("filter repositories");
      const prior = db.all(
        "SELECT item FROM main_notified WHERE goal_id=?",
        t.goal_id,
      );
      const known = new Set(prior.map((r) => r.item));
      const previous = db.one(
        "SELECT snapshot,preferences FROM main_observations WHERE goal_id=? ORDER BY checked DESC LIMIT 1",
        t.goal_id,
      );
      const seen = new Map<string, string>(
        previous && previous.preferences === t.constraints_json
          ? JSON.parse(previous.snapshot).map((i: Repo) => [
              i.id.toLowerCase(),
              i.description,
            ])
          : [],
      );
      const candidates =
        t.notify === "changes"
          ? items.filter(
              (i) =>
                !known.has(i.id.toLowerCase()) &&
                seen.get(i.id.toLowerCase()) !== i.description,
            )
          : items;
      const picks = candidates.length
        ? await this.choose(
            t.description + "\n" + JSON.parse(t.constraints_json).join("\n"),
            candidates,
            execMeter(db, t.goal_id),
          )
        : [];
      if (!this.current(t)) return;
      db.tx(() => {
        db.run(
          "INSERT INTO main_observations VALUES(?,?,?,?,?,?)",
          t.goal_id,
          t.next_at,
          checked,
          source,
          JSON.stringify(items),
          t.constraints_json,
        );
        const note = picks.length
          ? say("Recommendations: {0}.", picks.length)
          : say("Check complete. No new repositories matched.");
        if (picks.length || t.notify === "always") {
          const body = say("{0}\n\n{1}\n\n[Source: GitHub Trending]({2}) · {3}", note, picks.map((p) => say("- [{0}](https://github.com/{1}): {2}", p.id, p.id, p.reason)).join("\n"), source, stamp(checked));
          const msg = post(
            db,
            "assistant",
            "result",
            body,
            [t.goal_id],
            `watch:${t.goal_id}:${t.next_at}`,
          );
          for (const p of picks)
            db.run(
              "INSERT OR IGNORE INTO main_notified VALUES(?,?,?)",
              t.goal_id,
              p.id.toLowerCase(),
              msg,
            );
        }
        db.run(
          "UPDATE main_tasks SET next_at=?,succeeded=?,last_note=?,failures=0 WHERE goal_id=?",
          this.next(t, at),
          checked,
          note,
          t.goal_id,
        );
      });
    } catch {
      if (!this.current(t)) return;
      db.tx(() => {
        const count = t.failures + 1,
          note = say("Could not {0}. New matches are unknown.", phase);
        if (count === 3)
          post(
            db,
            "assistant",
            "problem",
            say("{0}: Three consecutive checks failed. {1}", t.title, t.succeeded ? say("Last successful check: ") + stamp(t.succeeded) + say(".") : say("No successful checks yet.")),
            [t.goal_id],
            `watch-failed:${t.goal_id}:${t.next_at}`,
          );
        const next =
          count < 3
            ? new Date(+at + 60_000 * count).toISOString()
            : this.next(t, at);
        db.run(
          "UPDATE main_tasks SET next_at=?,last_note=?,failures=? WHERE goal_id=?",
          next,
          note,
          count,
          t.goal_id,
        );
      });
    }
  }
}

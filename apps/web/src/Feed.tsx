import { locale, msg, serviceLabel } from "./i18n.ts";
import React, { useState } from "react";
import { Markdown } from "./Markdown.tsx";
import { arrangeBriefing } from "./briefing-order.ts";
import { decisionCopy } from "./decision-copy.ts";
import { Delivery } from "./Commission.tsx";
import {
  CheckCheck,
  TriangleAlert,
  Check,
  FileCheck2,
  GitBranch,
  ChevronDown,
  MessageSquare,
  ClipboardCheck,
  Clock3,
  ArrowUpRight,
} from "lucide-react";
import {
  useLoad,
  useData,
  api,
  dt,
  clock,
  Head,
  Badge,
  Provider,
  Status,
  Action,
  useApp,
  type Data,
} from "./lib.tsx";
export function Evidence({ id, until }: { id: string; until?: number }) {
  const { data, error } = useData(
    "/stories/" + id + "/events" + (until ? "?until=" + until : ""),
  );
  if (!data) return <Status error={error} />;
  return (
    <div className="evidence">
      {data.map((e) => (
        <div key={e.id}>
          <time>{clock(e.received)}</time>{" "}
          {e.type === "agent.message" ? <Markdown text={e.title} /> : e.title}{" "}
          <a href={"#run/" + e.run_id}>{msg("View run")}</a>
        </div>
      ))}
    </div>
  );
}
export function Story({
  s,
  until,
  digest = false,
}: {
  s: Data;
  until?: number;
  digest?: boolean;
}) {
  const [expanded, set] = useState(false),
    { chat } = useApp();
  const Icon =
    s.category === "risk"
      ? TriangleAlert
      : s.category === "outcome"
        ? FileCheck2
        : GitBranch;
  return (
    <article className="story">
      <div className={"tile " + s.category}>
        <Icon size={19} />
      </div>
      <div className="story-main">
        <div className="story-title">
          {s.category === "insight" && digest ? (
            <div>
              <strong>{s.goal}{msg(" · Assistant reply")}</strong>
              <Markdown
                text={(s.summary || s.title).split(/\n\s*\n/)[0].slice(0, 350)}
              />
              {(s.summary || s.title).length >
                (s.summary || s.title).split(/\n\s*\n/)[0].slice(0, 350)
                  .length && (
                <details>
                  <summary>{msg("Read more")}</summary>
                  <Markdown text={s.summary || s.title} />
                </details>
              )}
            </div>
          ) : s.category === "insight" ? (
            <Markdown text={s.summary || s.title} />
          ) : (
            <strong>
              {digest && s.title.startsWith("文件变更 · ")
                ? msg("Updated project file: ") + s.title.split("/").pop()
                : s.title}
            </strong>
          )}
          {digest && s.category === "insight" ? null : (
            <Badge value={s.verification} />
          )}
        </div>
        <div className="meta">
          <a href={"#goal/" + s.goal_id}>{s.goal || msg("View goal")}</a>
          <span>·</span>
          <time>{dt(s.updated)}</time>
          <Provider value={s.provider} />
        </div>
        <div className="links">
          <button onClick={() => set(!expanded)} aria-expanded={expanded}>
            <ChevronDown size={14} /> {expanded ? msg("Hide evidence") : msg("Show evidence")}
          </button>
          <button
            onClick={() =>
              chat({
                kind: "story",
                ref: s.id,
                goalId: s.goal_id,
                title: s.title,
              })
            }
          >
            <MessageSquare size={13} />{msg(" Follow up")}</button>
        </div>
        {expanded && <Evidence id={s.id} until={until} />}
      </div>
    </article>
  );
}
export function Today() {
  const [win, setWin] = useState("since"),
    [snapshot, setSnapshot] = useState(""),
    { notice } = useApp();
  const { data: b, error } = useLoad<Data>(
    "brief/" + win + "/" + snapshot,
    () =>
      snapshot
        ? api("/briefings/" + snapshot)
        : api("/briefings/generate", { window: win }),
  );
  const history = useData("/briefings?limit=20");
  const ordered = b && arrangeBriefing(b.sections);
  const reportRuns = new Set((b?.reports || []).map((r: Data) => r.run_id));
  const results = [
    ...(b?.native || []).map((m: Data) => ({ ...m, native: true })),
    ...(b?.reports || []).map((r: Data) => ({ ...r, delivery: true })),
    ...(ordered?.highlights || []).filter(
      (s) =>
        !reportRuns.has(s.run_id) && (!b?.reports || s.category === "outcome"),
    ),
  ].sort(
    (a, b) =>
      b.updated.localeCompare(a.updated) ||
      (b.last_seq || b.seq) - (a.last_seq || a.seq),
  );
  const date = new Date();
  const labels: Record<string, string> = {
    since: msg("Since last read"),
    today: msg("Today"),
    week: msg("Last seven days"),
  };
  return (
    <>
      <Head
        title={msg("Daily briefing")}
        sub={date.toLocaleDateString(locale(), {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "long",
        })}
      >
        <button className="primary" onClick={() => (location.hash = "chat")}>{msg("Give an assignment")}</button>
      </Head>
      <div className="toolbar">
        <div className="tabs">
          {Object.entries(labels).map(([k, t]) => (
            <button
              key={k}
              className={win === k && !snapshot ? "selected" : ""}
              aria-pressed={win === k && !snapshot}
              onClick={() => {
                setWin(k);
                setSnapshot("");
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <select
          aria-label={msg("Past briefings")}
          value={snapshot}
          onChange={(e) => setSnapshot(e.target.value)}
        >
          <option value="">{msg("Past briefings")}</option>
          {history.data?.map((h) => (
            <option key={h.id} value={h.id}>
              {dt(h.generated)} · {labels[h.window]}
            </option>
          ))}
        </select>
      </div>
      {!b ? (
        <Status error={error} />
      ) : (
        <>
          {b.sections.needs.length > 0 && (
            <section>
              <div className="section-head">
                <h2>
                  <span className="marker amber" />{msg("Needs your attention ")}<i>{b.sections.needs.length}</i>
                </h2>
                <a href="#inbox">{msg("View inbox ")}<ArrowUpRight size={14} />
                </a>
              </div>
              {[...b.sections.needs]
                .sort(
                  (a, b) =>
                    Number(b.blocking ?? 1) - Number(a.blocking ?? 1) ||
                    b.created.localeCompare(a.created),
                )
                .map((i: Data) => (
                  <div className="urgent" key={i.id}>
                    <div className="tile">
                      <ClipboardCheck size={21} />
                    </div>
                    <div className="grow">
                      <div className="meta">
                        <b>
                          {i.kind === "input"
                            ? msg("Awaiting reply")
                            : i.kind === "decision"
                              ? msg("Needs verification")
                              : msg("Needs approval")}
                        </b>
                        <span>·</span>
                        {i.goal}
                        <Provider value={i.provider} />
                      </div>
                      <h3>{decisionCopy(i).title}</h3>
                      <p>
                        {i.reason === "此操作需要本次授权"
                          ? decisionCopy(i).facts[0]
                          : i.provider === "demo" ? serviceLabel(i.reason || "") : i.reason}
                      </p>
                    </div>
                    <a className="btn primary" href={"#inbox/" + i.id}>{msg("Review request")}</a>
                  </div>
                ))}
            </section>
          )}
          {!results.length &&
            !ordered?.risks.length &&
            !b.sections.needs.length && (
              <div className="quiet">
                <CheckCheck size={28} />
                <h2>{msg("No important changes")}</h2>
                <p>{msg("No new deliveries or decisions in this period.")}</p>
              </div>
            )}
          {(
            [
              [msg("Issues to watch"), ordered?.risks],
              [msg("Latest deliveries"), results],
            ] as const
          ).map(
            ([title, rows]) =>
              !!rows?.length && (
                <section key={title}>
                  <div className="section-head">
                    <h2>
                      <span className="marker" />
                      {title} <i>{rows.length}</i>
                    </h2>
                  </div>
                  <div className="panel record-list">
                    {rows.map((s: Data) =>
                      s.native || s.delivery ? (
                        <Delivery key={s.id} r={s} />
                      ) : (
                        <Story key={s.id} s={s} until={b.end_seq} digest />
                      ),
                    )}
                  </div>
                </section>
              ),
          )}
          {b.sections.next.length > 0 && (
            <section>
              <h2>{msg("Up next")}</h2>
              {b.sections.next.map((j: Data) => (
                <p key={j.id}>
                  <a href={"#goal/" + j.goal_id}>{j.instruction}</a> ·{" "}
                  {dt(j.next_at)}
                </p>
              ))}
            </section>
          )}
          <footer className="readbar">
            <span>
              <Clock3 size={14} />
              {b.window_start ? dt(b.window_start) : msg("First record")}{msg(" to")}{" "}
              {dt(b.window_end)}{msg(" · Total: ")}{b.count}{msg(" events")}</span>
            <Action
              run={async () => {
                await api("/briefings/" + b.id + "/acknowledge", {});
                setSnapshot("");
                setWin("since");
                notice(msg("Reading position saved"));
              }}
            >
              <Check size={14} />{msg("Mark as read")}</Action>
          </footer>
        </>
      )}
    </>
  );
}

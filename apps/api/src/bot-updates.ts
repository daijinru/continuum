import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, realpath } from "node:fs/promises";
import { join, basename } from "node:path";
import { z } from "zod";
import { watchSettings } from "../../../packages/contracts/src/bots.ts";
import { botCapabilities } from "./bot-capabilities.ts";
import { botFolders } from "./bot-folders.ts";
import { privateGoal } from "./bot-conversations.ts";
import { language, say, requestLanguage } from "./language.ts";
import { now, uid, Problem, type Row, type Store } from "./db.ts";
import type { Service } from "./service.ts";

const stale = () =>
  new Problem(say("Update settings changed. Reopen this conversation."), 409);
const unavailable = () =>
  new Problem(
    say("Check the connected source, Git project or relative file path."),
  );
function options(db: Store, bot: string) {
  const grants = botCapabilities(db, bot);
  const ids = grants.connectors?.filter((c) => c.recent).map((c) => c.id) ?? [];
  const connections = db.all(
    "SELECT id,source FROM connector_connections WHERE state='ready' AND id IN (SELECT value FROM json_each(?))",
    JSON.stringify(ids),
  );
  const projects =
    grants.access?.claudeFiles === false &&
    db.must("SELECT provider FROM bots WHERE id=?", bot).provider === "claude"
      ? []
      : botFolders(db, bot).map(({ id, path }) => ({ id, path }));
  return { projects, connections };
}
export function watchView(db: Store, bot: string) {
  const row = db.one("SELECT * FROM bot_watches WHERE bot_id=?", bot);
  return {
    ...options(db, bot),
    current: row
      ? {
          thread: row.thread,
          version: row.version,
          unavailable: !!row.unavailable,
          settings: {
            connection: row.connection,
            workspace: row.workspace,
            file: row.file,
            daily: row.daily,
            quietStart: row.quiet_start,
            quietEnd: row.quiet_end,
          },
        }
      : null,
  };
}
type Selection = Pick<
  z.infer<typeof watchSettings>,
  "connection" | "workspace" | "file"
>;
function validate(db: Store, bot: string, input: Selection) {
  const { projects, connections } = options(db, bot);
  if (
    (!input.connection && !input.workspace) ||
    (input.connection && !connections.some((c) => c.id === input.connection)) ||
    (input.workspace && !projects.some((p) => p.id === input.workspace)) ||
    (input.file &&
      (!input.workspace ||
        input.file
          .split("/")
          .some(
            (part) => !part || part.startsWith(".") || part === "node_modules",
          )))
  )
    throw unavailable();
  return input.workspace ? db.allowed(input.workspace) : null;
}

// Inspect only the selected file's metadata or the exact Git root's HEAD.
// Never invoke a shell, collect a diff or read untracked file contents.
async function fingerprint(root: string | null, file: string) {
  if (!root) return null;
  if (file) {
    const path = join(root, file);
    if ((await realpath(path)) !== path) throw unavailable();
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile()) throw unavailable();
    return [stat.ino, stat.mtimeNs, stat.size].join("-");
  }
  const { stdout } = await promisify(execFile)(
    "git",
    [
      "--no-optional-locks",
      "--git-dir",
      join(root, ".git"),
      "rev-parse",
      "--verify",
      "HEAD",
    ],
    {
      timeout: 4000,
      maxBuffer: 4096,
      env: { PATH: process.env.PATH, GIT_TERMINAL_PROMPT: "0" },
    },
  );
  if (!/^[0-9a-f]{40,64}$/.test(stdout.trim())) throw unavailable();
  return stdout.trim();
}

const change = z
  .object({
    thread: z.string().uuid(),
    version: z.string().uuid().nullable(),
    settings: watchSettings.nullable(),
  })
  .strict();
export async function saveWatch(db: Store, bot: string, body: unknown) {
  const { thread, version, settings } = change.parse(body);
  const verify = () => {
    db.must(
      "SELECT id FROM bot_conversations WHERE bot_id=? AND id=? AND state='active'",
      bot,
      thread,
    );
    const row = db.one(
      "SELECT version,thread FROM bot_watches WHERE bot_id=?",
      bot,
    );
    if ((row?.version ?? null) !== version || (row && row.thread !== thread))
      throw stale();
    return settings ? validate(db, bot, settings) : null;
  };
  const root = verify();
  const baseline = settings
    ? await fingerprint(root, settings.file).catch(() => {
        throw unavailable();
      })
    : null;
  return db.tx(() => {
    if (verify() !== root) throw stale();
    db.run("DELETE FROM bot_watches WHERE bot_id=?", bot);
    if (settings)
      db.run(
        `INSERT INTO bot_watches VALUES(?,?,?,?,?,?,?,?,?,?,?,(SELECT coalesce(max(rowid),0) FROM connector_events),?,0)`,
        bot,
        thread,
        uid(),
        language(),
        settings.connection,
        settings.workspace,
        settings.file,
        settings.daily,
        settings.quietStart,
        settings.quietEnd,
        now(),
        baseline,
      );
    return bot;
  });
}

function latest(db: Store, watch: Row) {
  if (!watch.connection) return;
  return db.one(
    `SELECT max(rowid) cursor,count(*) count,kind,resource FROM connector_events
    WHERE connection_id=? AND rowid>? AND julianday(occurred)>=julianday(?) AND kind IN ('issue.created','issue.labeled')
    HAVING count(*)>0`,
    watch.connection,
    watch.cursor,
    watch.since,
  );
}

function quiet(db: Store, watch: Row, date: Date, day: string) {
  const hour = date.getHours(),
    a = watch.quiet_start,
    b = watch.quiet_end;
  if (a < b ? hour >= a && hour < b : a > b && (hour >= a || hour < b))
    return true;
  const sent = db.must(
    "SELECT count(*) FILTER (WHERE day=?) today,max(sent) last FROM bot_updates WHERE bot_id=?",
    day,
    watch.bot_id,
  );
  if (
    sent.today >= watch.daily ||
    (sent.last && date.getTime() - Date.parse(sent.last) < 30 * 60000)
  )
    return true;
  return !!db.one(
    `SELECT 1 FROM bot_conversation_goals g WHERE g.conversation_id=? AND
   (EXISTS(SELECT 1 FROM agent_runs r WHERE r.goal_id=g.goal_id AND r.finished IS NULL)
    OR EXISTS(SELECT 1 FROM user_messages m WHERE m.goal_id=g.goal_id AND m.status IN ('queued','dispatching','reviewing','needs_input')))`,
    watch.thread,
  );
}

function publish(
  s: Service,
  watch: Row,
  root: string | null,
  stamp: string | null,
  date: Date,
) {
  const { db } = s,
    bot = watch.bot_id;
  const day = date.toLocaleDateString("sv-SE");
  if (
    !db.one(
      "SELECT 1 FROM bot_watches WHERE bot_id=? AND version=? AND cursor=? AND fingerprint IS ?",
      bot,
      watch.version,
      watch.cursor,
      watch.fingerprint,
    )
  )
    return;
  if (
    validate(db, bot, {
      connection: watch.connection,
      workspace: watch.workspace,
      file: watch.file,
    }) !== root
  )
    throw stale();
  db.run(
    "UPDATE bot_watches SET unavailable=0 WHERE bot_id=? AND unavailable=1",
    bot,
  );
  if (quiet(db, watch, date, day)) return;
  const event = latest(db, watch);
  const parts: string[] = [];
  if (event) {
    const label =
      event.kind === "issue.created"
        ? say("New issue {0}", event.resource)
        : say("Label added to {0}", event.resource);
    parts.push(
      event.count > 1
        ? say("{0} events, latest change is {1}", event.count, label)
        : label,
    );
  }
  if (root && stamp && stamp !== watch.fingerprint) {
    parts.push(
      watch.file
        ? say("File changed in {0} · {1}", basename(root), watch.file)
        : say(
            "{0} moved from {1} to {2}",
            basename(root),
            watch.fingerprint.slice(0, 8),
            stamp.slice(0, 8),
          ),
    );
  }
  if (!parts.length) return;
  const message = uid(),
    sent = date.toISOString();
  const goal = privateGoal(s, bot, watch.thread, message);
  const body =
    parts.join("\n") +
    "\n" +
    say("Would you like me to check what this affects?");
  db.run(
    `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status) VALUES(?,?,'notice',?,'',?,'succeeded')`,
    message,
    goal,
    goal,
    sent,
  );
  db.run(
    "INSERT INTO bot_updates VALUES(?,?,?,?,?,?)",
    message,
    bot,
    watch.version,
    body,
    sent,
    day,
  );
  db.run(
    "UPDATE bot_conversations SET title=? WHERE id=? AND title=''",
    say("Project updates"),
    watch.thread,
  );
  db.run("INSERT INTO unread_replies(direct) VALUES(?)", message);
  db.run(
    "UPDATE bot_watches SET cursor=?,fingerprint=? WHERE bot_id=?",
    event?.cursor ?? watch.cursor,
    stamp,
    bot,
  );
}

export async function checkUpdates(s: Service, date = new Date()) {
  const { db } = s;
  for (const watch of db.all("SELECT * FROM bot_watches")) {
    try {
      const root = validate(db, watch.bot_id, {
        connection: watch.connection,
        workspace: watch.workspace,
        file: watch.file,
      });
      const stamp = await fingerprint(root, watch.file);
      requestLanguage.run(watch.language, () =>
        db.tx(() => publish(s, watch, root, stamp, date)),
      );
    } catch {
      db.run(
        "UPDATE bot_watches SET unavailable=1 WHERE version=? AND unavailable=0",
        watch.version,
      );
    }
  }
}

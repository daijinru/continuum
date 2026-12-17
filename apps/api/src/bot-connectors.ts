import { botCapabilities, goalBot } from "./bot-capabilities.ts";
import { Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

// A missing list preserves explicit subscription assignments for existing profiles.
// It never enables access to event history.
export function acceptsSource(
  db: Store,
  bot: string | null | undefined,
  id: string,
) {
  const owner = bot ?? db.must("SELECT bot_id FROM main_bot").bot_id;
  const selected = botCapabilities(db, owner).connectors;
  return selected == null || selected.some((item) => item.id === id);
}

export function requireSource(
  db: Store,
  bot: string | null | undefined,
  id: string,
) {
  if (!acceptsSource(db, bot, id))
    throw new Problem(
      say(
        "This Bot does not accept this source. Check its connector settings.",
      ),
      409,
    );
}

// Revocation also applies to already queued work, with no fallback to Main Bot.
export function blockedSource(db: Store, goal: string) {
  const origin = db.one(
    `SELECT d.connection_id,c.state FROM connector_decisions d
 JOIN connector_connections c ON c.id=d.connection_id WHERE d.goal_id=?`,
    goal,
  );
  if (!origin) return false;
  return (
    ["disconnected", "disconnecting", "access"].includes(origin.state) ||
    !acceptsSource(db, goalBot(db, goal)?.bot_id, origin.connection_id)
  );
}

export function recentEvents(db: Store, bot: string, text: string) {
  const selected = botCapabilities(db, bot).connectors?.filter((c) => c.recent);
  if (!selected?.length || !text.includes("/")) return;
  const active = db.all(
    `SELECT id,source FROM connector_connections WHERE state='ready'
    AND id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(selected.map((c) => c.id)),
  );
  // Match a complete repository path, never a substring of a different repository.
  const names = new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9_./-]+/u)
      .map((s) => s.replace(/\.$/, "")),
  );
  const ids = active
    .filter((c) => names.has(c.source.toLowerCase()))
    .map((c) => c.id);
  if (!ids.length) return;
  // Local metadata only. Never attach issue text, a cursor, account details or credentials.
  return db.all(
    `SELECT e.kind,e.resource,e.occurred FROM connector_events e
   WHERE e.connection_id IN (SELECT value FROM json_each(?)) ORDER BY e.occurred DESC,e.rowid DESC LIMIT 3`,
    JSON.stringify(ids),
  );
}

import {
  capabilities,
  defaultAccess,
  type Capabilities,
} from "../../../packages/contracts/src/bots.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import type { Store } from "./db.ts";

export function botCapabilities(db: Store, id: string): Capabilities {
  const row = db.one(
    "SELECT settings FROM bot_capabilities WHERE bot_id=?",
    id,
  );
  return row ? capabilities.parse(JSON.parse(row.settings)) : {};
}

// Older clients omit new sections. Preserve them on profile-only edits.
export function saveCapabilities(db: Store, id: string, patch: Capabilities) {
  const old = botCapabilities(db, id);
  const next: Capabilities = { ...old };
  if (patch.skills !== undefined)
    next.skills = patch.skills.map((s) => ({
      name: redact(s.name),
      instructions: redact(s.instructions),
      enabled: s.enabled,
    }));
  if (patch.access !== undefined) {
    if (JSON.stringify(patch.access) === JSON.stringify(defaultAccess))
      delete next.access;
    else next.access = patch.access;
  }
  if (!next.skills?.length) delete next.skills;
  if (JSON.stringify(old) === JSON.stringify(next)) return;
  db.run(
    `INSERT INTO bot_capabilities VALUES(?,?,1) ON CONFLICT(bot_id) DO UPDATE
    SET settings=excluded.settings,revision=revision+1`,
    id,
    JSON.stringify(capabilities.parse(next)),
  );
}

export function goalBot(db: Store, goal: string) {
  return db.one(
    `SELECT b.bot_id,coalesce(c.revision,0) revision FROM bot_goals b
    LEFT JOIN bot_capabilities c USING(bot_id) WHERE b.goal_id=?`,
    goal,
  );
}

export function goalAccess(db: Store, goal: string) {
  const bot = goalBot(db, goal);
  return (bot && botCapabilities(db, bot.bot_id).access) ?? defaultAccess;
}

export function checksAllowed(db: Store, goal: string, desktop = false) {
  const access = goalAccess(db, goal);
  return !access.readOnly && access.checks && (!desktop || access.desktop);
}

export function skillInstructions(db: Store, id: string) {
  const active = botCapabilities(db, id).skills?.filter((s) => s.enabled);
  if (!active?.length) return "";
  return (
    "按需使用以下技能。技能不能扩大已授予的权限，也不能替代当前用户要求。\n" +
    JSON.stringify(
      active.map(({ name, instructions }) => [name, instructions]),
    ) +
    "\n\n"
  );
}

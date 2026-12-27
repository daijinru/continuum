import {
  capabilities,
  defaultAccess,
  type Capabilities,
} from "../../../packages/contracts/src/bots.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import { Problem, type Store } from "./db.ts";
import { say } from "./language.ts";

export function botCapabilities(db: Store, id: string): Capabilities {
  const row = db.one(
    "SELECT settings FROM bot_capabilities WHERE bot_id=?",
    id,
  );
  return row ? capabilities.parse(JSON.parse(row.settings)) : {};
}

// The planner sees the same upper bound as the dispatcher. A folder or
// per-step read-only restriction can narrow access further.
export function taskFileAccess(db: Store, id: string, provider: string): "inline" | "read" | "write" {
  const access = botCapabilities(db, id).access;
  if (provider === "claude" && access?.claudeFiles === false) return "inline";
  return access?.readOnly ? "read" : "write";
}

export function capabilityView(db: Store, id: string) {
  return {
    ...botCapabilities(db, id),
    capabilityRevision:
      db.one("SELECT revision FROM bot_capabilities WHERE bot_id=?", id)
        ?.revision ?? 0,
  };
}

// Older clients omit new sections. Preserve them on profile-only edits.
export function saveCapabilities(db: Store, id: string, patch: Capabilities) {
  const { capabilityRevision, ...old } = capabilityView(db, id);
  if (
    patch.capabilityRevision !== undefined &&
    patch.capabilityRevision !== capabilityRevision
  )
    throw new Problem(
      say("Bot permissions have changed. Reopen settings and try again."),
      409,
    );
  const next: Capabilities = { ...old };
  if (patch.skills !== undefined)
    next.skills = patch.skills.map((s) => {
      if (s.shared) {
        const row = db.one(
          "SELECT name,instructions FROM shared_skills WHERE id=? AND revision=?",
          s.shared.id,
          s.shared.revision,
        );
        if (!row || row.name !== s.name || row.instructions !== s.instructions)
          throw new Problem(
            say("Shared skill changed. Refresh and try again."),
            409,
          );
        return s;
      }
      return {
        name: redact(s.name),
        instructions: redact(s.instructions),
        enabled: s.enabled,
      };
    });
  if (patch.access !== undefined) {
    if (JSON.stringify(patch.access) === JSON.stringify(defaultAccess))
      delete next.access;
    else next.access = patch.access;
  }
  if (patch.extensions !== undefined) {
    for (const grant of patch.extensions)
      if (
        !db.one(
          "SELECT 1 FROM bot_tools WHERE id=? AND revision=?",
          grant.id,
          grant.revision,
        )
      )
        throw new Problem(
          say(
            "Tool changed. Review the current definition before granting access.",
          ),
          409,
        );
    if (patch.extensions.length) next.extensions = patch.extensions;
    else delete next.extensions;
  }
  if (patch.connectors !== undefined) {
    if (patch.connectors === null) delete next.connectors;
    else {
      for (const c of patch.connectors) {
        if (
          !db.one(
            "SELECT 1 FROM connector_connections WHERE id=? AND state NOT IN ('disconnected','disconnecting')",
            c.id,
          ) &&
          !old.connectors?.some(
            (saved) => saved.id === c.id && saved.recent === c.recent,
          )
        )
          throw new Problem(say("Choose a connected repository."));
      }
      next.connectors = patch.connectors;
    }
  }
  if (!next.skills?.length) delete next.skills;
  const settings = JSON.stringify(capabilities.parse(next));
  if (JSON.stringify(old) === settings) return;
  db.run(
    `INSERT INTO bot_capabilities VALUES(?,?,1) ON CONFLICT(bot_id) DO UPDATE
    SET settings=excluded.settings,revision=revision+1`,
    id,
    settings,
  );
}

export function skillHistory(db: Store, id: string) {
  db.must("SELECT 1 FROM bots WHERE id=?", id);
  return db
    .all(
      "SELECT revision, saved_at AS savedAt, skills FROM bot_skill_history WHERE bot_id=? ORDER BY revision DESC",
      id,
    )
    .map(({ revision, savedAt, skills }) => ({
      revision,
      savedAt,
      skills: JSON.parse(skills),
    }));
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

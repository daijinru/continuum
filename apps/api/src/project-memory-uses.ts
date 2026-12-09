import { memorySourceMessages, savedMemorySources } from "./memory-manager.ts";
import {
  forgetMemory,
  saveMemory,
  type rememberedFolder,
} from "./chat-memory.ts";
import type { Store } from "./db.ts";

export type ProjectMatch = NonNullable<ReturnType<typeof rememberedFolder>>;

export function recordProjectMatch(
  db: Store,
  message: string,
  match: ProjectMatch,
  goal?: string,
) {
  for (const rule of match.rules) {
    const source = db.must(savedMemorySources + " AND m.id=? AND m.version=?", rule.id, rule.version);
    db.run(
      `INSERT INTO project_memory_uses(message_id,goal_id,memory_id,version,subject,cue,workspace_id,project_name,origin,sources)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      message,
      goal ?? null,
      rule.id,
      rule.version,
      rule.subject,
      rule.cue,
      match.folder.id,
      match.folder.name,
      source.origin,
      source.sourceIds,
    );
  }
}

export function projectMatchDetail(db: Store, id: string) {
  const used = db.must(
    `SELECT u.origin,u.sources,m.kind='project' AND m.version=u.version current,
       CASE WHEN w.id IS NOT NULL AND m.version<>u.version THEN
         json_object('subject',m.subject,'cue',m.cue,'projectName',w.name) END currentRule
     FROM project_memory_uses u JOIN chat_memory m ON m.id=u.memory_id
     LEFT JOIN workspaces w ON m.kind='project' AND w.id=m.value WHERE u.id=?`,
    id,
  );
  return {
    origin: used.origin,
    current: !!used.current,
    currentRule: used.currentRule && JSON.parse(used.currentRule),
    sources: memorySourceMessages(db, used.sources),
  };
}

// The historical explanation stays fixed. Only a still-open picker can change
// its proposed destination; completed assignments keep their original folder.
export function correctProjectMatch(
  db: Store,
  id: string,
  decision: { workspaceId: string } | { forget: true },
) {
  const used = db.must("SELECT * FROM project_memory_uses WHERE id=?", id);
  const correction =
    "forget" in decision
      ? forgetMemory(db, used.memory_id, used.version)
      : saveMemory(
          db,
          used.memory_id,
          {
            kind: "project",
            scope: "subject",
            subject: used.subject,
            cue: used.cue,
            value: decision.workspaceId,
            version: used.version,
          },
          used.message_id,
        );
  const question = db.one(
    "SELECT 1 FROM main_project_questions WHERE message_id=? AND resolved_by IS NULL",
    used.message_id,
  );
  if (question) {
    const destinations = db.all(
      `SELECT DISTINCT w.name FROM project_memory_uses u LEFT JOIN chat_memory m ON m.id=u.memory_id AND m.kind='project'
       LEFT JOIN workspaces w ON w.id=m.value AND w.enabled=1 WHERE u.message_id=?`,
      used.message_id,
    );
    const name = (destinations.length === 1 && destinations[0].name) || "?";
    db.run(
      "UPDATE main_project_questions SET intent=json_set(intent,'$.project',?) WHERE message_id=?",
      name,
      used.message_id,
    );
    db.run(
      "INSERT OR REPLACE INTO conversation_changes(message_id) VALUES(?)",
      used.message_id,
    );
  }
  return correction;
}

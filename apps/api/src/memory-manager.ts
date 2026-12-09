import type { Store, Row } from "./db.ts";

// Both the Settings list and new chat receipts use the origin of the current
// revision. Editing a learned rule must not credit an earlier choice for it.
export const savedMemorySources = `SELECT m.*,
  CASE WHEN p.proposal IS NOT NULL THEN 'learned'
       WHEN m.source_message IS NULL THEN 'settings'
       WHEN EXISTS (SELECT 1 FROM project_memory_uses u WHERE u.message_id=m.source_message
                    AND u.memory_id=m.id AND u.version=m.version-1) THEN 'correction'
       ELSE 'chat' END origin,
  coalesce(p.choices,CASE WHEN m.source_message IS NULL THEN '[]' ELSE json_array(m.source_message) END) sourceIds
  FROM chat_memory m
  LEFT JOIN main_messages suggestion ON suggestion.origin='project-memory-suggestion:'||m.source_message
  LEFT JOIN chat_memory_requests r ON r.message_id=suggestion.id AND r.memory_id=m.id AND r.applied=1 AND r.version=m.version-1
  LEFT JOIN project_choice_patterns p ON p.proposal=r.message_id
  WHERE m.kind IS NOT NULL`;

export function memorySourceMessages(db: Store, ids: string) {
  return db.all(
    `SELECT m.id,substr(coalesce(request.body,m.body),1,240) text,m.created
     FROM json_each(?) s JOIN main_messages m ON m.id=s.value
     LEFT JOIN main_project_questions q ON m.origin LIKE 'project-answer:%' AND q.message_id=substr(m.origin,length('project-answer:')+1)
     LEFT JOIN main_messages request ON request.id=q.request_id ORDER BY s.key`,
    ids,
  );
}

export function memoryManager(db: Store) {
  const saved = db.all(
    `SELECT * FROM (${savedMemorySources}) ORDER BY updated DESC,id`,
  );
  const pending =
    db.all(`SELECT r.message_id id, r.operation, r.edit, m.created,
      CASE WHEN p.proposal IS NULL THEN 'chat' ELSE 'learned' END origin,
      coalesce(p.choices,json_array(r.source_message)) sourceIds
    FROM chat_memory_requests r JOIN main_messages m ON m.id=r.message_id
    LEFT JOIN project_choice_patterns p ON p.proposal=r.message_id
    WHERE r.receipt IS NULL ORDER BY m.seq DESC`);
  const learning = db.all(
    `SELECT p.subject,p.cue,w.name projectName,p.selections FROM project_choice_patterns p
    JOIN authorized_projects a ON a.workspace_id=p.workspace_id JOIN workspaces w ON w.id=a.workspace_id AND w.enabled=1
    WHERE p.proposal IS NULL AND p.selections BETWEEN 1 AND 2 AND p.last_choice>=?
    AND NOT EXISTS(SELECT 1 FROM chat_memory m WHERE m.kind='project' AND m.subject=p.subject COLLATE NOCASE
                   AND (m.cue='' OR m.cue=p.cue COLLATE NOCASE))
    ORDER BY p.last_choice DESC,p.subject,p.cue`,
    new Date(Date.now() - 30 * 86400000).toISOString(),
  );
  const lastUses = db.all(`WITH latest AS (
      SELECT max(u.id) id FROM project_memory_uses u JOIN chat_memory m ON m.id=u.memory_id AND m.kind='project'
      AND m.version=u.version GROUP BY u.memory_id
    )
    SELECT u.memory_id, CASE WHEN u.goal_id IS NULL THEN 'suggestion' ELSE 'automatic' END kind,
      msg.created, substr(coalesce(g.title,request.body,msg.body),1,240) text
    FROM latest JOIN project_memory_uses u USING(id) JOIN main_messages msg ON msg.id=u.message_id
    LEFT JOIN main_messages request ON request.id=msg.reply_to LEFT JOIN goals g ON g.id=u.goal_id`);
  const latestByMemory = new Map(
    lastUses.map(({ memory_id, ...use }) => [memory_id, use]),
  );
  const ids = new Set<string>(
    [...saved, ...pending].flatMap((row) => JSON.parse(row.sourceIds)),
  );
  const sources = new Map(
    memorySourceMessages(db, JSON.stringify([...ids])).map((s) => [s.id, s]),
  );
  function withSources({ sourceIds, ...row }: Row) {
    return {
      ...row,
      sources: (JSON.parse(sourceIds) as string[]).flatMap(
        (id) => sources.get(id) ?? [],
      ),
    };
  }
  return {
    saved: saved.map((row) => ({
      ...withSources(row),
      lastUse: latestByMemory.get(row.id) ?? null,
    })),
    pending: pending.map(({ edit, ...row }) => ({
      ...withSources(row),
      ...JSON.parse(edit),
    })),
    learning,
  };
}

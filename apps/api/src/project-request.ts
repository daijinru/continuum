import type { Row, Store } from "./db.ts";
import { goalAccess } from "./bot-capabilities.ts";

// Only the original, unquoted assignment in its explicitly selected project.
// No attachments, manual splits, resumed turns, or cross-project suggestions.
export function projectRequest(db: Store, run: Row): string | undefined {
  if (run.thread_id) return;
  const request = db.one(
    `SELECT m.body FROM agent_runs a JOIN run_workspaces w ON w.run_id=a.id
    LEFT JOIN bot_tasks t ON t.goal_id=a.goal_id
    JOIN main_refs r ON r.goal_id=coalesce(t.root,a.goal_id)
    JOIN main_messages m ON m.id=r.message_id AND m.project_id=w.workspace_id
    WHERE a.id=? AND m.role='user' AND m.reply_to IS NULL
    AND NOT EXISTS(SELECT 1 FROM main_refs other WHERE other.message_id=m.id AND other.goal_id<>r.goal_id)
    AND NOT EXISTS(SELECT 1 FROM main_refs ref JOIN main_messages newer ON ref.message_id=newer.id
      WHERE ref.goal_id=r.goal_id AND newer.role='user' AND newer.seq>m.seq)
    AND NOT EXISTS(SELECT 1 FROM assignment_documents d WHERE d.goal_id=r.goal_id)
    AND NOT EXISTS(SELECT 1 FROM agent_runs prev WHERE prev.goal_id=a.goal_id AND prev.id<>a.id)
    AND ((t.root IS NULL AND EXISTS(SELECT 1 FROM main_tasks h WHERE h.goal_id=a.goal_id AND h.mode='work' AND h.cadence='once'))
      OR (t.task_key=a.key AND EXISTS(SELECT 1 FROM bot_team_briefs WHERE root=t.root)
        AND NOT EXISTS(SELECT 1 FROM bot_task_reports WHERE task_key=t.task_key)))
    ORDER BY m.seq LIMIT 1`,
    run.id,
  );
  return request?.body;
}

export function canReadProjectInput(db: Store, id: string) {
  const run = db.must("SELECT provider,goal_id FROM agent_runs WHERE id=?", id);
  const access = goalAccess(db, run.goal_id);
  return run.provider === "codex" ? access.batchRead : access.claudeFiles;
}

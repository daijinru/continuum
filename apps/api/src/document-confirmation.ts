import { now, uid, type Row, type Store } from "./db.ts";
import { eligible } from "./team-correction.ts";
import { currentDocumentReview } from "./delivery-checks.ts";
import {
  documentReview,
  documentVerdictLine,
  reviewDecision,
} from "./team-verification.ts";

export function documentAccepted(reply: string) {
  return (
    reviewDecision(documentVerdictLine(reply)).decision === "通过" &&
    !/(?:验收|复核)结论[：:]\s*(?:不通过|未通过|待核实|返修|受阻)|^Review verdict:\s*(?:failed|rejected|blocked|unverified|needs changes)/imu.test(
      reply,
    )
  );
}

const ask =
  "只确认上一次独立复核的结论，不重新调查、调用工具或执行操作。依据已核实的事实，仅回复一行「验收结论：通过」「验收结论：不通过」或「验收结论：待核实｜缺口」。缺少依据时必须保留待核实，不得把格式补充当成通过理由。";

// A designated reader may clarify an ambiguous hand-in once, using the
// same restricted thread and budget. No new role or fresh verification.
export function documentConfirmation(db: Store, root: string, tasks: Row[]) {
  const [author, reader] = tasks;
  if (
    tasks.length !== 2 ||
    author.readOnly ||
    author.reportOnly ||
    !reader.readOnly ||
    reader.reportOnly ||
    reader.goal_id !== root ||
    reader.stage <= author.stage ||
    !reader.run ||
    reader.question
  )
    return;
  const original = db.one(
    `SELECT r.id,r.thread_id,r.provider,
     (SELECT e.title FROM raw_events e WHERE e.run_id=r.id AND e.type='agent.message'
      AND coalesce(json_extract(e.payload,'$.phase'),'')!='commentary' ORDER BY e.seq DESC LIMIT 1) reply
   FROM delivery_reviews rev JOIN agent_runs r ON r.id=rev.run_id
   JOIN run_workspaces w ON w.run_id=r.id JOIN bot_team_briefs b ON rev.origin='plan:'||b.root
   WHERE b.root=? AND r.key=? AND r.status='succeeded'
   AND EXISTS(SELECT 1 FROM main_refs ref JOIN main_messages m ON m.id=ref.message_id
     WHERE ref.goal_id=b.root AND m.role='user' AND m.project_id=w.workspace_id)
   AND NOT EXISTS(SELECT 1 FROM assignment_documents d WHERE d.goal_id=b.root)
   AND NOT EXISTS(SELECT 1 FROM document_supplements WHERE root=b.root)
   AND NOT EXISTS(SELECT 1 FROM review_answers WHERE task_key=?)
   AND NOT EXISTS(SELECT 1 FROM review_answers WHERE task_key=?)`,
    root,
    reader.task_key,
    reader.task_key,
    author.task_key,
  );
  if (!original) return;
  const resumed = reader.interrupted_run === original.id;
  const prior = resumed ? original.reply : undefined;
  if (reader.status !== "succeeded") return { prior };
  const line = documentVerdictLine(reader.reply ?? "");
  const decision = reviewDecision(line).decision;
  const contradiction =
    /(?:不通过|未通过|不能通过|未核实|待核实|无法核实|返修|受阻|需要修改|拒绝验收|未验收|补证请求|\b(?:rejected|failed|blocked|unverified|needs changes)\b)/iu.test(
      reader.reply ?? "",
    );
  if (documentReview(tasks)) return { prior };
  if (documentAccepted(reader.reply ?? "")) return { prior };
  if (
    resumed ||
    contradiction ||
    decision ||
    reader.dispatch_key !== reader.task_key ||
    !original.thread_id ||
    !["claude", "codex"].includes(original.provider) ||
    !eligible(db, reader, true) ||
    db.one("SELECT 1 FROM team_recoveries WHERE root=?", root) ||
    db.one(
      "SELECT 1 FROM raw_events WHERE run_id=? AND type IN ('team.stop','input.requested','approval.requested','system.disconnected')",
      reader.run,
    ) ||
    !currentDocumentReview(db, reader.run)
  )
    return { pending: true, prior };
  const key = uid();
  db.run(
    `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run)
   VALUES(?,?,'goal',?,?,?,'queued',?)`,
    key,
    root,
    root,
    ask,
    now(),
    reader.run,
  );
  db.run(
    "INSERT INTO team_recoveries VALUES(?,?,?,?)",
    root,
    reader.task_key,
    reader.run,
    key,
  );
  return { queued: true };
}

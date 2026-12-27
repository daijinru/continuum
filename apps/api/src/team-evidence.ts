import type { Row, Store } from "./db.ts";
import { eligible, reserveStep } from "./team-correction.ts";
import { remainingAllocation } from "./team-budget.ts";
import { checkEvidence, reviewDecision } from "./team-verification.ts";

export const evidenceGuide =
  "若交付所需的具体依据缺失，且前序成员能在原权限内只读补齐，可单独写一行「补证请求：序号｜缺少的依据」。" +
  "序号使用 previousResults 中的 step 数字。仅请求一次。权限、用户决定、写入、重跑测试或一般建议不能请求补证。" +
  "放在末行，如有验收结论则放在待核实结论前一行。";

// Only the designated recipient can request evidence from an earlier step.
// The marker cannot create a role, select a folder, or authorize an action.
export function evidenceRequest(recipient?: Row) {
  if (
    !recipient?.readOnly ||
    recipient.reportOnly ||
    !recipient.budget ||
    !recipient.reply
  )
    return;
  const lines = recipient.reply.trim().split("\n");
  const line = lines.at(
    reviewDecision(recipient.reply).decision === "待核实" ? -2 : -1,
  );
  const match = line?.match(/^补证请求[：:]\s*([1-9]\d?)[｜|](.{1,400})$/u);
  if (match?.[2].trim())
    return { step: Number(match[1]), gap: match[2].trim() };
}

export function reserveEvidence(
  db: Store,
  root: string,
  tasks: Row[],
  gate?: Row,
  summary?: Row,
) {
  const recipient = gate
    ? tasks.find((t) => t.task_key === gate.reviewer)
    : tasks.at(-1);
  const request = evidenceRequest(recipient);
  if (!recipient || !request || gate?.repair || recipient.retryReview)
    return false;
  // A verdict-only continuation is terminal. A second evidence request
  // cannot create additional worker or reviewer runs.
  if(recipient.interrupted_run && db.one(
    "SELECT 1 FROM agent_runs WHERE id=? AND status='succeeded'",recipient.interrupted_run,
  )) return false;
  const source = tasks.find(
    (t) => t.position + 1 === request.step && t.stage < recipient.stage,
  );
  if (
    !source ||
    source.reportOnly ||
    source.continued ||
    source.question ||
    recipient.question
  )
    return false;
  if (gate) {
    const dev = tasks.find((t) => t.task_key === gate.developer);
    if (!dev?.run || reviewDecision(recipient.reply).decision !== "待核实")
      return false;
    const id = db.one(
      "SELECT check_id FROM team_checks WHERE root=?",
      root,
    )?.check_id;
    const evidence = checkEvidence(db, dev.run, undefined, id, root);
    if (evidence.failed || evidence.blocked || !evidence.tested) return false;
  }
  const fund = (step: Row) => {
    const remaining = remainingAllocation(db, step.goal_id)?.remaining;
    if (remaining == null || remaining < 48000) return;
    // Gathering one reference is narrower than the original work. Leave
    // more headroom for the final member to verify and deliver the result.
    const target =
      step === source
        ? Math.min(120000, Math.max(64000, Math.ceil(step.tokens / 2)))
        : Math.min(180000, Math.max(96000, Math.ceil(step.tokens * 1.25)));
    const reader = {
      ...step,
      readOnly: true,
      budget: step.tokens + Math.min(remaining, target),
    };
    if (eligible(db, reader, true)) return reader;
  };
  const from = fund(source),
    to = fund(recipient);
  if (!from || !to) return false;
  const position = summary?.position ?? tasks.length;
  const stage = summary?.stage ?? tasks.at(-1)!.stage + 1;
  if (summary)
    db.run(
      "UPDATE bot_tasks SET stage=stage+2,position=position+2 WHERE task_key=?",
      summary.task_key,
    );
  const supply = reserveStep(
    db,
    from,
    position,
    stage,
    "仅只读补充缺失的依据，列明来源和无法核实的部分。",
  );
  const verify = reserveStep(
    db,
    to,
    position + 1,
    stage + 1,
    "独立核实补充依据，按原任务交付并给出结论。",
  );
  db.run(
    "INSERT INTO team_evidence VALUES(?,?,?,?,?,?)",
    root,
    source.task_key,
    recipient.task_key,
    supply,
    verify,
    request.gap,
  );
  return true;
}

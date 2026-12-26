import { say } from "./language.ts";
import type { Row, Store } from "./db.ts";
import type { TeamStep } from "./main-model.ts";

// Use the higher risk of the implementation and review. Missing tiers keep
// the original cap. All three include the same independent recheck reserve.
function reviewAllowance(tier: TeamStep["complexity"]) {
  return tier === "focused" ? 200_000 : tier === "standard" ? 224_000 : 240_000;
}

export function teamAllocation(
  complexity: TeamStep["complexity"], reader: boolean, report: boolean, reviewer: boolean,
  implementation?: TeamStep["complexity"],
) {
  if (report) return 48_000;
  if (reviewer) return Math.max(reviewAllowance(complexity), reviewAllowance(implementation));
  if (complexity === "focused") return reader ? 160_000 : 760_000;
  if (complexity === "standard") return reader ? 200_000 : 960_000;
  return reader ? 240_000 : 1_200_000;
}

// The first turn is limited to allowance - followup. The validation portion
// belongs to that turn, so the executor can still run tests and fix failures.
export function reserveVerification(
  db: Store,
  developer: string,
  reviewer: string,
) {
  db.run(
    "INSERT INTO team_reserves VALUES(?,?,?),(?,?,?)",
    developer,
    240_000,
    240_000,
    reviewer,
    80_000,
    0,
  );
}

export function reserveRepairChecks(db: Store, key: string, remaining: number) {
  db.run(
    "INSERT INTO team_reserves VALUES(?,0,?)",
    key,
    Math.min(240_000, Math.ceil(remaining * 0.4)),
  );
}

// Usage is delivered in batches. Always debit actual spend, including any
// overshoot. Don't launch a fresh CLI with only a few thousand tokens left.
export function insufficientBudget(task: Row) {
  return (
    Number.isSafeInteger(task.tokens) &&
    task.tokens > 0 &&
    task.budget > 0 &&
    task.budget - task.tokens < (task.readOnly ? 48_000 : 120_000)
  );
}

export function budgetInstruction(task: Row) {
  if (!task.budget) return {};
  const teamBudget = task.budget - (task.followup ?? 0);
  const validationBudget = task.validation || undefined;
  const guidance =
    "本步预算 " +
    teamBudget +
    " tokens（含每次请求的缓存输入）。" +
    (task.followup
      ? "已另留 " +
        task.followup +
        " 给" +
        (task.readOnly ? "复验" : "返修") +
        "，本步不可用。"
      : "") +
    (validationBudget
      ? "本步用到 " +
        (teamBudget - validationBudget) +
        " 时停止扩展范围，剩余 " +
        validationBudget +
        " 优先跑定向测试和类型检查，处理新增失败，及时交付证据。"
      : task.readOnly && (task.followup || task.correction)
        ? "先核查失败证据与改动，合并读取，预留最后一次回答给独立结论。"
        : "优先完成必要验证，预留交付用量。") +
    "证据不足时列明未完成项，不可宣称通过。";
  return { teamBudget, validationBudget, guidance };
}

// Repair, recheck and post-permission review are separate goals. Resolve
// them to the original funded step before counting any conversation turns.
export function remainingAllocation(
  db: Store,
  goal: string,
  excludeRun?: string,
): Row | undefined {
  const steps = db.all(
    `SELECT t.task_key,t.goal_id,b.allowance,
      CASE WHEN t.task_key=e.supply THEN e.contributor WHEN t.task_key=e.verify THEN e.requester
           WHEN t.task_key=c.repair THEN v.developer
           WHEN t.task_key=c.recheck OR EXISTS(SELECT 1 FROM check_retries cr WHERE cr.review=t.task_key)
           THEN v.reviewer ELSE t.task_key END owner,
      EXISTS(SELECT 1 FROM bot_task_reads ro WHERE ro.task_key=t.task_key) readOnly,
      EXISTS(SELECT 1 FROM bot_task_reports rp WHERE rp.task_key=t.task_key) reportOnly
    FROM bot_tasks t JOIN bot_task_budgets b USING(task_key)
    LEFT JOIN team_verifications v USING(root) LEFT JOIN team_corrections c USING(root)
    LEFT JOIN team_evidence e USING(root)
    WHERE t.root=(SELECT root FROM bot_tasks WHERE goal_id=?)`,
    goal,
  );
  const current = steps.find((s) => s.goal_id === goal);
  if (!current) return;
  const owner = steps.find((s) => s.task_key === current.owner)!;
  let remaining = owner.allowance;
  for (const step of steps.filter((s) => s.owner === owner.task_key)) {
    const usage = db.all(
      `SELECT r.finished,c.total FROM agent_runs r LEFT JOIN model_calls c ON c.source=r.id
      WHERE r.goal_id=? AND r.id IS NOT ? AND NOT EXISTS(SELECT 1 FROM bot_blocks WHERE run_id=r.id)`,
      step.goal_id,
      excludeRun ?? null,
    );
    if (
      !usage.length ||
      usage.some(
        (r) => !r.finished || !Number.isSafeInteger(r.total) || r.total <= 0,
      )
    ) {
      return { ...current, remaining: null };
    }
    for (const r of usage) remaining -= r.total;
  }
  return { ...current, remaining: Math.max(0, remaining) };
}

export function followupBudget(
  db: Store,
  run: Row,
  threadBaseline: number | undefined,
  recovery?: { valid: boolean; reserved: number },
) {
  if (db.one("SELECT 1 FROM bot_tasks WHERE task_key=?", run.key)) return;
  const step = remainingAllocation(db, run.goal_id, run.id);
  if (!step) return;
  if (step.remaining == null || threadBaseline == null || recovery?.valid === false)
    return { blocked: say("Team usage is incomplete. No follow-up started.") };
  // A mid-step answer continues the original work. Keep the independent
  // repair and recheck allowances intact until the first report arrives.
  const answer = db.one(
    `SELECT r.followup FROM review_answers a JOIN team_reserves r USING(task_key)
     WHERE a.message=?`,
    run.key,
  );
  const remaining = step.remaining - (recovery?.reserved ?? answer?.followup ?? 0);
  if (remaining < (step.reportOnly ? 12000 : step.readOnly ? 48000 : 120000))
    return {
      blocked: say(
        "Too little team budget remains for this follow-up. No CLI started.",
      ),
    };
  if (recovery) return {
    readOnly:true,teamStep:"report" as const,teamBudget:Math.min(remaining,64_000),
    validationBudget:undefined,guidance:"只根据已有材料作答，禁止继续探索或重新执行操作。",
  };
  const { teamBudget, validationBudget, guidance } = budgetInstruction({
    budget: remaining,
    readOnly: step.readOnly,
    correction: true,
    validation: step.readOnly
      ? 0
      : Math.min(240000, Math.ceil(remaining * 0.4)),
  });
  return {
    teamBudget,
    validationBudget,
    guidance,
    readOnly: step.readOnly,
    teamStep: step.reportOnly ? ("report" as const) : ("work" as const),
  };
}

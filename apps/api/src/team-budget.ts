import type { Row, Store } from "./db.ts";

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

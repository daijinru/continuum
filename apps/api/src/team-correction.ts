import { insufficientBudget, reserveRepairChecks } from "./team-budget.ts";
import { now, uid, Problem, type Row, type Store } from "./db.ts";
import { runFolders } from "./bot-folders.ts";
import { reviewDecision, checkEvidence } from "./team-verification.ts";

export function eligible(db: Store, t: Row, evidenceOnly = false) {
  if (
    t.status !== "succeeded" ||
    t.question ||
    (t.isolated && !evidenceOnly) ||
    !t.budget ||
    !Number.isSafeInteger(t.tokens) ||
    t.tokens <= 0 ||
    insufficientBudget(t)
  )
    return false;
  return availableMember(db,t,evidenceOnly);
}

export function availableMember(db: Store, t: Row, evidenceOnly = false) {
  const original = db.one(
    `SELECT g.workspace_id FROM goals g JOIN bot_goals bg ON bg.goal_id=g.id
    JOIN custom_bots b ON b.id=bg.bot_id AND b.provider=g.provider
    JOIN routing_bots rb ON rb.bot_id=b.id
    WHERE g.id=? AND g.state='active'`,
    t.goal_id,
  );
  if (!original) return false;
  try {
    if (evidenceOnly && t.isolated && t.readOnly) return !!db.allowed(original.workspace_id);
    const folders = runFolders(db, t.goal_id, original.workspace_id);
    return !!folders && (t.readOnly || folders.some((f) => f.writable));
  } catch (e) {
    if (e instanceof Problem) return false;
    throw e;
  }
}

// A fresh CLI session keeps the old project snapshot and role, without
// inheriting a large thread or treating a reviewer's text as an instruction.
export function reserveStep(
  db: Store,
  source: Row,
  position: number,
  stage: number,
  description: string,
) {
  const key = uid(),
    goal = uid(),
    stamp = now();
  db.run(
    `INSERT INTO goals(id,title,description,criteria,constraints_json,state,priority,workspace_id,provider,created,updated)
    SELECT ?,?,?,criteria,constraints_json,'active',priority,workspace_id,provider,?,?
    FROM goals WHERE id=?`,
    goal,
    description,
    description,
    stamp,
    stamp,
    source.goal_id,
  );
  db.run(
    "INSERT INTO bot_goals(goal_id,bot_id) SELECT ?,bot_id FROM bot_goals WHERE goal_id=?",
    goal,
    source.goal_id,
  );
  db.run(
    "INSERT INTO bot_profiles SELECT ?,name,role,memory FROM bot_profiles WHERE goal_id=?",
    goal,
    source.goal_id,
  );
  db.run(
    "INSERT INTO bot_goal_folders SELECT ?,folders FROM bot_goal_folders WHERE goal_id=?",
    goal,
    source.goal_id,
  );
  db.run(
    "INSERT INTO main_goal_models SELECT ?,model FROM main_goal_models WHERE goal_id=?",
    goal,
    source.goal_id,
  );
  db.run(
    "INSERT INTO bot_tasks VALUES(?,?,?,?,?)",
    key,
    source.root,
    goal,
    stage,
    position,
  );
  if (source.readOnly) db.run("INSERT INTO bot_task_reads VALUES(?)", key);
  db.run(
    "INSERT INTO bot_task_budgets VALUES(?,?)",
    key,
    source.budget - source.tokens,
  );
  if(!source.readOnly) reserveRepairChecks(db,key,source.budget-source.tokens);
  return key;
}

export function reserveCorrection(
  db: Store,
  gate: Row,
  tasks: Row[],
  summary?: Row,
) {
  if (gate.repair || !gate.developer || !gate.reviewer) return false;
  const dev = tasks.find((t) => t.task_key === gate.developer);
  const qa = tasks.find((t) => t.task_key === gate.reviewer);
  if (
    !dev ||
    !qa ||
    dev.readOnly ||
    !qa.readOnly ||
    !eligible(db, dev) ||
    !eligible(db, qa)
  )
    return false;
  const decision = reviewDecision(qa.reply);
  if (
    decision.decision !== "返修" ||
    !decision.detail ||
    checkEvidence(db, dev.run, undefined, undefined, gate.root).blocked
  )
    return false;
  const position = summary?.position ?? tasks.length;
  const stage = summary?.stage ?? tasks.at(-1)!.stage + 1;
  if (summary)
    db.run(
      "UPDATE bot_tasks SET stage=stage+2, position=position+2 WHERE task_key=?",
      summary.task_key,
    );
  const repair = reserveStep(
    db,
    dev,
    position,
    stage,
    "仅返修本次审查确认的缺陷，先核实再修改，重跑相关测试。",
  );
  const recheck = reserveStep(
    db,
    qa,
    position + 1,
    stage + 1,
    "独立复验本轮返修，核对原缺陷、实际差异和最新测试结果。",
  );
  db.run(
    "INSERT INTO team_corrections VALUES(?,?,?)",
    gate.root,
    repair,
    recheck,
  );
  return true;
}

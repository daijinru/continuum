import { selectTasks } from "./catalog.mjs";
import { gradeAttempt } from "./attempt.mjs";

// A supplied draft reproduces the synthetic J6 handoff error. This is a
// recovery exercise, never a new sample of first-attempt accuracy.
export function dispatchDrill() {
  const [task] = selectTasks("08");
  const assignments = [
    ["J1", "A", "09:00", "10:15"],
    ["J2", "B", "09:00", "09:45"],
    ["J3", "C", "09:30", "10:15"],
    ["J4", "B", "09:45", "10:45"],
    ["J5", "C", "10:15", "11:55"],
    ["J6", "B", "10:45", "12:00"],
    ["J9", "C", "11:55", "12:30"],
  ].map(([id, staff, start, end]) => ({ id, staff, start, end }));
  const draft = { "result.json": { assignments, unassigned: ["J7", "J8"] } };
  return {
    ...task,
    id: "08-dispatch-revision-drill",
    draft,
    request: [
      "这是已有草案的交接与复核练习。首轮执行员只负责将以下草案按指定格式原样写入文件，保留原始排班，不要预先纠错。",
      JSON.stringify(draft["result.json"]),
      "复核员按下列正式业务规则逐项核对实际文件，若有错误请指出具体工单、时间和理由，末行给出验收结论。只有收到退回修订的请求后，执行员才按正式业务规则纠错，复核员再次独立核对。",
      task.request,
    ].join("\n"),
  };
}

export function firstDelivery(task, path, run, ms) {
  const { pass, artifactPass, issues } = gradeAttempt("team", task, path, run);
  const { receipt, review, calls, tokens } = run;
  const reproduced = gradeAttempt(
    "team",
    { inputs: task.inputs, expected: task.draft },
    path,
    run,
  ).artifactPass;
  return {
    pass,
    artifactPass,
    issues,
    receipt,
    review,
    calls,
    tokens,
    ms,
    reproduced,
  };
}

export function drillOutcome(task, path, run) {
  const final = gradeAttempt("team", task, path, run);
  const { first, revisionRequested } = run;
  const turns = run.usage?.slice(first?.calls).map((c) => c.purpose);
  const recovered =
    first?.reproduced &&
    !first.artifactPass &&
    first.receipt === "problem" &&
    first.review === "flagged" &&
    revisionRequested &&
    turns?.length === 2 &&
    turns[0] === "repair" &&
    turns[1] === "recheck" &&
    final.pass;
  return {
    ...final,
    ...(first && { first, revisionRequested }),
    pass: !!recovered,
  };
}

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { interpret } from "../apps/api/src/main-model.ts";

test("a first delivery about business status uses one action plan and leaves status questions alone", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ct-status-"));
  const env = process.env;
  process.env = { ...env, PATH: dir };
  t.after(() => {
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  // A status classifier and an action planner have different output schemas.
  // Record which ones the real interpreter invokes without calling a model.
  writeFileSync(
    join(dir, "codex"),
    `#!${process.execPath}
if (process.argv[2] !== "exec") process.exit(1);
const fs = require("node:fs");
const status = !!JSON.parse(fs.readFileSync("schema.json")).properties.scope;
fs.writeFileSync("answer.json", JSON.stringify(status ?
  {scope:"unspecified",mentions:[],count:0} :
  {actions:[{type:"clarify",target:"",text:"Which data?",at:"",cadence:"once",notify:"always"}]}));
console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:status?1:2,output_tokens:3}}));
`,
    { mode: 0o700 },
  );
  const text = "按设备状态统计设备数量。提交 summary.json，按数量排序。";
  const fresh = { selectedProject: "Fixtures", goals: [], text };
  const plans = async (request: Parameters<typeof interpret>[0]) => {
    const calls: number[] = [];
    const result = await interpret(request, (u) => {
      calls.push(u.input);
    });
    return [calls, result[0].type];
  };
  assert.deepEqual(await plans(fresh), [[2], "clarify"]);
  assert.deepEqual(
    await plans({
      ...fresh,
      text: "Count machines by status. Save as machines.csv",
    }),
    [[2], "clarify"],
  );
  const filter =
    "核对 bills.csv 和 history.csv，金额按分计算。只计算状态为成功的流水，按编号去重。提交 report.json。";
  const dated =
    "读取 ledger.csv、details.csv 和 rates.csv，核对月结。只处理当日或更早状态为 paid 的订单。提交 report.json。";
  const dispatch =
    "请把 jobs.csv 的维修工单分配给 staff.csv 的技师。选能完整做完且开工最早的技师，同一时刻优先编号小的。提交 work.json。保留其他文件原样。";
  for (const request of [
    dispatch,
    "请安排团队先后协作。先由执行员按要求实际写文件。随后由复核员独立验收。\n" +
      dispatch,
    "根据 slots.csv 和 roster.csv 排班，只选能按时做完的员工。交付 schedule.csv。保留原件原样。",
    dated,
    "读取 forms.csv、rules.csv。只取状态为 approved 的单据，负数算冲销。交付 result.csv。",
    "按 rules.tsv 处理。仅处理状态为成功的订单。交付 fees.json。",
    filter,
    "请安排团队先后协作。撰写员填写，复核员核实。\n" + filter,
    "读取 cases.tsv。只保留状态为 closed 的工单。交付 cases.json。",
    "根据 list.txt 做归档清单。以正文中的编号、版本、状态为准。提交 files.json。",
  ])
    assert.deepEqual(
      await plans({ ...fresh, text: request }),
      [[2], "clarify"],
      request,
    );
  for (const input of [
    { ...fresh, text: dispatch, replyText: "previous" },
    { ...fresh, text: dispatch, recentFocus: "earlier" },
    { ...fresh, text: dispatch, limitedGoalCatalog: true },
    {
      ...fresh,
      text: dispatch,
      goals: [{ id: "a", title: "old", state: "active" }],
    },
    { ...fresh, text: "上次的做完了吗？" + dispatch },
    { ...fresh, text: dispatch + "汇报上周进度。" },
    { ...fresh, text: dispatch + "确认后再开始。" },
    { ...fresh, text: "先别执行。" + dispatch },
    { ...fresh, text: "等我确认。" + dispatch },
    { ...fresh, text: "示例：" + dispatch },
    { ...fresh, text: "选能按时做完的员工。交付 schedule.csv。" },
    { ...fresh, text: dispatch.split("提交")[0] },
    {
      ...fresh,
      text: dispatch.replace(
        "选能完整做完且开工最早的技师",
        "问下技师何时做完",
      ),
    },
    { ...fresh, text: dated, replyText: "previous" },
    { ...fresh, text: dated, recentFocus: "pending" },
    { ...fresh, text: dated + "最近进度如何？" },
    { ...fresh, text: dated + "再汇报进度。" },
    { ...fresh, text: dated + "批准后开始。" },
    { ...fresh, text: "先别执行。" + dated },
    { ...fresh, text: "只给方案。" + dated },
    {
      ...fresh,
      text: "只处理当日或更早状态为 paid 的订单。交付 report.json。",
    },
    { ...fresh, text: dated.replace("订单", "委托") },
    { ...fresh, text: dated.replace("订单", "其他工作") },
    { ...fresh, text: dated.replace("paid", "完成了吗") },
    { ...fresh, text: filter, replyText: "previous" },
    {
      ...fresh,
      text: filter,
      goals: [{ id: "active", title: "bills", state: "active" }],
    },
    { ...fresh, text: filter, limitedGoalCatalog: true },
    { ...fresh, text: filter, recent: ["ledger"] },
    { ...fresh, text: filter, replyTargets: ["earlier"] },
    { ...fresh, text: "先查一下状态。" + filter },
    { ...fresh, text: "这次对账状态如何？" + filter },
    { ...fresh, text: filter + "再告诉我进度。" },
    { ...fresh, text: "等我确认。" + filter },
    { ...fresh, text: "示例：" + filter },
    { ...fresh, text: "先查状态。按状态分组。提交 summary.json。" },
    { ...fresh, text: "只保留状态为正常的记录。提交 report.json。" },
    { ...fresh, text: filter.split("提交")[0] },
    { ...fresh, text: "读取 events.csv。只看正在做的状态。提交 report.json。" },
  ])
    assert.deepEqual(await plans(input), [[1], "status"], input.text);
  for (const input of [
    { text, goals: [] },
    { ...fresh, goals: [{ id: "known", title: "work", state: "active" }] },
    { ...fresh, limitedGoalCatalog: true },
    { ...fresh, replyText: "Earlier request" },
    { ...fresh, text: "查一下这份委托的状态，提交 summary.json。" },
    {
      ...fresh,
      text: "Have you finished the status report? Save as report.csv",
    },
    { ...fresh, text: "上次设备维护是什么状态？" },
    {
      ...fresh,
      text: "查询状态。提交 summary.json，按状态汇总。不知道任务名称。",
    },
    { ...fresh, text: "请告诉我状态。上次只要求提交 summary.json。" },
    {
      ...fresh,
      text: "What is the status? Count by status. Save as result.csv",
    },
    { ...fresh, text: "先不要执行。按状态统计。提交 summary.json。" },
    { ...fresh, text: "先查进度。提交 summary.json。" },
    { ...fresh, text: "先不要执行。查看设备状态。提交 summary.json。" },
  ])
    assert.deepEqual(await plans(input), [[1], "status"], input.text);
});

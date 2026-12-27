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

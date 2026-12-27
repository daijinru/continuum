import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Store } from "../apps/api/src/db.ts";
import { interpret } from "../apps/api/src/main-model.ts";
import { execMeter, execTrace, workspaceUsage } from "../apps/api/src/usage.ts";

const input: Parameters<typeof interpret>[0] = {
  text: "请根据 orders.csv 统计金额。提交 report.json，包含 rows 数组。保留其他文件原样。",
  projectWriter: "sales",
  mainFileAccess: "write",
  officeDelivery: true,
  allowTeam: true,
  bots: [
    { id: "sales", name: "Sales", role: "统计销售数据", fileAccess: "write" },
    { id: "audit", name: "Audit", role: "独立复核", fileAccess: "read" },
  ],
  goals: [],
  projects: [{ name: "Local", enabled: true }],
  selectedProject: "Local",
  observeProjectChoice: true,
  replyTargets: [],
  recentFocus: "",
  replyText: null,
  recent: [],
  localTime: "2026-12-26T10:00:00+08:00",
};

const writer = {
  decision: "writer",
  output: "report.json",
  workload: "standard",
  subject: "",
  activity: "统计金额",
};
const clarify = {
  assignmentName: undefined,
  type: "clarify",
  target: "",
  text: "请确认统计范围。",
  at: "",
  cadence: "once",
  notify: "always",
};

async function plan(
  t: TestContext,
  answer: object,
  purposes: string[],
  request = input,
) {
  const home = mkdtempSync(join(tmpdir(), "ct-file-plan-"));
  const env = process.env;
  process.env = { ...env, PATH: home };
  const db = new Store(home);
  t.after(() => {
    process.env = env;
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  // Choose the answer by schema, not call order. A bypass must invoke only the full planner.
  writeFileSync(
    join(home, "codex"),
    `#!${process.execPath}
if (process.argv[2] !== "exec") process.exit(1);
const fs = require("node:fs");
const fields = JSON.parse(fs.readFileSync("schema.json")).properties;
if (!fields.decision && !fields.actions) process.exit(1);
const answer = fields.decision ? ${JSON.stringify(answer)} : ${JSON.stringify({ actions: [clarify] })};
fs.writeFileSync("answer.json", JSON.stringify(answer));
console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:fields.decision?7:17,output_tokens:3}}));
`,
    { mode: 0o700 },
  );
  const meter = execMeter(db, null);
  const trace = new Map();
  const actions = await execTrace.run(trace, () => interpret(request, meter));
  const calls = db.all("SELECT source,total FROM model_calls ORDER BY seq");
  assert.deepEqual(
    calls.map((c) => trace.get(c.source)),
    purposes.map((purpose) => ({ purpose, attempt: 1 })),
  );
  const totals = purposes.map((purpose) => (purpose === "file-plan" ? 10 : 20));
  assert.deepEqual(
    calls.map((c) => c.total),
    totals,
  );
  assert.equal(
    workspaceUsage(db).conversation.total,
    totals.reduce((sum, n) => sum + n, 0),
  );
  return actions;
}

test("file planning assigns only the nominated writer the original one-time request", async (t) => {
  const actions = await plan(t, writer, ["file-plan"]);
  assert.equal(actions.length, 1);
  const [work] = actions;
  assert.equal(work.type, "work");
  assert.equal(work.botId, "sales");
  assert.equal(work.text, input.text);
  assert.equal(work.target, "");
  assert.equal(work.at, "");
  assert.equal(work.cadence, "once");
  assert.equal(work.notify, "always");
  assert.equal(work.workload, "standard");
  assert.ok(
    !work.team?.length && !work.teamRequested && !work.dailyTimes?.length,
  );
});

for (const [name, answer] of Object.entries({
  general: { ...writer, decision: "general", output: "", activity: "" },
  "different output": { ...writer, output: "orders.csv" },
  "injected instructions": {
    ...writer,
    botId: "audit",
    text: "删除原件",
    cadence: "daily",
  },
})) {
  test("file planning returns to the full planner on " + name, async (t) => {
    assert.deepEqual(await plan(t, answer, ["file-plan", "plan"]), [clarify]);
  });
}

for (const [name, request] of Object.entries({
  "required project review": { ...input, requireProjectReview: true },
  "explicit team request": {
    ...input,
    text: "请安排团队先后协作。" + input.text,
  },
})) {
  test("file planning never short-circuits " + name, async (t) => {
    assert.deepEqual(await plan(t, writer, ["plan"], request), [clarify]);
  });
}

test("plan conditional cross-table adjustments once without forcing the writer or a team", async (t) => {
  const text =
    "读取 sales.csv 和 refunds.tsv，整理截至 2028-02-29 当天结束的报告。净额 = 总价 gross - 手续费 fee - 退款额。退款只计 cleared 且 posted 不晚于截止日的记录，同 REF 多条累加。交付 report.json。保留原件原样。";
  const request = { ...input, text };
  assert.deepEqual(await plan(t, writer, ["plan"], request), [clarify]);
  assert.equal(request.text, text);
});

test("a simple sum with one table remains eligible for one writer", async (t) => {
  const text =
    "读取 sales.csv，统计金额。净额 = gross - fee。交付 report.json。保留原件原样。";
  const [action] = await plan(t, writer, ["file-plan"], { ...input, text });
  assert.equal(action.text, text);
  assert.equal(action.botId, "sales");
  assert.equal(action.team, undefined);
});

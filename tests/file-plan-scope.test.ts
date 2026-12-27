import assert from "node:assert/strict";
import test from "node:test";
import { filePlan } from "../apps/api/src/file-plan.ts";
import type { Interpret } from "../apps/api/src/main-model.ts";

const request =
  "根据 sales.csv 统计上月营收。交付 report.json，包含 rows 数组。保留其他文件原样。";
const input: Parameters<Interpret>[0] = {
  text: request,
  projectWriter: "a",
  mainFileAccess: "write",
  bots: [
    { id: "a", name: "Analyst", role: "销售报表", fileAccess: "write" },
    { id: "b", name: "Audit", role: "只读核对", fileAccess: "read" },
  ],
  allowTeam: true,
  goals: [],
  recent: [],
  recentFocus: "",
  replyTargets: [],
  projects: [{ name: "Reports", enabled: true }],
  selectedProject: "Reports",
};
test("the small file planner cannot alter the project, author or request", () => {
  const plan = filePlan(input)!;
  assert.ok(plan.prompt.includes(request));
  assert.ok(plan.prompt.includes("销售报表"));
  assert.ok(!plan.prompt.includes("只读核对"));
  const choice = {
    decision: "writer",
    workload: "standard",
    output: "report.json",
    subject: "",
    activity: "",
  };
  const action = plan.validate(choice)!;
  assert.equal(action.botId, "a");
  assert.equal(action.text, request);
  assert.equal(action.cadence, "once");
  for (const patch of [
    { decision: "general" },
    { decision: "write" },
    { project: "Other" },
    { botId: "b" },
    { at: "tomorrow" },
    { output: "REPORT.JSON" },
    { output: "../report.json" },
    { workload: "anything" },
  ])
    assert.equal(plan.validate({ ...choice, ...patch }), undefined);
});

test("keep the full planner for anything outside an isolated document assignment", () => {
  for (const option of [
    { projectWriter: undefined },
    { projectWriter: "b" },
    { goals: [{ id: "g", title: "previous", state: "active" }] },
    { recent: ["context"] },
    { recentFocus: "older" },
    { replyText: "prior" },
    { replyTargets: ["prior"] },
    { mainBot: { notes: "ask first" } },
    { attachedImages: 1 },
    { documentTeam: true },
    { targetQuestion: "which?" },
    { oneTimeProjectChoice: true },
    { repairTeam: true },
    { requireProjectReview: true },
    { projects: [{ name: "Other", enabled: true }] },
    { limitedProjectCatalog: true },
    { connectorEvents: ["event"] },
    { unknownOverride: true },
    {
      bots: [
        ...input.bots!,
        { id: "c", name: "Other", role: "write", fileAccess: "write" as const },
      ],
    },
  ])
    assert.equal(
      filePlan({ ...input, ...option }),
      undefined,
      JSON.stringify(option),
    );
  for (const extra of [
    "先别执行。",
    "暂不执行。",
    "先问我。",
    "只给方案。",
    "等我确认。",
    "请再交给 Audit。",
    "团队需要协作。",
    "每天执行。",
    "明天再做。",
    "独立复核。",
    "需要验收。",
    "修改 index.ts。",
    "先改代码。",
    "删掉原件。",
    "发给同事。",
    "推送到远程。",
    "告诉我上次进展。",
    "另外还要安排会议。",
    "请用另一个项目。",
    "运行 npm test。",
    "please review.",
    "交付 extra.md。",
    "参考 https://example.com",
    "覆盖 ../data.csv",
    "使用 /tmp/data.txt",
    "切换到默认目录。",
  ])
    assert.equal(
      filePlan({ ...input, text: request + extra }),
      undefined,
      extra,
    );
  for (const text of [
    request.split("保留")[0],
    request.replace("统计上月营收", "检查营业额是否达标"),
    request.replace("统计上月营收", "判断各商户能否参加活动"),
    request.replace("统计上月营收", "的单价和 fees.csv 的费率计算总价"),
    request.replace("sales.csv", "数据"),
    "示例：" + request,
  ])
    assert.equal(filePlan({ ...input, text }), undefined);
});

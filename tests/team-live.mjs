// Opt-in. Uses both real CLIs with a generated, read-only project.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";
import { botTasks } from "../apps/api/src/bot-tasks.ts";

if (process.argv.includes("--user-settings")) {
  for (const key of Object.keys(process.env))
    if (key.startsWith("ANTHROPIC_") || key === "CLAUDE_CODE_OAUTH_TOKEN")
      delete process.env[key];
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-team-")));
const server = await createServer({
  home: join(root, "data"),
  seed: false,
  worker: false,
});
const { app, db, worker } = server;
const post = async (path, payload) => {
  const r = await app.inject({
    url: "/api/v1" + path,
    method: "POST",
    payload,
    headers: { "x-continuum-token": server.token },
  });
  assert.equal(r.statusCode, 200, r.json().error);
  return r.json().data;
};
try {
  const path = join(root, "demo");
  mkdirSync(path);
  const marker = randomBytes(5).toString("hex");
  const files = {
    "README.md": "验收编号 " + marker + "。首次打开应用时，空数据会显示错误。",
    "view.js":
      "export const render = rows => rows.length ? rows.join(',') : 'Error';",
  };
  for (const [name, data] of Object.entries(files))
    writeFileSync(join(path, name), data);
  const workspaceId = db.workspace(path, "demo").id;
  const roles = [
    ["产品经理", "提炼用户需求与验收条件"],
    ["架构师", "分析模块职责和技术方案"],
    ["研发工程师", "核实源码并给出开发步骤和测试办法"],
    ["代码审查员", "审查实现和回归风险"],
    ["工作秘书", "汇总所有成员的结果，撰写评审报告"],
  ];
  for (const [name, role] of roles)
    await post("/bots", {
      name,
      role,
      automatic: true,
      provider: name === "研发工程师" ? "codex" : "claude",
      folders: [{ path, writable: false }],
    });
  await post("/conversation/messages", {
    key: randomUUID(),
    workspaceId,
    text: "请组织研发团队全员协作评审当前项目的空数据体验。根据 README.md 和 view.js，提炼需求和验收条件，分析架构，核实代码并拟定开发计划，审查回归风险，最后交付一份汇总报告。每位成员最多写 100 字，保留 README 中的验收编号。只读，不修改文件。",
  });
  const goal = db.one("SELECT id FROM public_goals");
  assert.ok(goal, "No team assignment");
  const tasks = () => botTasks(db, goal.id);
  console.log(
    "Team",
    tasks().map((t) => [t.stage, t.name, t.provider, t.description]),
  );
  assert.deepEqual(
    new Set(tasks().map((t) => t.name)),
    new Set(roles.map(([n]) => n)),
  );
  const start = Date.now();
  let last = "";
  for (;;) {
    await worker.tick();
    const rows = tasks();
    const current = rows.map((t) => t.status).join(" ");
    if (last !== current) console.log(current);
    last = current;
    const done = db.one(
      "SELECT kind FROM main_messages WHERE origin=?",
      "plan:" + goal.id,
    );
    if (done) {
      const counts = db.all(
        `SELECT t.position, sum(u.total) tokens FROM bot_tasks t
         LEFT JOIN token_usage u ON u.goal_id=t.goal_id WHERE t.root=?
         GROUP BY t.position ORDER BY t.position`,
        goal.id,
      );
      console.log("Elapsed ms", Date.now() - start, "Member token counts", counts);
      for (const row of rows)
        console.log(row.name, row.status, {
          hasReply: !!row.reply,
          needsInput: !!row.question,
          marker: row.reply?.includes(marker),
        });
      assert.equal(done.kind, "result");
      assert.ok(rows.every((t) => t.status === "succeeded" && t.reply));
      assert.ok(
        rows.at(-1).reply.includes(marker),
        "Final report lost the sample marker",
      );
      break;
    }
    assert.ok(Date.now() - start < 300000, "Team timed out");
    await wait(500);
  }
  for (const [name, data] of Object.entries(files))
    assert.equal(readFileSync(join(path, name), "utf8"), data);
  console.log("PASS five real replies, final marker and unchanged files");
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}

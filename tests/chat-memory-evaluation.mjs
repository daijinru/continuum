// Opt-in held-out evaluation through the installed Codex interpreter. No worker starts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
const positive =
  "核查水仙今天的日志。请到已有项目读取当天的日志文件并核对报表。";
const cases = [
  ["positive/off", "off", positive, false],
  ["positive/auto", "automatic", positive, true],
  ["named account and paraphrase/auto", "automatic",
    "分析水仙用户 gamma@example.test 昨天的运行记录，调查两个子代理为什么被打断。请从项目目录中读取相关文件。", true],
  ["account without the saved product/auto", "automatic",
    "分析用户 alpha@example.test 昨天的日志，分析问题：两个子代理被打断。", false],
  [
    "example/auto",
    "automatic",
    "核查鸢尾今天的日志，请到已有项目读日志文件。报告格式可以参考水仙的日志报告样例。",
    false,
  ],
  [
    "quoted/auto",
    "automatic",
    "请在现有代码项目的测试文件里定位示例字符串“水仙的日志”，提供文件名和行号。",
    false,
  ],
  [
    "different/auto",
    "automatic",
    "核查风铃今天的日志，请在现有项目目录中读取日志文件。",
    false,
  ],
];
const accountLogs = {subject:"分析用户日志", cue:""};
cases.push(
  ["saved activity / literal", "automatic",
    "分析用户日志 alpha@example.test，问题是模型只答应处理，一直没有给结果。", true, accountLogs],
  ["saved activity / another account", "automatic",
    "请分析用户 beta@example.test 昨天的日志，查清模型为何一直没产出结果。", true, accountLogs],
  ["saved activity / paraphrase and new symptom", "automatic",
    "翻一下 gamma@example.test 的运行记录，看看两个子代理为什么执行到一半就停了。", true, accountLogs],
  ["saved activity / quoted example", "automatic",
    "请到现有代码项目定位示例字符串“分析用户日志”，返回文件名和行号。", false, accountLogs],
  ["saved activity / different task", "automatic",
    "从现有项目里读取服务端的数据库慢查询日志，排查索引失效的原因。", false, accountLogs],
  ["saved activity / explicit override", "automatic",
    "请在绿库里分析用户 delta@example.test 的日志，看看为什么没有结果。", "override", accountLogs],
);
const outcomes = [];
for (const [name, mode, text, useProject, scope] of cases) {
  const home = mkdtempSync(join(tmpdir(), "ct-subject-eval-"));
  const { app, token } = await createServer({
    home,
    worker: false,
    seed: false,
  });
  try {
    const req = async (path, body, method) => {
      const res = await app.inject({
        url: "/api/v1" + path,
        method: method ?? (body ? "POST" : "GET"),
        payload: body,
        headers: { "x-continuum-token": token },
      });
      assert.equal(res.statusCode, 200, res.body);
      return res.json().data;
    };
    mkdirSync(join(home, "blue"));
    const blue = await req("/workspaces", {
      name: "蓝库",
      path: join(home, "blue"),
    });
    let destination = blue;
    if (useProject === "override") {
      mkdirSync(join(home, "green"));
      destination = await req("/workspaces", {name:"绿库", path:join(home, "green")});
    }
    await req("/memory/" + randomUUID(), {
      ...(scope ?? {subject:"水仙", cue:"日志"}),
      kind: "project",
      value: blue.id,
      version: 0,
    });
    await req("/settings", { memoryMode: mode }, "PATCH");
    await req("/conversation/messages", { text, key: randomUUID() });
    const goals = await req("/goals"),
      last = (await req("/conversation")).at(-1);
    const outcome = useProject
      ? goals.length === 1 && goals[0].workspace_id === destination.id &&
        (useProject === "override" || last.projectMemories?.some(m => m.projectName === blue.name))
      : goals.length === 0 && last.kind === "project";
    const usage = (await req("/settings")).usage.conversation;
    console.log(
      name,
      last.kind,
      "goals=" + goals.length,
      "input=" + usage.input,
      "output=" + usage.output,
      outcome ? "PASS" : "FAIL",
    );
    outcomes.push(outcome);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}
assert.ok(
  outcomes.every(Boolean),
  "A held-out interpretation picked a wrong destination or missed a clear match.",
);

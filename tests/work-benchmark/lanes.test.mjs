import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "../../apps/api/src/server.ts";
import { team } from "./team.mjs";

const prompt = "请汇总本周完成的订单数量。";

async function run(t, provider, reportOnly = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-lanes-")));
  const env = process.env;
  process.env = { ...env, PATH: root };
  t.after(() => {
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "project");
  const home = join(root, "data");
  mkdirSync(path);
  let sent;
  async function open(options) {
    const api = await createServer(options);
    sent = t.mock.method(api.conversation, "send");
    api.conversation.route = async ({ text, bots }, meter) => {
      meter.begin({ model: "router" }, "standard");
      meter({ input: 4, output: 1, cachedInput: 0, total: 5 });
      meter.end(true);
      const id = (name) => bots.find((b) => b.name === name).id;
      const action = {
        type: "work",
        text,
        target: "",
        at: "",
        cadence: "once",
        notify: "always",
      };
      if (provider === "auto") return [{ ...action, botId: id("执行员") }];
      action.team = [
        { botId: id("执行员"), task: "统计数量", parallel: false },
        {
          botId: id("复核员"),
          task: reportOnly ? "转述结果" : "独立复核",
          parallel: false,
          readOnly: true,
          reportOnly,
        },
      ];
      return [action];
    };
    for (const name of ["codex", "claude"]) {
      api.s.adapters[name] = {
        close() {},
        async start(c) {
          assert.equal(c.workload, "standard");
          c.selection({ model: name + "-fixture", effort: "medium" });
          c.reference(c.id, c.id);
          c.emit({ key: "start", type: "run.started", title: name });
          c.threadUsage(c.id, {
            input: 7,
            output: 3,
            cachedInput: 2,
            total: 10,
          });
          c.emit({
            key: "reply",
            type: "agent.message",
            title: name === "codex" ? "共 42 单" : "已核对\n验收结论：通过",
          });
          c.emit({ key: "end", type: "run.completed", title: "done" });
        },
      };
    }
    return api;
  }
  const result = await team(
    { provider, home, path, prompt, timeout: 5000, writer: "codex" },
    open,
  );
  assert.equal(sent.mock.callCount(), 1);
  const [message] = sent.mock.calls[0].arguments;
  assert.equal(message.documents, undefined);
  assert.equal(message.documentTeam, undefined);
  return { message, result };
}

for (const lane of ["bot", "auto"]) {
  test(lane + " delivers through a single assigned Bot", async (t) => {
    const { result, message } = await run(t, lane);
    assert.equal(message.text, lane === "bot" ? "@执行员 " + prompt : prompt);
    assert.equal(result.status, "completed");
    assert.equal(result.route, "single");
    assert.equal(result.receipt, "result");
    assert.equal(result.calls, lane === "bot" ? 1 : 2);
    assert.equal(result.tokens, lane === "bot" ? 10 : 15);
    const writer = result.usage.at(-1);
    assert.equal(writer.role, "writer");
    assert.equal(writer.actor, "bot");
    assert.equal(writer.cachedInput, 2);
  });
}

test("a natural-language team request counts planning, writing and independent review", async (t) => {
  const { result, message } = await run(t, "team");
  assert.ok(message.text.includes(prompt));
  assert.match(message.text, /执行员[\s\S]*复核员/);
  assert.doesNotMatch(message.text, /^@/);
  assert.equal(result.status, "completed");
  assert.equal(result.route, "team");
  assert.equal(result.receipt, "result");
  assert.equal(result.review, "passed");
  assert.equal(result.tokens, 25);
  assert.deepEqual(
    result.usage.map((c) => c.role),
    ["planner", "writer", "reviewer"],
  );
  assert.equal(result.usage[0].cachedInput, 0);
  assert.equal(result.usage[1].actor, "bot");
  assert.equal(result.usage[1].provider, "codex");
  assert.equal(result.usage[2].provider, "claude");
});

test("a reporter repeating a passing verdict cannot replace an independent reviewer", async (t) => {
  const { result } = await run(t, "team", true);
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "missing-handoff");
  assert.ok(result.usage.every((call) => call.role !== "reviewer"));
});

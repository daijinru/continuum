import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "../../apps/api/src/server.ts";
import { invocation, team } from "./team.mjs";

const prompt = "请汇总本周完成的订单数量。";
const timeout = 5000;

async function run(
  t,
  provider,
  { reportOnly = false, trace = false, stall = false, checks } = {},
) {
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
      if (trace) {
        for (const [purpose, attempt, ok] of [
          ["plan", 1, false],
          ["plan", 2, true],
          ["team-correction", 1, true],
          ["document-confirmation", 1, false],
          ["status", 1, true],
        ]) {
          meter.begin({ model: "fixture-router" }, "standard", {
            purpose,
            attempt,
          });
          meter({ input: 3, output: 1, total: 4, cachedInput: 0 });
          meter.end(ok);
        }
      } else {
        meter.begin({ model: "router" }, "standard");
        meter({ input: 4, output: 1, cachedInput: 0, total: 5 });
        meter.end(true);
      }
      const id = (name) => bots.find((b) => b.name === name).id;
      const action = {
        type: "work",
        text,
        target: "",
        at: "",
        cadence: "once",
        notify: "always",
      };
      if (trace) return [action];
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
          if (name === "claude") {
            for (const quietMs of [172300, 1200])
              c.emit({
                key: "retry-" + quietMs,
                type: "team.activity",
                title: "test",
                data: { providerRetry: true, quietMs },
              });
            c.emit({
              key: "unrelated",
              type: "team.activity",
              title: "Claude Code 正在重试请求",
            });
          }
          if (checks) {
            checks.forEach((item, i) =>
              c.emit(
                item === "edit"
                  ? {
                      key: "edit" + i,
                      type: "file.changed",
                      title: "file",
                      data: { status: "completed", path: "rule.mjs" },
                    }
                  : {
                      key: "test" + i,
                      type: "team.activity",
                      title: "test",
                      data: { ...success, ...item },
                    },
              ),
            );
          }
          if (stall) {
            c.threadUsage(c.id, {
              input: 175,
              output: 25,
              cachedInput: 80,
              total: 200,
            });
            t.mock.timers.setTime(Date.now() + timeout);
            return;
          }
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
    {
      provider,
      home,
      path,
      prompt,
      timeout,
      writer: trace ? "claude" : "codex",
      ...(checks && { check: command }),
    },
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
  assert.equal(result.usage[2].providerRetries, 2);
  assert.equal(result.usage[2].longestRetryGapMs, 172300);
  assert.equal(result.usage[2].retry, false);
  assert.equal(result.usage[1].providerRetries, undefined);
});

test("a writer timeout keeps elapsed time and leaves final usage unknown", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { result } = await run(t, "team", { stall: true });
  assert.equal(result.status, "timeout");
  assert.equal(result.calls, 2);
  const [planner, writer] = result.usage;
  assert.equal(planner.status, "succeeded");
  assert.equal(planner.total, 5);
  assert.equal(writer.role, "writer");
  assert.equal(writer.model, "codex-fixture");
  assert.equal(result.tokens, null);
  for (const key of ["input", "output", "cachedInput", "total"])
    assert.equal(writer[key], null, key);
  assert.equal(writer.ms, timeout);
});

test("a reporter repeating a passing verdict cannot replace an independent reviewer", async (t) => {
  const { result } = await run(t, "team", { reportOnly: true });
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "missing-handoff");
  assert.ok(result.usage.every((call) => call.role !== "reviewer"));
});

test("a configured writer cannot mask a different worker or a planning follow-up", async (t) => {
  const { result } = await run(t, "auto", { trace: true });
  assert.equal(result.configuredWriter, "claude");
  assert.equal(result.writer, "codex");
  assert.equal(result.writerActor, "main");
  assert.deepEqual(
    result.usage.map((c) => [c.purpose, c.attempt, c.retry]),
    [
      ["plan", 1, false],
      ["plan", 2, true],
      ["team-correction", 1, false],
      ["document-confirmation", 1, false],
      ["status", 1, false],
      ["write", 1, false],
    ],
  );
});

test("new work, a recheck and a resumed thread each have a distinct purpose", () => {
  const source = "now",
    writer = { stage: 0 },
    reader = { stage: 1, readOnly: true };
  for (const [step, previous_status, purpose] of [
    [writer, null, "write"],
    [{ ...writer, readOnly: true }, null, "research"],
    [reader, null, "review"],
    [{ ...writer, correction: true }, null, "repair"],
    [{ ...reader, correction: true }, null, "recheck"],
    [{ ...reader, retryReview: true }, null, "recheck"],
    [
      { ...reader, interrupted_run: "first", run: source },
      "succeeded",
      "verdict-confirmation",
    ],
    [
      { ...reader, interrupted_run: "first", run: source },
      "interrupted",
      "recovery",
    ],
    [{ ...reader, evidence: "supply" }, null, "evidence"],
    [{ ...reader, reportOnly: true }, null, "summary"],
  ])
    assert.deepEqual(
      invocation({ source, previous_status }, step, [writer, reader]),
      { purpose, attempt: 1, retry: false },
    );
  assert.deepEqual(invocation({ source: "exec:legacy" }, undefined, []), {
    purpose: "unknown",
    attempt: null,
    retry: null,
  });
});

const command = ["node", "--test", "rule.test.mjs"];
const success = {
  command: JSON.stringify(command),
  managedCheck: true,
  checkType: "test",
  environment: "sandbox",
  checkId: createHash("sha256").update(JSON.stringify(command)).digest("hex"),
  passed: true,
  exitCode: 0,
};
for (const [label, checks, expected] of [
  ["current matching sandbox test", ["edit", {}], "observed-pass"],
  ["test before the final change", ["edit", {}, "edit"], "missing"],
  ["no recorded change", [{}], "missing"],
  ["wrong command", ["edit", { checkId: "other" }], "missing"],
  [
    "baseline only",
    ["edit", { managedCheck: false, baselineCheck: true }],
    "missing",
  ],
  ["diagnostic only", ["edit", { diagnostic: true }], "missing"],
  ["unmanaged", ["edit", { managedCheck: false }], "missing"],
  ["different environment", ["edit", { environment: "desktop" }], "missing"],
  ["later failure", ["edit", {}, { passed: false, exitCode: 1 }], "failed"],
  [
    "blocked",
    ["edit", { passed: false, blocked: true, exitCode: null }],
    "blocked",
  ],
])
  test("single writer check evidence - " + label, async (t) => {
    const { result } = await run(t, "bot", { checks });
    assert.equal(result.check, expected);
    assert.equal(result.review, undefined);
    assert.equal(result.calls, 1);
  });

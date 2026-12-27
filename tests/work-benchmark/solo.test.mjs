import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ClaudeAdapter } from "../../packages/claude-adapter/src/index.ts";
import { CodexAdapter } from "../../packages/codex-adapter/src/index.ts";
import { solo } from "./solo.mjs";

for (const [status, event] of [
  ["timeout", null],
  ["blocked", "input.requested"],
  ["completed", "run.completed"],
]) {
  test(
    "solo preserves call metadata and reports only final usage on " + status,
    async (t) => {
      const path = mkdtempSync(join(tmpdir(), "ct-solo-"));
      t.after(() => rmSync(path, { recursive: true, force: true }));
      const selection = {
        model: "fixture-writer",
        effort: "medium",
        fallback: false,
      };
      const final = { input: 20, output: 4, cachedInput: 7, total: 24 };
      t.mock.method(CodexAdapter.prototype, "start", async (ctx) => {
        ctx.selection(selection);
        ctx.threadUsage(ctx.id, {
          input: 11,
          output: 2,
          cachedInput: 5,
          total: 13,
        });
        if (status === "completed") ctx.threadUsage(ctx.id, final);
        if (event) ctx.emit({ key: "end", type: event, title: status });
      });
      const interrupt = t.mock.method(
        CodexAdapter.prototype,
        "interrupt",
        async () => {},
      );
      t.mock.method(CodexAdapter.prototype, "close", () => {});
      const result = await solo({
        provider: "codex",
        path,
        prompt: "核对样本",
        timeout: 20,
      });
      assert.equal(result.status, status);
      assert.equal(interrupt.mock.callCount(), status === "completed" ? 0 : 1);
      assert.equal(result.calls, 1);
      assert.deepEqual(result.models, [selection.model]);
      assert.equal(result.usage.length, 1);
      const [call] = result.usage;
      assert.equal(call.provider, "codex");
      assert.equal(call.role, "writer");
      assert.ok(Number.isSafeInteger(call.ms) && call.ms >= 0);
      for (const [key, value] of Object.entries(selection))
        assert.equal(call[key], value);
      const completed = status === "completed";
      assert.equal(result.tokens, completed ? final.total : null);
      for (const [key, value] of Object.entries(final))
        assert.equal(call[key], completed ? value : null, key);
    },
  );
}

test("Claude API retries survive timeout without inventing usage or a new call", async (t) => {
  const path = mkdtempSync(join(tmpdir(), "ct-solo-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  t.mock.method(ClaudeAdapter.prototype, "start", async (c) => {
    c.selection({ model: "claude-fixture" });
    c.threadUsage(c.id, { input: 3, output: 2, cachedInput: 1, total: 5 });
    for (const quietMs of [141000, 23])
      c.emit({
        key: "retry-" + quietMs,
        type: "agent.activity",
        title: "test",
        data: { providerRetry: true, quietMs },
      });
    c.emit({
      key: "unrelated",
      type: "agent.message",
      title: "test",
      data: { providerRetry: true, quietMs: 150000 },
    });
  });
  t.mock.method(ClaudeAdapter.prototype, "interrupt", async () => {});
  t.mock.method(ClaudeAdapter.prototype, "close", () => {});
  const result = await solo({
    provider: "claude",
    path,
    prompt: "订单核对",
    timeout: 30,
  });
  assert.equal(result.calls, 1);
  assert.equal(result.status, "timeout");
  const [call] = result.usage;
  assert.equal(call.retry, false);
  assert.equal(call.providerRetries, 2);
  assert.equal(call.longestRetryGapMs, 141000);
  assert.equal(call.total, null);
});

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "../../apps/api/src/server.ts";
import { gradeAttempt } from "./attempt.mjs";
import { businessPrompt } from "./catalog.mjs";
import { dispatchDrill, drillOutcome } from "./revision.mjs";
import { compare } from "./compare.mjs";
import { team } from "./team.mjs";

async function run(t, mode) {
  const task = dispatchDrill();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-revision-")));
  const env = process.env;
  process.env = { ...env, PATH: root };
  t.after(() => {
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "project");
  mkdirSync(path);
  for (const [name, text] of Object.entries(task.inputs))
    writeFileSync(join(path, name), text);

  async function open(options) {
    const api = await createServer(options);
    api.conversation.route = async ({ text, bots }, meter) => {
      meter.begin({ model: "router" }, "standard", {
        purpose: "plan",
        attempt: 1,
      });
      meter({ input: 4, output: 1, cachedInput: 0, total: 5 });
      meter.end(true);
      const id = (name) => bots.find((b) => b.name === name).id;
      return [
        {
          type: "work",
          text,
          target: "",
          at: "",
          cadence: "once",
          notify: "always",
          team: [
            { botId: id("执行员"), task: "分配工单", parallel: false },
            {
              botId: id("复核员"),
              task: "独立复核",
              parallel: false,
              readOnly: true,
            },
          ],
        },
      ];
    };
    for (const provider of ["claude", "codex"]) {
      let thread;
      api.s.adapters[provider] = {
        close() {},
        async start(c) {
          assert.equal(c.workspace, path);
          const resumed = !!thread;
          if (resumed) assert.equal(c.thread, thread);
          thread ??= c.id;
          c.selection({ model: provider + "-fixture", effort: "medium" });
          c.reference(thread, c.id);
          c.emit({ key: "start", type: "run.started", title: provider });
          const writer = provider === "claude";
          // Claude reports each turn. Codex reports a cumulative thread total.
          const total = writer ? (resumed ? 12 : 10) : resumed ? 35 : 20;
          const output = !writer && resumed ? 6 : 3;
          c.threadUsage(thread, {
            input: total - output,
            output,
            cachedInput: 2,
            total,
          });
          let title = "已交付";
          if (writer) {
            const files =
              resumed || mode === "already correct"
                ? task.expected
                : task.draft;
            writeFileSync(
              join(path, "result.json"),
              JSON.stringify(files["result.json"]),
            );
          } else {
            title =
              mode === "already correct" ||
              mode === "mistaken approval" ||
              (resumed && mode !== "rejected again")
                ? "验收结论：通过"
                : "J6 应由 A 在 10:15 开始。\n验收结论：不通过";
          }
          c.emit({ key: "reply", type: "agent.message", title });
          c.emit({ key: "end", type: "run.completed", title: "done" });
        },
      };
    }
    return api;
  }
  const result = await team(
    {
      provider: "team",
      writer: "claude",
      home: join(root, "data"),
      path,
      prompt: businessPrompt(task),
      timeout: 5000,
      ...(mode === "ordinary" ? {} : { drill: task }),
    },
    open,
  );
  return mode === "ordinary"
    ? gradeAttempt("team", task, path, result)
    : drillOutcome(task, path, result);
}

for (const mode of ["approved", "rejected again"]) {
  test(
    "one explicit revision preserves the first grade and counts both turns - " +
      mode,
    async (t) => {
      const result = await run(t, mode);
      assert.equal(result.first.reproduced, true);
      assert.equal(result.first.artifactPass, false);
      assert.equal(result.first.pass, false);
      assert.equal(result.first.receipt, "problem");
      assert.equal(result.first.calls, 3);
      assert.equal(result.first.tokens, 35);
      assert.equal(result.revisionRequested, true);
      assert.equal(result.calls, 5);
      assert.equal(result.tokens, 62);
      assert.deepEqual(
        result.usage.map((u) => [u.purpose, u.total, u.retry]),
        [
          ["plan", 5, false],
          ["write", 10, false],
          ["review", 20, false],
          ["repair", 12, false],
          ["recheck", 15, false],
        ],
      );
      assert.equal(result.artifactPass, true);
      const ok = mode === "approved";
      assert.equal(result.receipt, ok ? "result" : "problem");
      assert.equal(result.review, ok ? "passed" : "flagged");
      assert.equal(result.pass, ok);
    },
  );
}

test("a correct first submission does not count as a successful revision", async (t) => {
  const result = await run(t, "already correct");
  assert.equal(result.first.pass, true);
  assert.equal(result.first.reproduced, false);
  assert.equal(result.calls, 3);
  assert.ok(!result.revisionRequested);
  assert.equal(result.artifactPass, true);
  assert.equal(result.pass, false);
});

for (const mode of ["ordinary", "mistaken approval"]) {
  test("a failed grade alone cannot request revision - " + mode, async (t) => {
    const result = await run(t, mode);
    assert.ok(!result.revisionRequested);
    assert.equal(result.calls, 3);
    assert.equal(result.receipt, mode === "ordinary" ? "problem" : "result");
    assert.equal(result.artifactPass, false);
    assert.equal(result.pass, false);
  });
}

test("the controlled exercise cannot join a normal performance sample", () => {
  const task = dispatchDrill();
  const row = {
    id: task.id,
    trial: 1,
    lane: "team",
    route: "team",
    artifactPass: true,
    pass: true,
  };
  const mixed = compare([row, { ...row, id: "08-technician-dispatch" }]);
  assert.equal(mixed.lanes, null);
  assert.equal(mixed.conflicts[0].reason, "revision-drill");
});

test("an ordinary lane cannot trigger a drill or start providers", async () => {
  let opened = false;
  for (const input of [
    { provider: "auto" },
    { provider: "team", check: ["node", "--test"] },
    { provider: "bot" },
  ])
    await assert.rejects(
      team({ ...input, drill: dispatchDrill() }, () => {
        opened = true;
      }),
      /synthetic dispatch team/,
    );
  assert.equal(opened, false);
});

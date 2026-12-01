// Opt-in main chat replay using the installed Codex interpreter and an isolated local profile.
// Only the initial assignment and the worker's question are fixtures. All subsequent
// messages go through the real interpreter, queue and worker dispatch.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";

async function waitingChat(t, assignment, question, marked = true) {
  const home = mkdtempSync(join(tmpdir(), "ct-followup-eval-"));
  const open = () => createServer({ home, seed: false, worker: false });
  let server = await open();
  t.after(async () => {
    await server.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const api = async (path, payload) => {
    const response = await server.app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: { "x-continuum-token": server.token },
      payload,
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  };
  const send = (text, replyTo, key = randomUUID()) =>
    api("/conversation/messages", { key, text, replyTo });
  const latest = async () => (await api("/conversation")).at(-1);
  const starts = [];
  const worker = (ctx) => {
    starts.push(ctx);
    const first = starts.length === 1;
    ctx.reference(ctx.thread || randomUUID(), randomUUID());
    ctx.emit({ key: "start", type: "run.started", title: "Started" });
    ctx.emit({
      key: "answer",
      type: "agent.message",
      title: first ? question : "Synthetic work complete.",
      data: first && marked ? { followup: question } : {},
    });
    ctx.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  server.s.adapters.codex.start = worker;
  const route = server.conversation.route;
  server.conversation.route = async () => [
    {
      type: "work",
      text: assignment,
      project: "",
      target: "",
      cadence: "once",
      notify: "always",
      at: "",
    },
  ];
  await send(assignment);
  server.conversation.route = route;
  await server.worker.tick();
  const original = await latest();
  assert.equal(original.kind, marked ? "question" : "result");
  const [goal] = await api("/goals");
  return {
    api,
    send,
    latest,
    original,
    goal,
    starts,
    tick: () => server.worker.tick(),
    restart: async () => {
      await server.app.close();
      server = await open();
      server.s.adapters.codex.start = worker;
    },
  };
}

test("Independent request about the same publication starts new work and preserves the earlier question", async (t) => {
  const f = await waitingChat(
    t,
    "整理这篇文章 https://bulletin.example.test/posts/672",
    "我还没有文章正文。请粘贴全文或提供保存的文章。",
  );
  await f.send("最近有什么值得关注的？https://bulletin.example.test/");
  const answer = await f.latest();
  assert.equal(answer.kind, "ack", answer.body);
  const goals = await f.api("/goals");
  assert.equal(goals.length, 2, answer.body);
  const next = goals.find((g) => g.id !== f.goal.id);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(!f.starts[1].thread);
  assert.match(f.starts[1].instruction, /https:\/\/bulletin\.example\.test\//);
  assert.doesNotMatch(f.starts[1].instruction, /posts\/672|提供保存的文章/);
  assert.equal((await f.api("/goals/" + next.id + "/runs")).length, 1);
  assert.equal((await f.api("/goals/" + f.goal.id + "/runs")).length, 1);
  await f.send("进度怎么样", f.original.id);
  assert.match((await f.latest()).body, /请粘贴全文/);
});

test("Ambiguous extra link can become a separate assignment after restarting chat", async (t) => {
  const f = await waitingChat(
    t,
    "整理 https://digest.example.test/posts/311 这篇文章。",
    "请贴文章正文，或给一份可以读取的副本。",
  );
  const link = "https://magazine.example.test/notes/204";
  await f.send("还有这个：" + link);
  const question = await f.latest();
  assert.equal(question.kind, "question", question.body);
  assert.match(question.body, /另|新|单独|separate|new assignment/i);
  await f.tick();
  assert.equal(f.starts.length, 1);
  await f.restart();
  await f.send("单独整理刚发的那一份。", question.id);
  const result = await f.latest();
  assert.equal(result.kind, "ack", result.body);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(!f.starts[1].thread);
  assert.ok(f.starts[1].instruction.includes(link), f.starts[1].instruction);
  assert.doesNotMatch(f.starts[1].instruction, /posts\/311/);
  assert.equal((await f.api("/goals")).length, 2);
  assert.equal((await f.api("/goals/" + f.goal.id + "/runs")).length, 1);
});

test("A genuine partial report answer asks for the missing field and resumes the existing thread once", async (t) => {
  const f = await waitingChat(
    t,
    "Prepare a department spending report for a single quarter.",
    "Which department and quarter should the report cover?",
  );
  await f.send("The department is Lark.");
  const missing = await f.latest();
  assert.equal(missing.kind, "question", missing.body);
  assert.match(missing.body, /quarter|季度/i);
  await f.tick();
  assert.equal(f.starts.length, 1);
  const key = randomUUID();
  await f.send("Q3 of 2028", missing.id, key);
  await f.send("Q3 of 2028", missing.id, key);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(f.starts[1].thread);
  assert.match(f.starts[1].instruction, /Lark/);
  assert.match(f.starts[1].instruction, /Q3 of 2028/);
  assert.equal((await f.api("/goals")).length, 1);
});

test("A different deliverable in the same project goes through normal project selection", async (t) => {
  const f = await waitingChat(
    t,
    "Review the failing checkout test for the Finch project.",
    "Which test fixture or failing trace should I review?",
  );
  await f.send(
    "For Finch, add a keyboard shortcut to the settings page in the project.",
  );
  const q = await f.latest();
  assert.equal(q.kind, "project", q.body);
  assert.equal((await f.api("/goals")).length, 1);
  await f.tick();
  assert.equal(f.starts.length, 1);
  await f.send("进度怎么样", f.original.id);
  assert.match((await f.latest()).body, /test fixture/);
});

for (const [label, assignment, question, revision] of [
  [
    "article reading",
    "给我摘要这篇合成文章。",
    "请提供正文或在委托目录放一份完整副本。",
    "你看标题也行呀。",
  ],
  [
    "diagnostics",
    "Investigate the intermittent delivery delay.",
    "Can you upload the complete event logs so I can establish the root cause?",
    "Work from the timing notes we already have and list plausible causes with uncertainty.",
  ],
  [
    "code review",
    "Fix the issue in the Birch checkout flow.",
    "Which failing test case should I use to implement the fix?",
    "Hold off on edits. For this issue, review the existing diff and list the concerns.",
  ],
  [
    "provisional reporting",
    "整理这个季度的开支结算表。",
    "请发已签字的最终对账单，以便核对每笔结算。",
    "先按手上的草稿出一版估算，每个数都标成暂估。",
  ],
]) {
  test(
    "Revised requirements reach the same worker once: " + label,
    async (t) => {
      const f = await waitingChat(t, assignment, question);
      const [first] = await f.api("/goals/" + f.goal.id + "/runs");
      const key = randomUUID();
      await f.send(revision, f.original.id, key);
      const ack = await f.latest();
      assert.equal(ack.kind, "ack", ack.body);
      assert.match(ack.body, /新要求|revised requirements/i);
      await f.restart();
      await f.send(revision, f.original.id, key);
      await f.tick();
      await f.tick();
      assert.equal(f.starts.length, 2);
      assert.equal(f.starts[1].thread, first.thread_id);
      assert.ok(
        f.starts[1].instruction.includes(revision),
        f.starts[1].instruction,
      );
      assert.equal((await f.api("/goals")).length, 1);
      assert.equal((await f.api("/goals/" + f.goal.id + "/runs")).length, 2);
    },
  );
}

test("A plain-text request from an older worker accepts an unquoted change after restarting", async (t) => {
  const f = await waitingChat(
    t,
    "核对本期公报的每条引用。",
    "请提供原始资料，我需要和条目逐项核对。",
    false,
  );
  const [first] = await f.api("/goals/" + f.goal.id + "/runs");
  await f.restart();
  const revision = "那就用已有目录先列出可能相关的条目。";
  await f.send(revision);
  const ack = await f.latest();
  assert.match(ack.body, /新要求|revised requirements/i);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.equal(f.starts[1].thread, first.thread_id);
  assert.ok(f.starts[1].instruction.includes(revision));
});

test("An optional suggestion at the end of an older delivery leaves a thank-you as conversation", async (t) => {
  const f = await waitingChat(
    t,
    "Summarize the internal bulletin.",
    "I delivered the requested summary. Would you also like a separate calendar?",
    false,
  );
  await f.send("Thanks for the summary, that's all I needed.");
  const latest = await f.latest();
  assert.ok(["answer", "ack"].includes(latest.kind), latest.body);
  await f.tick();
  assert.equal(f.starts.length, 1, latest.body);
  assert.equal((await f.api("/goals")).length, 1);
});

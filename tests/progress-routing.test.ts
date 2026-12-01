import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { uid } from "../apps/api/src/db.ts";
import { timeline, post } from "../apps/api/src/main-conversation.ts";
import {
  couldAskForStatus,
  directStatus,
  statusTargets,
  type StatusReading,
} from "../apps/api/src/progress-request.ts";
import type { Intent } from "../apps/api/src/main-model.ts";

test("Read existing progress using the binding or grounded titles; opening a status view cannot run or answer an assignment", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-progress-"));
  const open = () => createServer({ home, worker: false, seed: false });
  let server = await open();
  t.after(() => server.app.close());
  const a = server.s.commission("河谷采访", uid());
  const accepted = post(
    server.db,
    "assistant",
    "ack",
    "已接下河谷采访",
    [a.id],
    "accepted:a",
  );
  server.s.adapters.codex.start = async (ctx) => {
    ctx.reference(uid(), uid());
    ctx.emit({ key: "start", type: "run.started", title: "开始" });
    ctx.emit({
      key: "ask",
      type: "agent.message",
      title: "请补采访正文",
      data: { followup: "请补采访正文", structuredDelivery: true },
    });
    ctx.emit({ key: "end", type: "run.completed", title: "结束" });
  };
  await server.worker.tick();
  const question = timeline(server.db).at(-1)!;
  const b = server.s.createCommission("青石排版", uid(), undefined, false);
  server.db.run("UPDATE goals SET state='paused' WHERE id=?", b.id);
  const group = post(
    server.db,
    "assistant",
    "ack",
    "已接下两项委托",
    [a.id, b.id],
    "test:group",
  );
  await server.app.close();
  server = await open();
  const initial = () => ({
    goals: server.db.all("SELECT id,state FROM goals ORDER BY id"),
    runs: server.db.all("SELECT id,status FROM agent_runs ORDER BY id"),
    dispatches: server.db.all(
      "SELECT id,status FROM user_messages ORDER BY id",
    ),
    answers: server.db.all("SELECT answer_id FROM followup_questions"),
  });
  const before = initial();
  const submit = async (
    text: string,
    link?: { replyTo?: string; focus?: string },
  ) => {
    await server.conversation.send({ key: uid(), text, ...link });
    return timeline(server.db).at(-1)!;
  };
  const ids = (m: typeof question) =>
    m.refs.map((r: { id: string }) => r.id).sort();
  const action = (reading: StatusReading): Intent => ({
    type: "status",
    text: "",
    target: "",
    at: "",
    cadence: "once",
    notify: "always",
    statusReading: reading,
  });
  server.conversation.route = async () => {
    throw Error("An explicitly bound progress request should be local");
  };
  let reply = await submit("查一下这份委托的进度。", { replyTo: question.id });
  assert.deepEqual(ids(reply), [a.id]);
  assert.match(reply.body, /请补采访正文/);
  reply = await submit("这项现在进度怎样了？", { replyTo: accepted });
  assert.deepEqual(ids(reply), [a.id]);
  assert.match(reply.body, /请补采访正文/);
  reply = await submit("查看这项任务的状态", { focus: b.id });
  assert.deepEqual(ids(reply), [b.id]);
  assert.match(reply.body, /暂停/);
  server.conversation.route = async () => [
    action({ scope: "linked", mentions: [] }),
  ];
  reply = await submit("How are my selected items coming along?", {
    replyTo: group,
  });
  assert.deepEqual(ids(reply), [a.id, b.id].sort());
  server.conversation.route = async () => [
    action({ scope: "named", mentions: ["青石排版"] }),
  ];
  reply = await submit("是想问青石排版做到哪里了", { replyTo: question.id });
  assert.deepEqual(ids(reply), [b.id]);
  assert.match(reply.body, /暂停/);
  reply = await submit("查看未命名项目的当前状态", { replyTo: question.id });
  assert.equal(reply.kind, "question");
  server.conversation.route = async () => [
    action({ scope: "all", mentions: [] }),
  ];
  reply = await submit("请概述所有委托的当前进展", { focus: b.id });
  assert.deepEqual(ids(reply), [a.id, b.id].sort());
  server.conversation.route = async () => [
    action({ scope: "linked", mentions: [] }),
  ];
  reply = await submit("What's its latest status?");
  assert.equal(reply.kind, "question");
  assert.deepEqual(before, initial());
  assert.equal(
    couldAskForStatus("这份委托有什么进展？另外暂停青石排版。"),
    false,
  );
  server.conversation.route = async () => [
    {
      type: "status",
      target: a.id,
      text: "",
      at: "",
      cadence: "once",
      notify: "always",
    },
    {
      type: "pause",
      target: a.id,
      text: "",
      at: "",
      cadence: "once",
      notify: "always",
    },
  ];
  await submit("先看这项委托的进度，然后暂停它", { focus: a.id });
  assert.equal(server.s.goal(a.id).state, "paused");
  assert.equal(server.db.all("SELECT id FROM agent_runs").length, 1);
});

test("No assignment yet gives an empty progress view", async (t) => {
  const s = await createServer({
    home: mkdtempSync(join(tmpdir(), "continuum-progress-empty-")),
    worker: false,
    seed: false,
  });
  t.after(() => s.app.close());
  await s.conversation.send({ key: uid(), text: "查一下这份委托的进度。" });
  const last = timeline(s.db).at(-1)!;
  assert.equal(last.kind, "status");
  assert.equal(last.refs.length, 0);
  assert.match(last.body, /没有委托/);
  assert.equal(s.db.all("SELECT id FROM agent_runs").length, 0);
});

test("A named status scope must uniquely match text supplied by the user", () => {
  const goals = [
    { id: "a", title: "西岸日志", state: "active" },
    { id: "b", title: "东岸日志", state: "archived" },
  ];
  const read = (scope: StatusReading["scope"], mentions: string[]) =>
    statusTargets(
      { scope, mentions },
      "看下西岸日志和东岸日志的状态",
      goals,
      ["a"],
      "",
    );
  assert.deepEqual(read("all", []), ["a", "b"]);
  assert.deepEqual(read("named", ["西岸日志", "东岸日志"]), ["a", "b"]);
  assert.equal(read("named", ["日志"]), undefined);
  assert.equal(read("named", ["北岸"]), undefined);
});

test("Short scope questions stay read-only; quoted language and explicit work keep their meaning", () => {
  assert.equal(directStatus("Progress?"), "unspecified");
  assert.equal(directStatus("What’s its current status?"), "linked");
  assert.equal(directStatus("Any updates on this assignment?"), "linked");
  assert.equal(directStatus("进展呢？"), "unspecified");
  for (const request of [
    "Write a story called ‘Progress?’",
    "“Progress?”",
    "Any updates on the weather?",
    "查一下这份委托的进度，然后暂停它。",
    "帮我写一份标题为“进度怎样了”的周报。",
  ])
    assert.equal(directStatus(request), undefined);
});

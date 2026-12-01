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
import { splitStatusControl, type Intent } from "../apps/api/src/main-model.ts";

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
  const query = "青石排版现在到哪一步了？", pause = "请暂停河谷采访。";
  server.conversation.route = async () => [
    {...action({scope: "named", mentions: ["青石排版"]}), clause: query},
    {type: "pause", target: a.id, targetMention: "河谷采访", clause: pause,
      text: "", at: "", cadence: "once", notify: "always"},
  ];
  const mixed = await submit(query + pause, {replyTo: question.id});
  assert.deepEqual(ids(mixed), [a.id, b.id].sort());
  assert.match(mixed.body, /青石排版/);
  assert.equal(server.s.goal(a.id).state, "paused");
  assert.deepEqual(before.answers, initial().answers);
  assert.deepEqual(before.runs, initial().runs);
  server.db.run("UPDATE goals SET state='active' WHERE id=?", a.id);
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
  assert.equal(directStatus("只看我引用的这项，现在还有什么在等我？"), "linked");
  assert.equal(directStatus("Only checking the one I selected: what else does it need from me?"), "linked");
  assert.equal(directStatus("只看这项，现在还有什么在等我？然后再开一轮。"), undefined);
  for (const request of [
    "Write a story called ‘Progress?’",
    "“Progress?”",
    "Any updates on the weather?",
    "查一下这份委托的进度，然后暂停它。",
    "帮我写一份标题为“进度怎样了”的周报。",
  ])
    assert.equal(directStatus(request), undefined);
});

test("A read-only qualification does not hide the name in a progress question", () => {
  for (const text of [
    "我只想知道「轮班复核」停在哪一步，别重新执行。",
    "不要重新开始，只报一下「轮班复核」现在到哪一步了。",
    "「轮班复核」现在是什么状态？先看看就好。",
    "「轮班复核」在等我提供东西，还是上一次已经中断？只问进展。",
    "我想了解「轮班复核」现在有没有结果，不用执行其他操作。",
    "先不要动，我想知道「轮班复核」目前在等什么。",
    "Where did “Shift Review” stop? Please don’t restart it.",
    "Just checking the status of Shift Review; no need to rerun it.",
  ]) assert.equal(couldAskForStatus(text), true, text);
  for (const text of [
    "Could you remind me what you are waiting for me to send?",
    "我还得补交什么，原来的委托才能继续？",
    "麻烦把你刚才留给我的问题再说一遍。",
  ]) {
    assert.equal(couldAskForStatus(text, true), true, text);
    assert.equal(couldAskForStatus(text, false), false, text);
  }
  for (const text of [
    "先看看进度，再暂停「轮班复核」。",
    "「轮班复核」现在是什么状态？也请重跑一次。",
    "What's the status of Shift Review? Then create a follow-up.",
    "不要重跑日志，但把「轮班复核」暂停。再告诉我进展。",
  ]) assert.equal(couldAskForStatus(text), false, text);
});

test("A preamble or a hold can accompany a read without becoming a second action", () => {
  for (const text of [
    "我在回复另一个消息。我想问「秋季指标」上一次是否已经结束，不要操作任何委托。",
    "这边审批我晚点处理；「秋季指标」这项委托到哪儿了？",
    "继续之前，请告诉我「秋季指标」中断在哪里。只查进度。",
    "Before we continue, where did “Autumn Report” leave off? Just give me its status.",
    "我目前还缺哪份资料？先只告诉我进度，不要继续执行。",
    "Which detail is still missing from me? Please leave the assignment on hold.",
    "上周我填过几张表了。这项委托现在需要我补什么？",
  ]) assert.equal(couldAskForStatus(text), true, text);
  for (const text of [
    "告诉我还有哪些资料没交。然后请继续原任务。",
    "先只查进度。另外请新建一项委托整理说明书。",
    "What's missing from my submission? Then resume the original assignment.",
    "Tell me the status and pause the original assignment.",
    "请报告进度并把「轮班复核」暂停。",
  ]) assert.equal(couldAskForStatus(text), false, text);
});

test("A counted group matches the selection or a unique set of current assignments", () => {
  const a = {id: "a", title: "First", state: "active"};
  const b = {id: "b", title: "Second", state: "paused"};
  const old = {id: "z", title: "Past", state: "archived"};
  const reading: StatusReading = {scope: "group", count: 2, mentions: []};
  assert.deepEqual(statusTargets(reading, "How are both tasks doing?", [a,b,old], ["a"], ""), ["a","b"]);
  assert.deepEqual(statusTargets(reading, "这两项各自怎样了？", [a,b,old], ["a","z"], ""), ["a","z"]);
  assert.equal(statusTargets(reading, "这两项各自怎样了？", [a,b,{...old,state:"active"}], ["a"], ""), undefined);
  assert.equal(statusTargets(reading, "这两项各自怎样了？", [a,b], ["a","missing"], ""), undefined);
});

test("A separate, expressly named operation keeps the progress question's own scope", () => {
  const goals = [{id: "other", title: "轮班复核", state: "active"}];
  const question = "这项委托现在到哪一步了？";
  const command = "请暂停「轮班复核」。";
  assert.deepEqual(splitStatusControl([question, "同时，", command], goals),
    {question, control: command, first: false});
  assert.deepEqual(splitStatusControl([command, "另外，", question], goals),
    {question, control: command, first: true});
  for (const control of ["再把「轮班复核」暂停。", "然后请暂停「轮班复核」。", "then pause “轮班复核”.", "then put “轮班复核” on pause."])
    assert.deepEqual(splitStatusControl([question, control], goals), {question, control, first:false});
  const english = "Tell me where the manuscript stands.";
  assert.deepEqual(splitStatusControl([english, " Next,", command], goals), {question:english, control:command, first:false});
  const named = 'Report the progress of “If River, Annex”.';
  const catalog = [...goals, {id:"a", title:"If River, Annex", state:"active"}];
  assert.deepEqual(splitStatusControl([named, " Next,", command], catalog), {question:named, control:command, first:false});
  assert.equal(splitStatusControl(["If approved, ", named, command], catalog), undefined);
  for (const parts of [
    [question, "别暂停「轮班复核」。"],
    [question, "“轮班复核暂停”。"],
    ["如果有新的进展，", command],
    [question, "比如，", command],
    [question, "For example, ", command],
    [question, "如果作者先同意，", command],
    [question, "If I get approval, ", command],
    [question, "do not put “轮班复核” on pause."],
    ["请生成进度周报。", "其中写上“暂停轮班复核”。"],
  ]) assert.equal(splitStatusControl(parts, goals), undefined);
});

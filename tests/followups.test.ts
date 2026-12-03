import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "../apps/api/src/server.ts";
import { post, timeline } from "../apps/api/src/main-conversation.ts";
import { routingAnswers } from "../apps/api/src/followups.ts";
import { uid } from "../apps/api/src/db.ts";
import type { Context } from "../packages/agent-core/src/index.ts";
import type { Intent } from "../apps/api/src/main-model.ts";
import { reports } from "../packages/briefing/src/index.ts";

const question = "请提供截图，或提供工号和大致发生时间。";
const intent = (type: Intent["type"], target: string, text = ""): Intent[] => [
  { type, target, text, notify: "always", cadence: "once", at: "" },
];

test("Routing sees bounded excerpts and can locate a middle answer without modifying any worker material", () => {
  assert.deepEqual(routingAnswers([], "status"), { total: 0, excerpts: [] });
  const short = { question: "日期？", answer: "三月", revised: true };
  assert.deepEqual(routingAnswers([short], "何时交付"), {
    total: 1, excerpts: [{ number: 1, ...short }],
  });
  for (const size of [8, 24, 512]) {
    const middle = Math.floor(size / 2);
    const batch = "🌿".repeat(200);
    const material = Array.from({ length: size }, (_, i) => ({
      question: "发来资料。".repeat(50),
      answer: batch + (i === middle ? "MARKER_003" : String(i)) + batch,
      revised: i === middle,
    }));
    const history = routingAnswers(material, "请更正之前 marker_003 的记录。");
    assert.equal(history.total, size);
    assert.equal(history.excerpts.length, 4);
    assert.equal(history.excerpts[0].number, 1);
    assert.equal(history.excerpts.at(-1)?.number, size);
    const matched = history.excerpts.find(row => row.number === middle + 1);
    assert.equal(matched?.revised, true);
    assert.match(matched!.answer, /MARKER_003/);
    assert.ok(JSON.stringify(history).length < 1900);
    assert.equal(material[middle].answer, batch + "MARKER_003" + batch);
  }
});

test("Changing the evidence for a delivery must be grounded in the user's own instruction", async () => {
  const { authoredPhrase } = await import("../apps/api/src/main-model.ts");
  const request = "The sample says “Use labels only”. For this selection, use “track names” instead. Include the two names.";
  assert.equal(authoredPhrase(request, "Use labels only"), false);
  assert.equal(authoredPhrase(request, "track names"), false);
  assert.equal(authoredPhrase(request, "use “track names” instead"), true);
  assert.equal(authoredPhrase(request, "Include the two names"), true);
  assert.equal(authoredPhrase(request, "start the other job"), false);
  assert.equal(authoredPhrase("原话是「按片名」。这次也请按片名。", "按片名"), true);
  assert.equal(authoredPhrase("> 改用全文\n只按标题。", "改用全文"), false);
});

test("An explicit note for the existing result stays with its worker", async () => {
  const { addsToOriginalDelivery } = await import("../apps/api/src/main-model.ts");
  assert.equal(addsToOriginalDelivery("I no longer need the summaries, and I want X in the original shortlist."), true);
  assert.equal(addsToOriginalDelivery("在原清单末尾写编号 X。"), true);
  assert.equal(addsToOriginalDelivery("Order a new catalogue and put X in the original shortlist."), false);
  assert.equal(addsToOriginalDelivery("Please write X in the other report."), false);
});

async function fixture(marked: boolean, finish = true) {
  const home = mkdtempSync(join(tmpdir(), "continuum-followup-"));
  const api = await createServer({ home, seed: false, worker: false });
  const goal = api.s.commission("排查合成样例", uid());
  const body = "上次观察。".repeat(120) + question;
  api.s.adapters.codex.start = async (ctx) => {
    ctx.reference("test-thread", "one");
    ctx.emit({ key: "start", type: "run.started", title: "开始" });
    ctx.emit({
      key: "ask",
      type: "agent.message",
      title: body,
      data: marked
        ? { followup: question, ...(finish ? {} : { delivery: "async" }) }
        : {},
    });
    if (finish) ctx.emit({ key: "end", type: "run.completed", title: "结束" });
  };
  await api.worker.tick();
  return { api, home, goal, original: timeline(api.db).at(-1)! };
}

test("Explicit follow-ups can discuss a completed delivery after intervening chat and restart", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-result-reply-"));
  const open = () => createServer({ home, seed: false, worker: false });
  let api = await open();
  t.after(() => api.app.close());
  const goal = api.s.commission("Compare the gallery lamps", uid());
  const finding = "The teal shade prevents reflections in the glass.";
  const report = "Gallery lighting measurements. ".repeat(30) + finding;
  api.s.adapters.codex.start = async (ctx) => {
    ctx.reference("gallery-thread", "one");
    ctx.emit({ key: "start", type: "run.started", title: "Started" });
    ctx.emit({ key: "report", type: "agent.message", title: report, data: { structuredDelivery: true } });
    ctx.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  await api.worker.tick();
  const result = timeline(api.db).at(-1)!;
  assert.equal(result.kind, "result");
  const question = "Which shade should we use with glass?";
  api.conversation.route = async (input) => {
    assert.deepEqual(input.replyTargets, [goal.id]);
    assert.equal(input.replyText, report);
    return intent("talk", "", "Choose teal.");
  };
  await api.conversation.send({ key: uid(), text: question, replyTo: result.id });
  const reply = timeline(api.db).at(-1)!;
  const expectedRecords = { refs: [{ id: goal.id, title: goal.title }], run: result.origin.slice(4) };
  assert.deepEqual(reply.quotedRecords, expectedRecords);
  assert.deepEqual(reply.refs, []);
  const unrelated = "Unrelated exhibit reservation";
  for (let n = 0; n < 81; n++) post(api.db, "user", "message", unrelated, [], "in:" + uid());
  await api.app.close();
  api = await open();
  api.conversation.route = async (input) => {
    assert.equal(input.replyText, reply.body);
    assert.deepEqual(input.replyTargets, []);
    assert.ok(Array.isArray(input.recent));
    assert.deepEqual(
      input.recent.map((turn) => turn.text),
      [report, question],
    );
    return intent("talk", "", finding);
  };
  await api.conversation.send({ key: uid(), text: "What was the reason?", replyTo: reply.id });
  assert.equal(timeline(api.db).at(-1)!.body, finding);
  const next = timeline(api.db).at(-1)!;
  assert.deepEqual(timeline(api.db, undefined, [next.id])[0].quotedRecords, expectedRecords);
  assert.equal(api.db.all("SELECT id FROM agent_runs").length, 1);
  assert.equal(api.db.all("SELECT id FROM user_messages WHERE status='queued'").length, 0);
});

test("Related records follow only the quoted source and refresh when that source changes", async t => {
  const { db, s, app } = await createServer({ home: mkdtempSync(join(tmpdir(), "continuum-records-")), seed: false, worker: false });
  t.after(() => app.close());
  const first = s.commission("Gallery inventory", uid());
  const second = s.commission("Archive inventory", uid());
  const source = post(db, "assistant", "result", "Gallery result", [first.id], "run:" + uid());
  const ask = (parent: string | null) => post(db, "user", "message", "Details?", [], "in:" + uid(), parent);
  const explain = (question: string) => post(db, "assistant", "ack", "Details", [], "ack:" + question, question);
  const explanation = explain(ask(source));
  const further = explain(ask(explanation));
  const other = explain(ask(null));
  const another = post(db, "assistant", "ack", "Archive result", [second.id], "ack:" + uid(), ask(source));
  const alternate = explain(ask(another));
  const rows = timeline(db);
  assert.equal(rows.find(m => m.id === other)!.quotedRecords, null);
  const direct = rows.find(m => m.id === another)!;
  assert.deepEqual(direct.refs, [{ id: second.id, title: second.title }]);
  assert.equal(direct.quotedRecords, null);
  assert.deepEqual(rows.find(m => m.id === alternate)!.quotedRecords, { refs: direct.refs, run: null });

  const snapshot = await app.inject("/api/v1/conversation");
  db.run("UPDATE goals SET title=? WHERE id=?", "Renamed gallery", first.id);
  const changes = await app.inject("/api/v1/conversation/changes?since=" + snapshot.headers["x-conversation-version"]);
  const changed = changes.json().data.rows;
  assert.deepEqual(changed.map((m: {id: string}) => m.id), [source, explanation, further]);
  assert.deepEqual(changed[2].quotedRecords.refs, [{ id: first.id, title: "Renamed gallery" }]);
});

test("A photo sent from a progress reply answers the open worker question while respecting a held plan", async t => {
  for (const held of [false, true]) {
    const { api, goal, original } = await fixture(true);
    t.after(() => api.app.close());
    if (held) {
      api.conversation.route = async () => [{...intent("clarify_followup", goal.id, "Use the photo after approval.")[0], discussionPlan:"proposed"}];
      await api.conversation.send({key:uid(), text:"Describe the plan and wait for approval.", replyTo:original.id});
    }
    const status = post(api.db, "assistant", "status", "Current progress", [goal.id], "fixture:" + uid());
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]);
    const image = await api.app.inject({method:"POST", url:"/api/v1/conversation/images",
      headers:{"x-continuum-token":api.token, "content-type":"image/png"}, payload:png});
    const send = {key:uid(), text:"", images:[image.json().data.id], replyTo:status};
    if (held) {
      await assert.rejects(api.conversation.send(send), error => error instanceof Error && /确认|approval/i.test(error.message));
      assert.equal(api.db.must("SELECT count(*) n FROM user_messages WHERE status='queued'").n, 0);
      api.conversation.route = async () => [{...intent("revise", goal.id)[0], discussionPlan:"accepted"}];
      send.text = "I approve the proposed plan. Use the attached photo now.";
    }
    await api.conversation.send(send);
    assert.equal(api.db.must("SELECT answer_id FROM followup_questions WHERE answer_id IS NOT NULL").answer_id, send.key);
    const workers: Context[] = [];
    api.s.adapters.codex.start = async ctx => {
      workers.push(ctx);
      ctx.emit({type:"run.completed", key:"done", title:"Done"});
    };
    await api.worker.tick();
    assert.equal(workers.length, 1);
    assert.equal(workers[0].thread, "test-thread");
    assert.deepEqual(workers[0].imageUrls, ["data:image/png;base64," + png.toString("base64")]);
  }
});

test("Only an authored reservation of consent holds the whole discussion", async () => {
  const { discussionHold } = await import("../apps/api/src/main-model.ts");
  assert.equal(discussionHold("先讨论用短标题的得失，我同意之后再实际选。你会怎样筛选？"), "discuss");
  assert.equal(discussionHold("Walk me through the method. Start once I approve."), "discuss");
  assert.equal(discussionHold("If only the labels were available, how would you choose?"), "discuss");
  assert.equal(discussionHold("If we had only labels, what criteria would you apply?"), "discuss");
  assert.equal(discussionHold("假如改用标题，你准备怎么挑？"), "discuss");
  assert.equal(discussionHold("开始前先问我是否同意，再继续「样例」。现在还没同意。"), "wait");
  assert.equal(discussionHold("Thanks. Still not approved."), "wait");
  for (const text of [
    "请在页脚保留例句「先解释方法，我确认之后你再做」。",
    "Translate this example: “Walk me through the plan. Wait for my approval.”",
    "Explain the method, and write the draft now. Wait for my approval before publishing.",
    "先解释筛选方法，同时完成初稿给我内审，发布要等我同意。",
    "先讨论方法，我批准之后再实际选择。另外新建一个任务，整理文字档案。",
    "不必等我确认。先解释方法，然后马上开始。",
  ]) assert.equal(discussionHold(text), undefined, text);
});

test("A repeated hold keeps both the original plan and its latest acknowledgement usable across restart", async (t) => {
  for (const replyTo of ["proposal", "acknowledgement", "worker"]) {
    const { api, home, goal, original } = await fixture(true);
    const proposal = "First compare the two timestamps in the same timezone.";
    const request = "Explain the method here. Wait for my approval before starting.";
    api.conversation.route = async () => [{ ...intent("clarify_followup", goal.id, proposal)[0], discussionPlan: "proposed" }];
    await api.conversation.send({ key: uid(), text: request, replyTo: original.id });
    const offered = timeline(api.db).at(-1)!;
    api.conversation.route = async () => [{ ...intent("clarify_followup", goal.id, "Waiting for your approval.")[0], discussionPlan: "held" }];
    await api.conversation.send({ key: uid(), text: "Understood. Still not approved.", replyTo: offered.id });
    await api.worker.tick();
    assert.equal(api.db.must("SELECT count(*) n FROM agent_runs").n, 1);
    assert.equal(api.db.must("SELECT count(*) n FROM followup_clarifications WHERE resolved_by IS NULL").n, 1);
    await api.app.close();
    const next = await createServer({ home, seed: false, worker: false });
    t.after(() => next.app.close());
    next.conversation.route = async (input) => {
      assert.deepEqual(input.followup?.clarification, { request, question: proposal, plan: true });
      return [{ ...intent("revise", goal.id)[0], discussionPlan: "accepted" }];
    };
    const approval = { key: uid(), text: "Go ahead with the plan.",
      ...(replyTo === "worker" ? {replyTo:original.id} : replyTo === "proposal" ? {replyTo:offered.id} : {}) };
    await next.conversation.send(approval);
    await next.conversation.send(approval);
    await assert.rejects(next.conversation.send({key:uid(), text:"Go ahead with the plan.", replyTo:offered.id}),
      e => e instanceof Error && "statusCode" in e && e.statusCode === 409);
    next.conversation.route = async () => [{ ...intent("clarify_followup", goal.id, "Still waiting.")[0], discussionPlan:"held" }];
    await assert.rejects(next.conversation.send({key:uid(), text:"Still waiting.", replyTo:offered.id}),
      e => e instanceof Error && "statusCode" in e && e.statusCode === 409);
    const starts: Context[] = [];
    next.s.adapters.codex.start = async ctx => {
      starts.push(ctx);
      ctx.emit({key:"done", type:"run.completed", title:"done"});
    };
    await next.worker.tick();
    assert.deepEqual(starts.map(ctx => ctx.thread), ["test-thread"]);
    assert.ok(starts[0].instruction.includes(proposal));
  }
});

test("A proposed approach stays linked across restart and reaches the worker only after confirmation", async (t) => {
  const { api, home, goal, original } = await fixture(true);
  let current = api;
  t.after(() => current.app.close());
  const request = "先说说能如何交叉核对，我确认之后再做。";
  const proposal = "可以先对照报工时间，再检查截图的时间戳。等你确认后继续。";
  current.conversation.route = async () => [
    { ...intent("clarify_followup", goal.id, proposal)[0], discussionPlan: "proposed" },
  ];
  await current.conversation.send({ key: uid(), text: request, replyTo: original.id });
  const held = timeline(current.db).at(-1)!;
  assert.equal(held.body, proposal);
  assert.equal(held.refs[0].id, goal.id);
  await current.worker.tick();
  assert.equal(current.db.must("SELECT count(*) n FROM agent_runs").n, 1);
  await current.app.close();
  current = await createServer({ home, seed: false, worker: false });
  current.conversation.route = async (input) => {
    assert.deepEqual(input.followup?.clarification, { request, question: proposal, plan: true });
    return [{ ...intent("revise", goal.id)[0], discussionPlan: "accepted" }];
  };
  const confirmation = { key: uid(), text: "按刚才的方案开始。", replyTo: held.id };
  await current.conversation.send(confirmation);
  await current.conversation.send(confirmation);
  const starts: Context[] = [];
  current.s.adapters.codex.start = async (ctx) => {
    starts.push(ctx);
    ctx.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  await current.worker.tick();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].thread, "test-thread");
  assert.ok(starts[0].instruction.includes(proposal));
  assert.ok(starts[0].instruction.includes(confirmation.text));
});

test("分步补资料、问进度、重启和重复提交；只带原话续跑原线程一次", async (t) => {
  const { api, home, goal, original } = await fixture(true);
  let current = api;
  t.after(() => current.app.close());
  assert.equal(original.kind, "question");
  assert.equal(reports(api.db, 0, Number.MAX_SAFE_INTEGER).length, 0);
  const queued = () =>
    current.db.all("SELECT * FROM user_messages WHERE status='queued'");
  const send = async (text: string, replyTo?: string, key = uid()) => {
    const res = await current.app.inject({
      method: "POST",
      url: "/api/v1/conversation/messages",
      headers: { "x-continuum-token": current.token },
      payload: { key, text, replyTo },
    });
    assert.equal(res.statusCode, 200, res.body);
    return timeline(current.db).at(-1)!;
  };

  api.conversation.route = async (input) => {
    assert.equal((input.followup as { question: string }).question, question);
    return intent("supply_partial", goal.id, "大概是什么时间？");
  };
  const partial = await send("工号 TEST-17", original.id);
  assert.equal(partial.kind, "question");
  assert.deepEqual(
    partial.refs.map((r: { id: string }) => r.id),
    [goal.id],
  );
  assert.match(
    (await send("进度怎样了", partial.id)).body,
    /TEST-17.*大概是什么时间/,
  );
  assert.equal(queued().length, 0);
  await api.app.close();
  current = await createServer({ home, seed: false, worker: false });
  current.conversation.route = async (input) => {
    const f = input.followup as {
      answers: { answer: string }[];
      question: string;
    };
    assert.equal(f.answers[0].answer, "工号 TEST-17");
    assert.equal(f.question, partial.body);
    return intent("supply", goal.id);
  };
  const key = uid();
  const ack = await send("昨天上午十点", undefined, key);
  assert.match(ack.body, /排队/);
  await send("昨天上午十点", undefined, key);
  assert.equal(queued().length, 1);
  assert.match((await send("进度怎样了", ack.id)).body, /排队/);
  const starts: Context[] = [];
  current.s.adapters.codex.start = async (ctx) => {
    starts.push(ctx);
    ctx.emit({ key: "start", type: "run.started", title: "开始" });
    ctx.emit({ key: "answer", type: "agent.message", title: "找到了结果。" });
    ctx.emit({ key: "end", type: "run.completed", title: "结束" });
  };
  await current.worker.tick();
  await current.worker.tick();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].thread, "test-thread");
  assert.match(starts[0].instruction, /工号 TEST-17/);
  assert.match(starts[0].instruction, /昨天上午十点/);
  const result = timeline(current.db).at(-1)!;
  current.conversation.route = async () => intent("talk", "", "不客气。");
  await send("谢谢", result.id);
  assert.equal(queued().length, 0);

  current.conversation.route = async () => intent("supply", goal.id);
  assert.match((await send("昨天上午十点", partial.id)).body, /不能继续/);
  assert.equal(queued().length, 0);
});

test("旧结果中超过 400 字的提问仍可回复；错绑或判读期间暂停不会派工", async (t) => {
  const { api, goal, original } = await fixture(false);
  t.after(() => api.app.close());
  assert.equal(original.kind, "result");
  const input = { text: "工号 TEST-12，周五上午。", replyTo: original.id };
  api.conversation.route = async (context) => {
    assert.equal(context.followup?.unmarkedResult, true);
    assert.match(String(context.replyText), /工号和大致发生时间/);
    return intent("supply", uid());
  };
  await assert.rejects(api.conversation.send({ ...input, key: uid() }), /关联/);
  api.conversation.route = async () => {
    api.db.run("UPDATE goals SET state='paused' WHERE id=?", goal.id);
    return intent("supply", goal.id);
  };
  await api.conversation.send({ ...input, key: uid() });
  assert.equal(
    api.db.all("SELECT id FROM user_messages WHERE status='queued'").length,
    0,
  );
  api.db.run("UPDATE goals SET state='active' WHERE id=?", goal.id);
  api.conversation.route = async () => intent("supply", goal.id);
  await api.conversation.send({ ...input, key: uid() });
  assert.equal(
    api.db.must("SELECT goal_id FROM user_messages WHERE status='queued'")
      .goal_id,
    goal.id,
  );
});

test("An adjacent worker question does not appear as a quote or selected goal on an independent request", async (t) => {
  const { api, goal } = await fixture(true);
  t.after(() => api.app.close());
  const text = "List this week's events on https://bulletin.example.test/";
  api.conversation.route = async (input) => {
    assert.equal(input.replyText, null);
    assert.notEqual(input.recentFocus, goal.id);
    assert.deepEqual(input.replyTargets, []);
    assert.equal((input.followup as { goal: string }).goal, goal.id);
    return intent("work", "", text);
  };
  await api.conversation.send({ key: uid(), text });
  const starts: Context[] = [];
  api.s.adapters.codex.start = async (ctx) => {
    starts.push(ctx);
  };
  await api.worker.tick();
  assert.equal(starts.length, 1);
  assert.ok(!starts[0].thread);
  assert.match(starts[0].instruction, /bulletin\.example\.test/);
  assert.doesNotMatch(starts[0].instruction, /工号|排查合成样例/);
});

test("An unquoted reply can revise a plain-text question recorded by an older worker", async (t) => {
  const { api, goal, original } = await fixture(false);
  t.after(() => api.app.close());
  assert.equal(original.kind, "result");
  api.conversation.route = async (input) => {
    assert.equal(input.replyText, null);
    assert.equal(input.followup?.addressedBy, "previous_message");
    assert.ok(input.followup.question.includes(question));
    return intent("revise", goal.id);
  };
  await api.conversation.send({
    key: uid(),
    text: "先跳过时间，按已有线索做一版。",
  });
  assert.match(timeline(api.db).at(-1)!.body, /新要求/);
  assert.equal(
    api.db.must("SELECT goal_id FROM user_messages WHERE status='queued'")
      .goal_id,
    goal.id,
  );
});

test("Resolving an ambiguous source after restart sends its original text once to the waiting thread", async (t) => {
  const { api, home, goal } = await fixture(true);
  let current = api;
  t.after(() => current.app.close());
  const send = async (
    text: string,
    replyTo?: string,
    key = uid(),
    images?: string[],
  ) => {
    const res = await current.app.inject({
      method: "POST",
      url: "/api/v1/conversation/messages",
      headers: { "x-continuum-token": current.token },
      payload: { key, text, replyTo, images },
    });
    assert.equal(res.statusCode, 200, res.body);
    return timeline(current.db).at(-1)!;
  };
  const source = "Another record: https://records.example.test/BLUE-19";
  const relation =
    "Is that a source for the current investigation, or a separate investigation?";
  current.conversation.route = async () =>
    intent("clarify_followup", goal.id, relation);
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const upload = await api.app.inject({
    method: "POST",
    url: "/api/v1/conversation/images",
    headers: { "x-continuum-token": api.token, "content-type": "image/png" },
    payload: bytes,
  });
  assert.equal(upload.statusCode, 200, upload.body);
  const clarify = await send(source, undefined, uid(), [upload.json().data.id]);
  assert.equal(clarify.body, relation);
  assert.equal(clarify.kind, "question");
  assert.ok((await send("进度怎样了", clarify.id)).body.includes(question));
  await current.app.close();
  current = await createServer({ home, seed: false, worker: false });
  current.conversation.route = async (input) => {
    assert.equal(input.replyText, relation);
    assert.deepEqual(input.followup?.clarification, {
      request: source,
      question: relation,
    });
    return intent("supply", goal.id);
  };
  const answer = "Use that record for the existing investigation.",
    key = uid();
  await send(answer, clarify.id, key);
  await send(answer, clarify.id, key);
  const starts: Context[] = [];
  current.s.adapters.codex.start = async (ctx) => {
    starts.push(ctx);
    ctx.emit({ key: "end", type: "run.completed", title: "Done" });
  };
  await current.worker.tick();
  await current.worker.tick();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].thread, "test-thread");
  assert.ok(starts[0].instruction.includes(source));
  assert.ok(starts[0].instruction.includes(answer));
  assert.deepEqual(starts[0].imageUrls, [
    "data:image/png;base64," + bytes.toString("base64"),
  ]);
});

test("Changing a live request survives restart, applies to later answers on that thread, and leaves a fresh run independent", async (t) => {
  const { api, home, goal, original } = await fixture(true, false);
  let current = api;
  t.after(() => current.app.close());
  const send = async (
    text: string,
    replyTo: string,
    key = uid(),
    images?: string[],
  ) => {
    const res = await current.app.inject({
      method: "POST",
      url: "/api/v1/conversation/messages",
      headers: { "x-continuum-token": current.token },
      payload: { key, text, replyTo, images },
    });
    assert.equal(res.statusCode, 200, res.body);
    return timeline(current.db).at(-1)!;
  };
  const initial = api.db.must(
    "SELECT id FROM agent_runs WHERE goal_id=?",
    goal.id,
  );
  api.conversation.route = async () =>
    intent("supply_partial", goal.id, "哪个时段？");
  const partial = await send("记录代号 BLUE-17", original.id);
  const revision = "先根据记录代号和截图列出可能的原因，时段不用核实了。";
  api.conversation.route = async (input) => {
    assert.equal(input.attachedImages, 1);
    return intent("revise", goal.id);
  };
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]);
  const image = await api.app.inject({
    method: "POST",
    url: "/api/v1/conversation/images",
    headers: { "x-continuum-token": api.token, "content-type": "image/png" },
    payload: bytes,
  });
  const key = uid(),
    images = [image.json().data.id];
  const ack = await send(revision, partial.id, key, images);
  assert.match(ack.body, /当前这一轮结束后.*新要求/);
  await api.worker.tick();
  assert.equal(
    api.db.all("SELECT id FROM agent_runs WHERE goal_id=?", goal.id).length,
    1,
  );
  api.s.event(initial.id, {
    key: "finish",
    type: "run.completed",
    title: "完成",
  });
  await api.app.close();
  current = await createServer({ home, seed: false, worker: false });
  await send(revision, partial.id, key, images);
  const starts: Context[] = [];
  current.s.adapters.codex.start = async (ctx) => {
    starts.push(ctx);
    ctx.reference(ctx.thread || uid(), uid());
    ctx.emit({ key: "start", type: "run.started", title: "Started" });
    const next = "交付用什么语言？";
    ctx.emit({
      key: "msg",
      type: "agent.message",
      title: starts.length === 1 ? next : "Done",
      data: starts.length === 1 ? { followup: next } : {},
    });
    ctx.emit({ key: "end", type: "run.completed", title: "Done" });
  };
  await current.worker.tick();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].thread, "test-thread");
  assert.deepEqual(starts[0].imageUrls, [
    "data:image/png;base64," + bytes.toString("base64"),
  ]);
  assert.ok(starts[0].instruction.includes("BLUE-17"));
  assert.ok(
    starts[0].instruction.includes("与旧描述或追问冲突的要求以这条为准"),
  );
  assert.ok(starts[0].instruction.endsWith(revision));
  const next = timeline(current.db).at(-1)!;
  current.conversation.route = async (input) => {
    assert.equal(input.followup?.currentRevision, revision);
    return intent("supply", goal.id);
  };
  await send("中文", next.id);
  await current.worker.tick();
  assert.equal(starts.length, 2);
  assert.equal(starts[1].thread, starts[0].thread);
  assert.ok(starts[1].instruction.includes("中文"));
  assert.ok(starts[1].instruction.endsWith(revision));
  current.conversation.route = async () => intent("revise", goal.id);
  await send("只检查第一份记录。", partial.id);
  await current.worker.tick();
  assert.equal(starts.length, 2);
  await current.s.start(goal.id, uid(), "独立的新一轮");
  assert.equal(starts.length, 3);
  assert.ok(!starts[2].thread);
  assert.ok(!starts[2].instruction.includes(revision));
  const after = current.s.goal(goal.id);
  assert.equal(after.constraints_json, goal.constraints_json);
  assert.equal(after.workspace_id, goal.workspace_id);
});

test("A completed structured delivery with an optional question stays on the ordinary chat path", async (t) => {
  const { api, goal } = await fixture(true);
  t.after(() => api.app.close());
  api.s.adapters.codex.start = async (ctx) => {
    ctx.emit({ key: "start", type: "run.started", title: "Started" });
    ctx.emit({
      key: "message",
      type: "agent.message",
      title: "Here is the finished report. Would you like a checklist?",
      data: { structuredDelivery: true },
    });
    ctx.emit({ key: "end", type: "run.completed", title: "Done" });
  };
  await api.s.start(goal.id, uid(), "Complete the report");
  const delivered = timeline(api.db).at(-1)!;
  assert.equal(delivered.kind, "result");
  api.conversation.route = async (input) => {
    assert.equal(input.followup, undefined);
    return intent("talk", "", "You're welcome.");
  };
  await api.conversation.send({ key: uid(), text: "Thanks!" });
  await api.conversation.send({
    key: uid(),
    text: "Thanks again.",
    replyTo: delivered.id,
  });
  assert.equal(
    api.db.all("SELECT * FROM user_messages WHERE status='queued'").length,
    0,
  );
});

test("A mixed answer persists only the worker's clause and requires a unique name for the other target", async (t) => {
  const { api, goal, original, home } = await fixture(true);
  let current = api;
  t.after(() => current.app.close());
  const east = api.s.createCommission("东区日志", uid(), undefined, false);
  const west = api.s.createCommission("西区日志", uid(), undefined, false);
  const answer = "先按工号估算",
    pause = "东区日志先暂停";
  const send = (text: string, key = uid()) =>
    api.conversation.send({ key, text, replyTo: original.id });
  const route = (mention: string) => {
    api.conversation.route = async () => [
      { ...intent("revise", goal.id)[0], clause: answer },
      { ...intent("pause", east.id)[0], targetMention: mention, clause: pause },
    ];
  };
  route("日志");
  const key = uid(),
    text = answer + "，" + pause;
  await send(text, key);
  await send(text, key);
  assert.equal(api.s.goal(east.id).state, "active");
  assert.equal(api.s.goal(west.id).state, "active");
  assert.equal(api.s.goal(goal.id).state, "active");
  const question = timeline(api.db).at(-1)!;
  assert.equal(question.kind, "question");
  assert.ok(question.body.includes(pause));
  assert.deepEqual(question.refs, []);
  const message = api.db.must(
    "SELECT content FROM user_messages WHERE goal_id=? AND status='queued'",
    goal.id,
  );
  assert.equal(message.content, answer);
  assert.equal(
    api.db.must(
      "SELECT answer_text FROM followup_questions WHERE answer_id=?",
      key,
    ).answer_text,
    answer,
  );
  assert.equal(
    api.db.must("SELECT body FROM main_messages WHERE id=?", key).body,
    text,
  );

  await api.app.close();
  current = await createServer({ home, seed: false, worker: false });
  // The interpreter may still choose the wrong ID. The new answer grounds
  // the target, even when both titles match the earlier description.
  current.conversation.route = async (input) => {
    assert.equal(input.targetQuestion, question.body);
    assert.deepEqual(input.recent, []);
    return [{ ...intent("pause", east.id)[0], targetMention: "西区日志" }];
  };
  await current.conversation.send({
    key: uid(),
    text: "西区日志",
    replyTo: question.id,
  });
  const retry = timeline(current.db).at(-1)!;
  assert.equal(retry.kind, "question");
  assert.equal(retry.body, question.body);
  assert.equal(current.s.goal(east.id).state, "active");
  current.conversation.route = async (input) => {
    assert.equal(input.targetQuestion, question.body);
    return [{ ...intent("pause", west.id)[0], targetMention: "西区日志" }];
  };
  await current.conversation.send({ key: uid(), text: "西区日志" });
  assert.equal(current.s.goal(west.id).state, "paused");
  assert.equal(current.s.goal(east.id).state, "active");

  current.conversation.route = async () => {
    throw Error("A second name cannot replay the old command");
  };
  await current.conversation.send({
    key: uid(),
    text: "东区日志",
    replyTo: question.id,
  });
  await current.conversation.send({
    key: uid(),
    text: "东区日志",
    replyTo: retry.id,
  });
  assert.match(
    timeline(current.db).at(-1)!.body,
    /已经有答复|already answered/i,
  );
  assert.equal(current.s.goal(east.id).state, "active");
  current.conversation.route = async (input) => {
    assert.equal(input.targetQuestion, undefined);
    assert.deepEqual(input.recent, []);
    assert.equal(input.replyText, null);
    return intent("pause", east.id);
  };
  await current.conversation.send({
    key: uid(),
    text: "现在也暂停东区日志。",
    replyTo: question.id,
  });
  assert.equal(current.s.goal(east.id).state, "paused");
});

test("A named sibling clause resolves against the catalog without inheriting the quoted worker", async (t) => {
  const {api, goal, original} = await fixture(true);
  t.after(() => api.app.close());
  const sibling=api.s.createCommission("调查翠鸟日志",uid(),undefined,false);
  const evidence="文章只看标题就行", control="调查翠鸟日志先暂停";
  api.conversation.route=async()=>[
    {...intent("revise",goal.id)[0], clause:evidence},
    {...intent("pause",uid())[0], targetMention:sibling.title, clause:control},
  ];
  await api.conversation.send({key:uid(),text:evidence+"，"+control+"。",replyTo:original.id});
  assert.equal(api.s.goal(sibling.id).state,"paused");
  assert.equal(api.s.goal(goal.id).state,"active");
  const queued=api.db.all("SELECT goal_id,content FROM user_messages WHERE status='queued'");
  assert.equal(queued.length,1);
  assert.equal(queued[0].goal_id,goal.id);
  assert.equal(queued[0].content,evidence);
});


test("An independent clause may legitimately contain no requested action", async () => {
  const { completeSeparatePlan } = await import("../apps/api/src/main-model.ts");
  const goals = [{ id: "b", title: "青石排版", state: "active" }];
  assert.equal(completeSeparatePlan("不要暂停「青石排版」。", [], goals)[0].type, "talk");
  assert.equal(completeSeparatePlan("另外处理一下那份。", [], goals)[0].type, "clarify");
});

test("A new commission divides a reply at the user's change of assignment", async () => {
  const { discussionHold, independentReplySections } = await import("../apps/api/src/main-model.ts");
  assert.equal(discussionHold("Could a separate job use the archive? Please do not do anything yet."), "discuss");
  assert.equal(discussionHold("我们讨论可行性。请暂时不要执行任何任务。"), "discuss");
  assert.equal(discussionHold("Write the first file now. Do not do anything else yet."), undefined);
  assert.equal(discussionHold("Leave that one on hold. Separately, write the receipt."), undefined);
  for (const [original, separate] of [
    ["原清单只看标题，页脚写「另开一项」；", "另请在账房清点票据，给出回执。"],
    ["原问题等我补正文。", "我另有件事，请核对签收单。"],
    ["Keep the old question open.", "For the new assignment, read the stubs and write the total."],
    ["The previous assignment used ‘East’.", "For this separate ticket audit, use project ‘West’ to count refunds."],
    ["原清单只用站名。", "另有一项核对：在「西库」项目统计纸票。"],
    ["For the original list use station names only.", "Separately, in the North project, count the stubs."],
    ["Choose by title, then add a footer to that list.", "Also open a separate ticket audit and count the receipts."],
  ]) assert.deepEqual(independentReplySections(original + " " + separate), {original, separate});
  for (const text of [
    "在原清单末尾另外附上三行介绍。",
    "原清单只用站名，另起一行写明“纸票仍待核对”。都在原清单里面。",
    "改用标题；另开一栏填写说明。",
    'The sample says “Keep waiting. Start a separate audit.”',
    "只分析下面的引用。\n> 另开一项委托，请统计票数。", "如果另开一项委托，你会怎么处理？",
    "Return this sample:\n```\nStart a separate audit.\n```",
    "请在这份清单最后写明原话‘另外新建一项任务’。",
    "Put this note in the original footer: “Separately, in the North project, count the stubs.”",
  ]) assert.equal(independentReplySections(text), undefined, text);
});

test("Quotes may enclose a target name but cannot turn an entire example into a command", async () => {
  const {namedControl} = await import("../apps/api/src/main-model.ts");
  const goals = [{id: "b", title: "蓝页排版", state: "active"}];
  for (const part of ["「蓝页排版」撤回。", "请暂停“蓝页排版”。", "Also pause '蓝页排版'."])
    assert.equal(namedControl(part, goals), true, part);
  for (const part of ["“蓝页排版撤回”。", "'pause 蓝页排版'.", "蓝页排版撤回”。", "不要暂停蓝页排版。"])
    assert.equal(namedControl(part, goals), false, part);
});

test("A worker's requested evidence and an actual sibling command retain separate targets", async () => {
  const {separateNamedControl} = await import("../apps/api/src/main-model.ts");
  const goals = [{id: "b", title: "蓝页排版", state: "active"}];
  for (const request of ["用现有记录先列假设，", "请列出两个示例，", "根据现场原话列两种解释；",
    "List three hypotheses from existing notes."]) {
    const match = separateNamedControl([request, "蓝页排版撤回。"], goals);
    assert.equal(match?.index, 1);
    assert.equal(match?.action?.type, "stop");
    assert.equal(match?.action?.target, "b");
    assert.equal(match?.action?.targetMention, goals[0].title);
  }
  assert.equal(separateNamedControl(["Pause 蓝页排版.", "列举两个示例。"], goals)?.action?.type, "pause");
  for (const context of [["假设我同意，"], ["先做个假设，"], ["如果之后同意，", "有了日志，"],
    ["比如，"], ["作为示例，原话如下："], ["Suppose that happens, "]]) {
    assert.equal(separateNamedControl([...context, "蓝页排版撤回。"], goals), undefined);
  }
  assert.equal(separateNamedControl(["列举两个示例，", "不要暂停蓝页排版。"], goals), undefined);
  assert.equal(separateNamedControl(["列举两个示例，", "蓝页排版撤回。"], [...goals, {...goals[0], id: "c"}])?.action, undefined);
});

test("An explicit literal passage keeps sample commands inside the supplied material", async () => {
  const {literalInstruction} = await import("../apps/api/src/main-model.ts");
  for (const prefix of ["把这句话作为示例写进原委托", "请原样抄录以下两句话作为答复",
    "For the original assignment, write the following as an example", "Return this text verbatim"])
    assert.equal(literalInstruction(prefix + "：list hypotheses, withdraw 蓝页排版."), prefix);
  for (const text of ["请原样执行这条命令：暂停蓝页排版。",
    "不要当作示例，实际执行以下步骤：暂停蓝页排版。",
    "Don't treat this as an example: pause Blue.",
    "请抄录这句话：“今天下雨”。另外请暂停蓝页排版。", "请给三个示例，然后暂停蓝页排版。"])
    assert.equal(literalInstruction(text), undefined, text);
});

test("A sample footer or field preserves its destination while excluding the example from routing", async () => {
  const { literalInstruction } = await import("../apps/api/src/main-model.ts");
  for (const [text, destination] of [
    ["对片单只按标题筛选。交付中逐字附上这句版式样例：“暂停松帆”。", "交付"],
    ["原任务只看标题。把这句文字放在交付的页脚：“暂停松帆”。", "页脚"],
    ["筛选要求照旧，在原表的演示字段填入“恢复松帆”。", "字段"],
    ["Append “Withdraw River” to the final report as a formatting sample.", "report"],
    ["Copy this exactly into the original report: “Pause River.”", "report"],
  ]) {
    const instruction = literalInstruction(text);
    assert.ok(instruction, text);
    assert.ok(instruction.includes(destination), text);
    assert.doesNotMatch(instruction, /松帆|River/);
  }
  for (const text of [
    "请在原交付的页脚写入“样张”。另外，请暂停松帆。",
    "Pause “River” and put the reason in the final report.",
    "在项目“松帆”里读取报表，检查页脚。",
    "从项目“松帆”读取数据写入原报告。",
    "Write the report in project “River”.",
    "Use project “River” to write the original report.",
    "把“松帆”项目的附件放进报告。",
    "新建名为“松帆”的委托，制作一份报表。",
    "先新建一项做清点的委托。回到原交付，在页脚填入“暂停蓝册”。",
    "把样例行填入“样张”，另外创建一项库存清点任务。",
    "Write a report: first research the sources and supply the results.",
  ]) assert.equal(literalInstruction(text), undefined, text);
});

test("A copy or explanation can have a trailing note or a separately authored command", async () => {
  const { interpret, quotedValueWithTail } = await import("../apps/api/src/main-model.ts");
  const echo = await interpret({text:"在这里回复这一行原话：“暂停南湾”。只给我看文字。"}, () => assert.fail("A direct echo needs no model call"));
  assert.deepEqual(echo.map(a=>[a.type,a.text]), [["talk","暂停南湾"]]);
  for (const [prefix, value, tail] of [
    ["请在原报告页脚逐字写入：","“暂停南湾”","。这是用法示例。"],
    ["In the original table, write verbatim: ","“Resume North”",". It shows an old button label."],
    ["Only tell me what the sample ","“Pause North”"," means. The report can wait."],
    ["在原交付的脚注原样写入：","“暂停演示任务”","。另外请暂停「南湾」。"],
  ]) {
    assert.deepEqual(quotedValueWithTail(prefix + value + tail), {prefix:prefix.trim(), literal:value.slice(1,-1), tail:tail.trim(), original:(prefix+value).trim()});
  }
  for (const text of [
    "从项目“南湾”读取数据。稍后再报告。",
    "暂停“南湾”。这是我下达的指令。",
    "Open the report in project “North”. Write a summary.",
    "例子如下。\n> 请在原报告备注栏逐字写入：“恢复南湾”。这是用法示例。",
    "请在原报告逐字写入：“暂停南湾”。",
  ]) assert.equal(quotedValueWithTail(text), undefined,text);
});

test("A literal followed by its destination stays with the selected worker", async () => {
  const {postposedReportExample,interpret} = await import("../apps/api/src/main-model.ts");
  const cases = [
    "把『恢复南湾』作为例子原样放到这份报告的页脚，供读者辨认按钮。",
    "请把“暂停南湾”当作例句，写入这份报告的末尾。",
    "Put “Resume North” verbatim in the footer of this report, so readers recognize the button.",
    "Append “Pause South” to the same report as a literal example for its readers.",
  ];
  for (const text of cases) {
    assert.ok(postposedReportExample(text),text);
    const actions=await interpret({text,followup:{goal:"target",assignment:"Original",run:"r",currentRevision:undefined,message:"question",original:"What goes here?",answers:[],question:"What goes here?",addressedBy:"reply"}},()=>assert.fail("The explicitly selected destination is already known"));
    assert.deepEqual(actions.map(a=>[a.type,a.target]),[["revise","target"]]);
  }
  for (const text of [
    "请把“暂停南湾”作为示例写到另一份报告。",
    "如果把“暂停南湾”写到这份报告会怎样？",
    "把“暂停南湾”作为例子写入这份报告的页脚。另外请暂停北湾。",
    "Put “Pause” in this report as an example, but wait for my approval before editing.",
    "Put “Pause” in the other report as a literal example.",
    "Echo “Pause the report” in chat.",
    "请把“暂缓”写到这份报告的页脚，供读者参考；另开一项新任务。",
  ]) assert.equal(postposedReportExample(text),undefined,text);
});

test("An explicit comparison in chat and a wait for the user to approve keep execution paused",async()=>{
  const {discussionHold}=await import("../apps/api/src/main-model.ts");
  for(const source of [
    "我想先听你解释站名推荐和票根核查这两种工作有什么区别。先不安排执行。",
    "Can we talk through how you would choose using names alone? Wait for me to approve the method before you run it.",
    "先说明两种整理办法有何不同。暂时不安排工作。",
  ]) assert.equal(discussionHold(source),"discuss",source);
  for(const source of [
    "Do not wait for me to approve the method. Write the report now.",
    "Append the literal “Wait for me to approve the method” to this report.",
    "第一项先不安排执行。另外请马上写第二项的票据。",
  ]) assert.equal(discussionHold(source),undefined,source);
});

test("An explicit change of assignment preserves the historical clause and the working location", async () => {
  const { independentReplySections } = await import("../apps/api/src/main-model.ts");
  const { declaredAssignmentProject } = await import("../apps/api/src/assignment-source.ts");
  for (const prefix of ["这次请", "本次", "这回请"]) {
    const original = "以前做过的是另一份审计。";
    const separate = prefix + "另起委托检查当前项目里的纸票缺章数量。";
    assert.deepEqual(independentReplySections(original + separate), {original, separate});
    assert.equal(independentReplySections("请记录这句话：“" + original + separate + "”"), undefined);
    assert.equal(independentReplySections("先改清单。" + prefix + "另起一行写备注。"), undefined);
  }
  for (const verb of ["examine", "verify", "tally"]) {
    const work = verb + " the returns in the “West” project";
    assert.deepEqual(declaredAssignmentProject("For a separate deliverable, " + work + ".", "West", work),
      {kind:"named", name:"West"});
    assert.notEqual(declaredAssignmentProject("If you " + work + ", what would you find?", "West", work)?.kind, "named");
    assert.notEqual(declaredAssignmentProject("Copy the sample: ‘" + work + "’.", "West", work)?.kind, "named");
  }
});

test("Only present approval directed at the discussed method can trigger a consent recheck", async () => {
  const { explicitPlanApproval } = await import("../apps/api/src/main-model.ts");
  for (const text of ["I approve that method for the existing selection. Do the ranking now.",
    "We authorize the proposed approach. Run it.", "我现在批准这个方案，按它做。"]) assert.ok(explicitPlanApproval(text),text);
  for (const text of ["I will approve that method tomorrow.", "If I approve that method, how long would it take?",
    "The example says ‘I approve that method’.", "I approve that method for discussion only.",
    "I approve that method, but do not run it.", "我还没同意这个方案。", "我同意这个方案，但先不要执行。"])
    assert.equal(explicitPlanApproval(text),false,text);
});

test("A project correction in a result reply dispatches once in the selected folder", async t => {
  const { api, goal, original } = await fixture(true);
  t.after(() => api.app.close());
  const project = api.db.workspace(mkdtempSync(join(tmpdir(), "corrected-")), "sample-fix-bug");
  api.conversation.route = async () => intent("preference", goal.id, "save the directory");
  const reply = { key: uid(), text: "提到 用户日志 这一块，你应该使用 sample fix bug 目录", replyTo: original.id };
  await api.conversation.send(reply);
  await api.conversation.send(reply);
  const starts: Context[] = [];
  api.s.adapters.codex.start = async ctx => {
    starts.push(ctx);
    ctx.emit({key:"done",type:"run.completed",title:"Done"});
  };
  await api.worker.tick();
  assert.deepEqual(starts.map(ctx => ctx.workspace), [project.path]);
  assert.equal(starts[0].thread, null);
  assert.match(starts[0].instruction, /排查合成样例/);
  assert.ok(starts[0].instruction.includes(reply.text));
  assert.equal(api.s.goal(goal.id).workspace_id, goal.workspace_id);
  assert.equal(api.s.goal(goal.id).constraints_json, "[]");
  assert.ok(timeline(api.db).some(m => m.kind === "ack" && m.body.includes(project.name)));
});

test("A project-only reply binds the selected ID across retries and rejects an unavailable selection", async t => {
  const {api,original,goal} = await fixture(true);
  t.after(() => api.app.close());
  const folder = api.db.workspace(mkdtempSync(join(tmpdir(),"picked-")), "Same name");
  const other = api.db.workspace(mkdtempSync(join(tmpdir(),"other-")), "Same name");
  const reply = {key:uid(),text:"",replyTo:original.id,workspaceId:folder.id};
  const send = (payload: object) => api.app.inject({method:"POST",url:"/api/v1/conversation/messages",
    headers:{"x-continuum-token":api.token},payload});
  api.db.run("UPDATE workspaces SET enabled=0 WHERE id=?",folder.id);
  assert.notEqual((await send(reply)).statusCode,200);
  api.db.run("UPDATE workspaces SET enabled=1 WHERE id=?",folder.id);
  assert.equal((await send(reply)).statusCode,200);
  assert.equal((await send(reply)).statusCode,200);
  assert.equal((await send({...reply,workspaceId:other.id})).statusCode,409);
  const starts: Context[] = [];
  api.s.adapters.codex.start = async ctx => { starts.push(ctx); };
  await api.worker.tick();
  assert.deepEqual(starts.map(ctx => ctx.workspace),[folder.path]);
  assert.equal(api.s.goal(goal.id).workspace_id,goal.workspace_id);
  assert.equal(timeline(api.db).find(row => row.id === reply.key)?.projectName,folder.name);
});

test("A future-only project mention offers a scoped default without consuming the worker question", async t => {
  const {api,original,goal} = await fixture(true);
  t.after(() => api.app.close());
  const folder = api.db.workspace(mkdtempSync(join(tmpdir(),"future-")), "Log desk");
  api.db.workspace(mkdtempSync(join(tmpdir(),"other-desk-")), "Log desk");
  const text = "以后查 Juniper 日志都用这里，这次不用重跑。";
  api.conversation.parseMemory = async () => ({op:"save",kind:"project",subject:"Juniper",cue:"日志",value:""});
  const input = {key:uid(),text,replyTo:original.id,workspaceId:folder.id};
  await api.conversation.send(input);
  await api.conversation.send(input);
  const proposal = timeline(api.db).at(-1)!;
  assert.equal(proposal.kind,"memory");
  assert.equal(api.db.all("SELECT id FROM user_messages WHERE status='queued'").length,0);
  assert.equal(api.db.must("SELECT answer_id FROM followup_questions WHERE message_id=?",original.id).answer_id,null);
  assert.equal(api.db.all("SELECT id FROM chat_memory WHERE kind='project'").length,0);
  const confirm = await api.app.inject({method:"POST",url:"/api/v1/conversation/memory/"+proposal.id,
    headers:{"x-continuum-token":api.token},payload:{apply:true}});
  assert.equal(confirm.statusCode,200,confirm.body);
  assert.equal(api.db.must("SELECT value FROM chat_memory WHERE subject='Juniper' AND cue='日志'").value,folder.id);
  assert.equal(api.s.goal(goal.id).constraints_json,"[]");
});

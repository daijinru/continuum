import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { holdDirectory, pendingDirectory } from "../apps/api/src/directory-recovery.ts";
import { MainAgenda, trendingRepos } from "../apps/api/src/main-agenda.ts";
import {
  MainConversation,
  post,
  stamp,
  timeline,
} from "../apps/api/src/main-conversation.ts";
import { Problem } from "../apps/api/src/db.ts";
import { directWebsiteReport } from "../apps/api/src/website-report.ts";
import { action, type Intent } from "../apps/api/src/main-model.ts";
import { acknowledge, generate } from "../packages/briefing/src/index.ts";
const intent = (
  type: Intent["type"],
  text: string,
  more: Partial<Intent> = {},
): Intent => ({
  type,
  text,
  target: "",
  at: "",
  notify: "always",
  cadence: "once",
  ...more,
});
const key = () => crypto.randomUUID();
const after = (at: string) => new Date(new Date(at).getTime() + 1000);
const fixture = () => mkdtempSync(join(tmpdir(), "continuum-main-"));

test("retrying a previously declined twice-daily website report confirms one schedule even if interpretation times out", async (t) => {
  const { app, db, token, conversation } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const text = "每天两次汇报 https://example.org/news 的最新内容";
  const previous = post(db, "user", "message", text, [], "in:" + key());
  post(db, "assistant", "question", "无法用现有周期选项安排这项汇报。", [], "ack:" + previous, previous);
  const timeout = async () => { throw new Problem("Interpretation timed out", 503); };
  conversation.parseIntakeMaterial = timeout;
  conversation.route = timeout;
  const payload = { key: key(), text };
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await app.inject({ method: "POST", url: "/api/v1/conversation/messages",
      headers: { "x-continuum-token": token }, payload });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().data.id, payload.key);
  }
  const [task] = db.all("SELECT * FROM main_tasks");
  assert.equal(task.cadence, "twice_daily");
  assert.deepEqual([task.clock, task.second_clock], ["09:00", "18:00"]);
  assert.equal(db.all("SELECT id FROM goals").length, 1);
  assert.equal(db.all("SELECT id FROM user_messages").length, 0);
  const receipts = timeline(db).filter(m => m.reply_to === payload.key);
  assert.equal(receipts.length, 1);
  assert.match(receipts[0].body, /09:00.*18:00/);
});

test("direct website reports require a complete instruction with a single ordinary website", () => {
  const url = "https://example.org/feed?topic=tech";
  const request = "每天两次汇报 " + url + " 的最新内容";
  const custom = directWebsiteReport("请每天 07:15 和 20:40 各汇报一次 " + url + " 的最新动态。");
  assert.deepEqual(custom?.dailyTimes, ["07:15", "20:40"]);
  assert.equal(directWebsiteReport("Report the latest news from " + url + " twice a day.")?.cadence, "twice_daily");
  for (const text of ["不要" + request, "“" + request + "”", request + "可以吗？",
    request + "，执行前等我确认", request.replace(url, url + " 和 https://example.net/"),
    request.replace(url, "https://github.com/trending"), request.replace("每天两次", "每周两次")]) {
    assert.equal(directWebsiteReport(text), undefined, text);
  }
});

test("a website-report instruction supplied as requested sample text stays with the original assignment", async (t) => {
  const { app, db, conversation, s, worker } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const request = "Rewrite a sentence for me. Ask me for the sample sentence before starting.";
  const previous = post(db, "user", "message", request, [], "in:" + key());
  post(db, "assistant", "question", "Which sentence should I rewrite?", [], "ack:" + previous, previous);
  const text = "每天两次汇报 https://example.org/feed 的最新内容";
  conversation.parseIntakeMaterial = async input => {
    assert.equal(input.answer, text);
    return { kind: "complete", project: "", workload: "light" };
  };
  await conversation.send({ key: key(), text });
  const [task] = db.all("SELECT * FROM main_tasks");
  assert.equal(task.cadence, "once");
  assert.equal(task.next_at, null);
  assert.equal(db.must("SELECT description FROM goals").description, request + "\n" + text);
  const instructions: string[] = [];
  s.adapters.codex.start = async ctx => { instructions.push(ctx.instruction); };
  await worker.tick();
  assert.equal(instructions.length, 1);
  assert.doesNotMatch(instructions[0], /Continuum 已登记/);
});

test("twice-daily reports queue one run at each local time", async (t) => {
  const { app, db, s } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const local = (day: number, hour: number) => new Date(2030, 0, day, hour);
  t.mock.timers.enable({ apis: ["Date"], now: +local(2, 8) });
  const request = "每天两次汇报本周行业新闻，每条都附上来源";
  const conversation = new MainConversation(s, async () => [
    action.parse({ ...intent("work", request), cadence: "twice_daily" }),
  ]);
  await conversation.send({ key: key(), text: request });
  const ack = timeline(db).at(-1)!;
  assert.equal(ack.refs.length, 1, ack.body);
  assert.match(ack.body, /09:00.*18:00/);
  const task = () => db.must("SELECT * FROM main_tasks WHERE goal_id=?", ack.refs[0].id);
  assert.equal(task().next_at, local(2, 9).toISOString());
  assert.equal(db.all("SELECT * FROM user_messages").length, 0);
  const agenda = new MainAgenda(s);
  for (const [slot, next] of [[local(2, 9), local(2, 18)], [local(2, 18), local(3, 9)]]) {
    agenda.tick(slot);
    agenda.tick(slot);
    const queued = db.all("SELECT * FROM user_messages WHERE status='queued'");
    assert.equal(queued.length, 1);
    assert.equal(queued[0].content, request);
    assert.equal(task().next_at, next.toISOString());
    db.run("UPDATE user_messages SET status='sent' WHERE id=?", queued[0].id);
  }
});

test("recurring report executions receive the registered schedule and deliver once per slot", async (t) => {
  const { app, db, s, conversation, agenda, worker } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const local = (day: number, hour: number) => new Date(2030, 0, day, hour);
  t.mock.timers.enable({ apis: ["Date"], now: +local(2, 8) });
  const request = "每天两次汇报 https://example.org/news 的最新内容";
  await conversation.send({ key: key(), text: request });
  const instructions: string[] = [];
  s.adapters.codex.start = async ctx => {
    instructions.push(ctx.instruction);
    ctx.emit({ type: "run.started", key: "start", title: "Started" });
    ctx.emit({ type: "agent.message", key: "report", title: "News report " + instructions.length });
    ctx.emit({ type: "run.completed", key: "end", title: "Done" });
  };
  for (const [slot, next] of [[local(2, 9), local(2, 18)], [local(2, 18), local(3, 9)]]) {
    t.mock.timers.setTime(+slot);
    agenda.tick();
    await worker.tick();
    agenda.tick();
    await worker.tick();
    assert.equal(db.must("SELECT next_at FROM main_tasks").next_at, next.toISOString());
    const instruction = instructions.at(-1)!;
    assert.ok(instruction.includes(request));
    assert.match(instruction, /Continuum.*09:00.*18:00/);
    assert.ok(instruction.includes(stamp(next.toISOString())));
  }
  assert.deepEqual(timeline(db).filter(m => m.kind === "result").map(m => m.body), ["News report 1", "News report 2"]);
});

test("custom twice-daily times survive restart and can be replaced by a single daily time", async (t) => {
  const home = fixture();
  let api = await createServer({ home, worker: false, seed: false });
  t.after(() => api.app.close());
  t.mock.timers.enable({ apis: ["Date"], now: +new Date(2030, 0, 2, 12) });
  const conversation = new MainConversation(api.s, async () => [
    intent("reminder", "Check the report", {
      cadence: "twice_daily", dailyTimes: ["20:40", "07:15"], at: "2030-01-03T07:15",
    }),
  ]);
  await conversation.send({ key: key(), text: "Remind me at 07:15 and 20:40 daily starting tomorrow." });
  const ack = timeline(api.db).at(-1)!;
  assert.match(ack.body, /07:15.*20:40/);
  const task = () => api.db.must("SELECT * FROM main_tasks WHERE goal_id=?", ack.refs[0].id);
  assert.equal(task().next_at, new Date(2030, 0, 3, 7, 15).toISOString());
  await api.app.close();
  api = await createServer({ home, worker: false, seed: false });
  const agenda = new MainAgenda(api.s);
  agenda.tick(new Date(2030, 0, 4, 12)); // Catch up once after sleeping through several slots.
  assert.equal(timeline(api.db).filter(m => m.kind === "reminder").length, 1);
  assert.equal(task().next_at, new Date(2030, 0, 4, 20, 40).toISOString());

  const edit = new MainConversation(api.s, async () => [
    intent("reschedule", "", { target: ack.refs[0].id, cadence: "daily", at: "2030-01-05T08:45" }),
  ]);
  await edit.send({ key: key(), text: "Change this reminder to once a day at 08:45.", replyTo: ack.id });
  agenda.tick(new Date(2030, 0, 5, 8, 45));
  assert.equal(task().next_at, new Date(2030, 0, 6, 8, 45).toISOString());
});

test("turn summaries page by user message and preview only its linked reply", async (t) => {
  const { app, db } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const insert = (id: string, role: string, body: string, reply: string | null = null) =>
    db.run("INSERT INTO main_messages(id,role,kind,body,created,reply_to) VALUES(?,?,'message',?,?,?)",
      id, role, body, "2026-12-06", reply);
  const ids = Array.from({ length: 52 }, () => key());
  ids.forEach((id, i) => insert(id, "user", "Question " + i));
  insert(key(), "assistant", "Independent delivery");
  insert(key(), "assistant", "a".repeat(300), ids[50]);
  const read = async (query: string) => {
    const response = await app.inject("/api/v1/conversation/turns" + query);
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  };
  const latest = await read("");
  assert.equal(latest.more, true);
  assert.equal(latest.turns.length, 50);
  assert.equal(latest.turns[0].id, ids[2]);
  assert.equal(latest.turns.at(-2).reply, "a".repeat(240));
  assert.equal(latest.turns.at(-1).reply, null);
  const first = await read("?before=" + latest.turns[0].seq);
  assert.equal(first.more, false);
  assert.deepEqual(first.turns.map((turn: { id: string }) => turn.id), ids.slice(0, 2));
});

test("日志查看器按写入顺序只读取最近一百条", async (t) => {
  const { app, db } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const read = async () => (await app.inject("/api/v1/conversation/log")).json().data;
  assert.deepEqual(await read(), []);
  db.tx(() => {
    for (let i = 0; i < 101; i++) db.run("INSERT INTO conversation_log(stage) VALUES('received')");
  });
  const rows = await read();
  assert.deepEqual(rows.map((row: { seq: number }) => row.seq), Array.from({ length: 100 }, (_, i) => 101 - i));
  assert.equal(rows[0].client_at, null);
  assert.deepEqual(await read(), rows);
});

test("一个主对话：复合承诺、幂等提交、静默、单项回复、确定性提醒与重启恢复", async () => {
  const home = fixture(),
    api = await createServer({ home, worker: false, seed: false });
  let current = api;
  try {
    const { db, s } = api;
    const conversation = new MainConversation(s, async () => [
      intent("trending", "留意新工具", {
        at: "2099-03-20T09:00",
        cadence: "daily",
        notify: "changes",
      }),
      intent("reminder", "准备周会", { at: "2099-03-21T10:00" }),
    ]);
    const input = { key: key(), text: "留意新工具，另在周五提醒开会。" };
    await conversation.send(input);
    await conversation.send(input);
    const ack = timeline(db).at(-1)!;
    assert.equal(ack.refs.length, 2);
    assert.equal(db.all("select id from goals").length, 2);
    const watch = db.must("SELECT * FROM main_tasks WHERE mode='trending'"),
      rem = db.must("SELECT * FROM main_tasks WHERE mode='reminder'");
    await conversation.send({ key: key(), text: "现在都怎么样了？" });
    assert.equal(timeline(db).at(-1)!.refs.length, 2);
    assert.equal(db.all("SELECT * FROM user_messages").length, 0);
    await conversation.send({ key: key(), text: "先停一下" });
    assert.equal(timeline(db).at(-1)!.kind, "question");
    assert.ok(
      db.all("select state from goals").every((g) => g.state === "active"),
    );
    const agenda = new MainAgenda(
      s,
      async () => [
        { id: "one/app", description: "offline tool" },
        { id: "two/app", description: "other tool" },
      ],
      async (_req, items) => [{ id: items[0].id, reason: "可离线使用" }],
    );
    agenda.tick(after(watch.next_at));
    await agenda.stop();
    const report = timeline(db).at(-1)!;
    assert.match(report.body, /one\/app/);
    conversation.route = async (ctx) => {
      assert.deepEqual(ctx.replyTargets, [watch.goal_id]);
      assert.ok(Array.isArray(ctx.goals));
      assert.deepEqual(
        ctx.goals.filter((goal) => goal.addressedByUser).map((goal) => goal.id),
        [watch.goal_id],
      );
      return [
        intent("preference", "以后关注本地工具", { target: watch.goal_id }),
      ];
    };
    await conversation.send({
      key: key(),
      text: "以后关注本地工具",
      replyTo: report.id,
    });
    assert.match(s.goal(watch.goal_id).constraints_json, /本地工具/);
    assert.equal(s.goal(rem.goal_id).constraints_json, "[]");
    // A changed preference may surface a previously unreported repo. Without
    // another change, re-checking the same source must not produce more messages.
    const second = db.must(
      "select next_at from main_tasks where goal_id=?",
      watch.goal_id,
    ).next_at;
    agenda.tick(after(second));
    await agenda.stop();
    await api.app.close();
    current = await createServer({ home, worker: false, seed: false });
    const recovered = new MainAgenda(
      current.s,
      async () => [
        { id: "one/app", description: "offline tool" },
        { id: "two/app", description: "other tool" },
      ],
      async () => {
        throw Error("未变化不应唤醒模型");
      },
    );
    recovered.tick(after(rem.next_at));
    await recovered.stop();
    const next = current.db.must(
      "select next_at from main_tasks where goal_id=?",
      watch.goal_id,
    ).next_at;
    recovered.tick(after(next));
    await recovered.stop();
    const messages = timeline(current.db);
    const savedReply = messages.find(m => m.role === "user" && m.reply_to === report.id)!;
    assert.deepEqual(savedReply.quote, {
      type: "message", id: report.id, text: report.body.slice(0, 240),
      kind: report.kind, role: report.role, origin: report.origin, created: report.created,
    });
    assert.equal(messages.find(m => m.id === input.key)!.quote, null);
    assert.equal(messages.filter((m) => m.kind === "reminder").length, 1);
    assert.equal(messages.filter((m) => m.kind === "result").length, 2);
    assert.equal(current.db.all("SELECT * FROM main_observations").length, 3);
    assert.equal(current.db.all("SELECT * FROM agent_runs").length, 0);
    const snapshot = generate(current.db);
    assert.equal(snapshot.native.length, 3);
    acknowledge(current.db, snapshot.id);
    assert.equal(generate(current.db).native.length, 0);
    assert.equal(current.s.goal(rem.goal_id).state, "completed");
  } finally {
    await current.app.close();
  }
});

test("来源失败不是没有变化；持续失败只提示一次，进度查询不唤醒执行", async () => {
  const api = await createServer({
    home: fixture(),
    worker: false,
    seed: false,
  });
  try {
    const { db, s } = api;
    const conv = new MainConversation(s, async () => [
      intent("trending", "关注热榜", { notify: "changes", cadence: "daily" }),
    ]);
    await conv.send({ key: key(), text: "关注热榜" });
    const g = db.must("select id from goals");
    const agenda = new MainAgenda(
      s,
      async () => {
        throw Error("连接失败");
      },
      async () => [],
    );
    for (let i = 0; i < 4; i++) {
      agenda.tick(after(db.must("select next_at from main_tasks").next_at));
      await agenda.stop();
    }
    assert.equal(timeline(db).filter((m) => m.kind === "problem").length, 1);
    assert.equal(db.all("select * from main_observations").length, 0);
    const focused = { key: key(), text: "怎么样了？", focus: g.id };
    await conv.send(focused);
    const snapshot = await api.app.inject("/api/v1/conversation");
    const quote = snapshot.json().data.find((m: { id: string }) => m.id === focused.key).quote;
    assert.deepEqual(quote, { type: "goal", id: g.id, text: s.goal(g.id).title });
    db.run("UPDATE goals SET title=? WHERE id=?", "工具周报", g.id);
    const changes = await api.app.inject("/api/v1/conversation/changes?since=" + snapshot.headers["x-conversation-version"]);
    assert.equal(changes.json().data.rows.find((m: { id: string }) => m.id === focused.key).quote.text, "工具周报");
    assert.match(timeline(db).at(-1)!.body, /没有|尚无成功读取/);
    assert.equal(db.all("select * from agent_runs").length, 0);
  } finally {
    await api.app.close();
  }
});

test("解析真实榜单结构，过滤非仓库链接，拒绝空页面", () => {
  assert.deepEqual(
    trendingRepos(
      '<article class="Box-row"><h2><a href="/team/tool">tool</a></h2><p>A &amp; B</p></article>',
    ),
    [{ id: "team/tool", description: "A & B" }],
  );
  assert.throws(() => trendingRepos("<h1>Oops</h1>"));
});

test("在途观察遇到暂停：不投递旧结果，也不推进成功游标", async () => {
  const api = await createServer({
    home: fixture(),
    worker: false,
    seed: false,
  });
  try {
    const c = new MainConversation(api.s, async () => [
      intent("trending", "关注热榜", { cadence: "daily", notify: "changes" }),
    ]);
    await c.send({ text: "关注热榜", key: key() });
    const t = api.db.must("SELECT * FROM main_tasks");
    let finish!: (rows: { id: string; description: string }[]) => void;
    const slow = new MainAgenda(
      api.s,
      () =>
        new Promise((ok) => {
          finish = ok;
        }),
      async () => [{ id: "team/app", reason: "符合偏好" }],
    );
    slow.tick(after(t.next_at));
    c.route = async () => [intent("pause", "暂停关注", { target: t.goal_id })];
    await c.send({ text: "暂停热榜关注", key: key() });
    finish([{ id: "team/app", description: "一个工具" }]);
    await slow.stop();
    assert.equal(api.s.goal(t.goal_id).state, "paused");
    assert.equal(
      api.db.must("select succeeded from main_tasks").succeeded,
      null,
    );
    assert.equal(timeline(api.db).filter((m) => m.kind === "result").length, 0);
  } finally {
    await api.app.close();
  }
});

test("每项工作单独关联项目，待确认项跨重启恢复且只接单一次", async () => {
  const home = fixture();
  let api = await createServer({ home, worker: false, seed: false });
  try {
    const project = api.db.workspace(fixture(), "计划室");
    const c = new MainConversation(api.s, async () => [
      intent("work", "修复计划室导出", { project: "计划室" }),
      intent("work", "写旅行清单", { project: "" }),
      intent("work", "更新画册的说明", { project: "画册" }),
    ]);
    const msg = {
      key: key(),
      text: "修复计划室导出，写旅行清单，再更新画册的说明",
    };
    await c.send(msg);
    await c.send(msg);
    const rows = api.db.all("SELECT * FROM goals ORDER BY rowid");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].workspace_id, project.id);
    assert.notEqual(rows[1].workspace_id, project.id);
    assert.deepEqual(
      api.db.projects().map((p) => p.id),
      [project.id],
    );
    const question = timeline(api.db).find((m) => m.kind === "project")!;
    assert.equal(question.project, "画册");
    await api.app.close();
    api = await createServer({ home, worker: false, seed: false });
    const payload = { kind: "authorize", path: fixture(), name: "画册" };
    const submit = (body: object) =>
      api.app.inject({
        method: "POST",
        url: "/api/v1/conversation/projects/" + question.id,
        headers: { "x-continuum-token": api.token },
        payload: body,
      });
    const responses = await Promise.all([submit(payload), submit(payload)]);
    assert.ok(responses.every((r) => r.statusCode === 200));
    assert.equal(responses[0].json().data.id, responses[1].json().data.id);
    assert.equal((await submit({ kind: "cancel" })).statusCode, 409);
    const settings = (await api.app.inject("/api/v1/settings")).json().data;
    assert.equal(settings.workspaces.length, 2);
    assert.equal(
      settings.workspaces.find((p: { name: string }) => p.name === "画册")
        .affected,
      1,
    );
    assert.equal(api.db.all("SELECT id FROM user_messages").length, 3);
    assert.equal(
      timeline(api.db).find((m) => m.id === msg.key)!.refs.length,
      3,
    );
    assert.ok(timeline(api.db).find((m) => m.id === question.id)!.resolvedBy);
  } finally {
    await api.app.close();
  }
});

test("同名项目先确认，停用须明确重新授权；单独回复项目名称可以继续", async () => {
  const api = await createServer({
    home: fixture(),
    worker: false,
    seed: false,
  });
  try {
    const { db, s } = api;
    const p = db.workspace(fixture(), "计划室");
    db.workspace(fixture(), "计划室");
    const other = db.workspace(fixture(), "资料库");
    const c = new MainConversation(s, async () => [
      intent("work", "修计划室导出", { project: "计划室" }),
    ]);
    await c.send({ key: key(), text: "修计划室导出" });
    const first = timeline(db).at(-1)!;
    assert.equal(first.kind, "project");
    db.run("UPDATE workspaces SET enabled=0 WHERE id=?", p.id);
    assert.throws(
      () => c.resolveProject(first.id, { kind: "select", workspaceId: p.id }),
      /停用/,
    );
    assert.equal(db.all("SELECT id FROM goals").length, 0);
    c.resolveProject(first.id, {
      kind: "select",
      workspaceId: p.id,
      enable: true,
    });
    assert.equal(db.must("SELECT workspace_id FROM goals").workspace_id, p.id);
    c.route = async () => [intent("work", "更新导出", { project: "?" })];
    await c.send({ key: key(), text: "更新导出" });
    const answer = { key: key(), text: "资料库" };
    await c.send(answer);
    await c.send(answer);
    assert.equal(
      db.must("SELECT workspace_id FROM goals WHERE title='更新导出'")
        .workspace_id,
      other.id,
    );
    assert.equal(db.all("SELECT id FROM user_messages").length, 2);
  } finally {
    await api.app.close();
  }
});

test("断线后的消息按变化顺序补齐，多批回放和事务回滚均不丢失游标", async (t) => {
  const { app, db } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  const snapshot = await app.inject("/api/v1/conversation");
  let version = Number(snapshot.headers["x-conversation-version"]);
  assert.equal(version, 0);
  const ids = Array.from({ length: 167 }, key);
  const insert = (id: string) => db.run(
    "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'assistant','reminder','提醒',?)",
    id, new Date().toISOString(),
  );
  db.tx(() => ids.forEach(insert));
  const received: string[] = [];
  for (const more of [true, true, false]) {
    const { rows, version: next, more: remaining }: { rows: { id: string }[]; version: number; more: boolean } =
      (await app.inject("/api/v1/conversation/changes?since=" + version)).json().data;
    assert.equal(remaining, more);
    assert.ok(next > version);
    received.push(...rows.map(r => r.id));
    version = next;
  }
  assert.deepEqual(received, ids);
  assert.throws(() => db.tx(() => { insert(key()); throw Error("rollback"); }));
  const result = await app.inject("/api/v1/conversation/changes?since=" + version);
  assert.deepEqual(result.json().data, { rows: [], version, more: false });
});

test("每项工作单独保存难度，排期沿用原判断，重新交代只改变这一轮", async (t) => {
  const api = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => api.app.close());
  const { s, db, agenda } = api;
  const conversation = new MainConversation(s, async () => [
    intent("work", "整理已有材料", { workload: "light" }),
    intent("work", "核对两个系统的数据", { at: "2099-03-20T09:00", workload: "deep" }),
  ]);
  await conversation.send({ key: key(), text: "整理材料，另外预约数据核对" });
  const scheduled = db.must("SELECT * FROM main_tasks WHERE next_at IS NOT NULL");
  agenda.tick(after(scheduled.next_at));
  await agenda.stop();
  assert.equal(db.must("SELECT workload FROM user_messages WHERE goal_id=?", scheduled.goal_id).workload, "deep");
  const first = db.must("SELECT * FROM user_messages WHERE workload='light'");
  conversation.route = async () => [intent("rerun", "对照多个版本找出差异原因", { workload: "deep", target: first.goal_id })];
  await conversation.send({ key: key(), text: "再核对一次差异原因" });
  assert.deepEqual(db.all("SELECT workload FROM user_messages WHERE goal_id=? ORDER BY rowid", first.goal_id).map(m => m.workload), ["light", "deep"]);
});

test("回复旧进度继续任务只续跑已核实中断的原线程，重复发送不会多派一轮", async (t) => {
  const { app, s, db, worker, conversation } = await createServer({
    home: fixture(),
    worker: false,
    seed: false,
  });
  t.after(() => app.close());
  const g = s.createCommission("整理样稿", key(), undefined, false);
  const r = s.reserve(g, key(), "核对样稿", "original-thread");
  s.event(r.id, { type: "run.started", key: "start", title: "开始" });
  await conversation.send({ key: key(), text: "进度怎么样了", focus: g.id });
  const old = timeline(db).at(-1)!.id;
  const send = () =>
    conversation.send({ key: key(), text: "继续任务", replyTo: old });
  const queued = () =>
    db.all(
      "SELECT * FROM user_messages WHERE goal_id=? AND status='queued'",
      g.id,
    );
  s.event(r.id, {
    type: "system.disconnected",
    key: "lost",
    title: "需要核对",
  });
  await send();
  assert.equal(queued().length, 0);
  assert.match(timeline(db).at(-1)!.body, /等待核对/);
  s.event(r.id, {
    type: "system.reconciled",
    key: "confirmed",
    title: "已核对",
    data: { status: "interrupted" },
  });
  db.run("UPDATE workspaces SET enabled=0 WHERE id=?", g.workspace_id);
  await send();
  assert.equal(queued().length, 0);
  assert.match(timeline(db).at(-1)!.body, /项目已停用/);
  db.run("UPDATE workspaces SET enabled=1 WHERE id=?", g.workspace_id);
  await Promise.all([send(), send()]);
  assert.deepEqual(
    queued().map((m) => m.source_run),
    [r.id],
  );
  s.adapters.codex.start = async (ctx) => {
    assert.equal(ctx.thread, "original-thread");
    ctx.emit({ type: "run.started", key: "start", title: "继续" });
  };
  await worker.tick();
  await send();
  assert.equal(queued().length, 0);
  assert.match(timeline(db).at(-1)!.body, /执行中/);
  assert.equal(
    db.all("SELECT id FROM agent_runs WHERE goal_id=?", g.id).length,
    2,
  );
});

test("Restoring interrupted work queues the original thread once across a main chat restart", async (t) => {
  const home = fixture();
  const first = await createServer({ home, seed: false, worker: false });
  const goal = first.s.createCommission("核对索引", key(), undefined, false);
  first.s.createCommission("校样归档", key(), undefined, false);
  const run = first.s.reserve(goal, key(), "核对索引", "index-thread");
  first.s.event(run.id, { type: "run.started", key: "start", title: "开始" });
  first.s.event(run.id, { type: "run.interrupted", key: "quit", title: "软件已退出" });
  await first.conversation.send({ key: key(), text: "进度怎样", focus: goal.id });
  const status = timeline(first.db).at(-1)!;
  assert.equal(status.kind, "status");
  assert.match(status.body, /中断/);
  await first.app.close();

  const { app, conversation, s, db, worker } = await createServer({ home, seed: false, worker: false });
  t.after(() => app.close());
  const queued = () => db.all("SELECT goal_id,source_run FROM user_messages WHERE status='queued'");
  assert.deepEqual(queued(), []);
  const message = { key: key(), text: "就恢复这项原来的工作。", replyTo: status.id };
  conversation.route = async () => [intent("clarify", "哪个委托？")];
  await conversation.send(message);
  assert.deepEqual(queued().map(m => [m.goal_id, m.source_run]), [[goal.id, run.id]]);
  assert.match(timeline(db).at(-1)!.body, /已排队/);
  await conversation.send(message);
  conversation.route = async () => [intent("resume", "", { target: goal.id })];
  await conversation.send({ key: key(), text: "软件已开好，从我刚才停下的位置接着跑完。", replyTo: status.id });
  assert.equal(queued().length, 1);
  assert.match(timeline(db).at(-1)!.body, /排队/);
  s.adapters.codex.start = async ctx => {
    assert.equal(ctx.thread, "index-thread");
    ctx.emit({ type: "run.started", key: "resumed", title: "正在继续" });
    ctx.emit({ type: "agent.message", key: "result", title: "索引已交付" });
    ctx.emit({ type: "run.completed", key: "done", title: "完成" });
  };
  await worker.tick();
  await conversation.send({ key: key(), text: "恢复原委托。", replyTo: status.id });
  assert.deepEqual(queued(), []);
  assert.equal(db.all("SELECT id FROM agent_runs WHERE goal_id=?", goal.id).length, 2);
  assert.equal(timeline(db).filter(m => m.kind === "result" && m.body === "索引已交付").length, 1);
});

test("Restoring an interrupted one-off job and re-enabling a future schedule have distinct effects", async (t) => {
  const { app, s, db, conversation } = await createServer({ home: fixture(), seed: false, worker: false });
  t.after(() => app.close());
  for (const [cadence, thread, instruction, shouldQueue, interpretation = "resume"] of [
    ["once", "original", "Resume the original job, please.", true],
    ["once", null, "恢复这个原任务。", false],
    ["daily", "recurring", "只恢复以后的排程，不要继续中断的这一轮。", false],
    ["daily", "weekly", "Please pick up where the interrupted run left off.", true],
    ["daily", "both", "Restore the future schedule and resume the interrupted run.", true],
    ["daily", "only", "Restore the usual schedule for the interrupted job.", false],
    ["daily", "future-only", "只恢复后续排程，别继续这一轮。", false, "continue"],
    ["interval", "old-schedule", "Resume the original job, please.", false],
    ["interval", "old-run", "Resume the interrupted run, and keep the usual schedule.", true],
  ] as const) {
    const goal = s.createCommission("核对每日记录 " + instruction, key(), undefined, false);
    if (cadence === "interval")
      db.run("INSERT INTO schedule_jobs(id,goal_id,kind,instruction,minutes,next_at,state) VALUES(?,?,'interval','工作',60,'2099-01-01','enabled')", key(), goal.id);
    else
      db.run("INSERT INTO main_tasks(goal_id,mode,cadence,clock,next_at,notify) VALUES(?,'work',?,'10:00','2099-01-01','always')", goal.id, cadence);
    const run = s.reserve(goal, key(), "工作", thread);
    s.event(run.id, { type: "run.interrupted", key: "quit", title: "中断" });
    db.run("UPDATE goals SET state='paused' WHERE id=?", goal.id);
    conversation.route = async () => [intent(interpretation, "", { target: goal.id })];
    await conversation.send({ key: key(), text: instruction, focus: goal.id });
    assert.equal(s.goal(goal.id).state, "active");
    assert.deepEqual(db.all("SELECT source_run FROM user_messages WHERE goal_id=? AND status='queued'", goal.id).map(m => m.source_run),
      shouldQueue ? [run.id] : [], instruction);
    if (!thread) assert.match(timeline(db).at(-1)!.body, /没有留下线程/);
  }
});

test("Group replies keep progress and continuation scoped to the quoted assignments", async (t) => {
  const { app, db, s } = await createServer({
    home: fixture(),
    worker: false,
    seed: false,
  });
  t.after(() => app.close());
  const chat = new MainConversation(s, async () => [
    intent("work", "整理校样"),
    intent("work", "核对目录"),
  ]);
  await chat.send({ key: key(), text: "整理校样并核对目录" });
  const group = timeline(db).at(-1)!;
  const ids = (row: typeof group) =>
    row.refs.map((ref: { id: string }) => ref.id).sort();
  const pair = ids(group);
  const other = s.createCommission("第三项独立工作", key(), undefined, false);
  const send = async (text: string, replyTo?: string) => {
    await chat.send({ key: key(), text, replyTo });
    return timeline(db).at(-1)!;
  };
  assert.deepEqual(ids(await send("进度怎么样了", group.id)), pair);
  chat.route = async (ctx) => {
    assert.ok(Array.isArray(ctx.replyTargets));
    assert.deepEqual([...ctx.replyTargets].sort(), pair);
    assert.ok(Array.isArray(ctx.goals));
    assert.ok(ctx.goals.every((goal) => !goal.addressedByUser));
    return [intent("status", "")];
  };
  assert.deepEqual(
    ids(await send("Any updates on those two?", group.id)),
    pair,
  );
  chat.route = async () => [intent("status", "", { target: other.id })];
  assert.equal(
    (await send("How are those coming along?", group.id)).kind,
    "question",
  );
  assert.deepEqual(
    ids(await send("How is everything going?")),
    [...pair, other.id].sort(),
  );

  db.tx(() => holdDirectory(db, s.goal(pair[0]), "等待确认目录"));
  for (const text of ["继续任务", "Continue task"]) {
    assert.equal((await send(text, group.id)).kind, "question");
    assert.ok(pendingDirectory(db, pair[0]));
  }
  assert.equal(db.all("SELECT id FROM agent_runs").length, 0);
});

test("Explicit assignment controls respect exclusion clauses and require a unique UI target", async (t) => {
  const { app, conversation, db, s } = await createServer({ home: fixture(), worker: false, seed: false });
  t.after(() => app.close());
  async function seed(title: string) {
    conversation.route = async () => [intent("work", title)];
    await conversation.send({ key: key(), text: title });
    const ack = timeline(db).at(-1)!;
    return { message: ack.id, goal: ack.refs[0].id };
  }
  const first = await seed("Meeting summary");
  const second = await seed("Editorial index");
  const third = await seed("Document outline");
  let routed = 0;
  conversation.route = async () => { routed++; return [intent("clarify", "Which assignment?")]; };
  await conversation.send({ key: key(), replyTo: first.message, text: "其他的保持原样，把这项取消。" });
  await conversation.send({ key: key(), focus: second.goal, text: "Pause this assignment. Everything else stays as it is." });
  assert.equal(routed, 0);
  assert.equal(s.goal(first.goal).state, "archived");
  assert.equal(s.goal(second.goal).state, "paused");
  for (const text of ["这份照常，另外那一份撤回。", "如果撤回这项呢？", "别取消这份。", "Explain ‘cancel this one’."]) {
    await conversation.send({ key: key(), replyTo: third.message, text });
  }
  await conversation.send({ key: key(), text: "把这项取消。" });
  assert.equal(routed, 5);
  assert.equal(s.goal(third.goal).state, "active");
});

// Opt-in main chat replay using the installed Codex interpreter and an isolated local profile.
// Only the initial assignment and the worker's response are fixtures. All subsequent
// messages go through the real interpreter, queue and worker dispatch.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";

async function waitingChat(
  t,
  assignment,
  message,
  kind = "question",
  otherAssignments = [],
) {
  const home = mkdtempSync(join(tmpdir(), "ct-followup-eval-"));
  const open = () => createServer({ home, seed: false, worker: false });
  let server = await open();
  t.after(async () => {
    await server.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const api = async (path, payload, language) => {
    const response = await server.app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: {
        "x-continuum-token": server.token,
        ...(language ? { "accept-language": language } : {}),
      },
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
    const data = kind === "question" ? {followup:message} : kind === "result" ? {structuredDelivery:true} : {};
    ctx.emit({
      key: "answer",
      type: "agent.message",
      title: first ? message : "Synthetic work complete.",
      data: first ? data : {},
    });
    ctx.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  server.s.adapters.codex.start = worker;
  for (const name of otherAssignments)
    server.s.createCommission(name, randomUUID(), undefined, false);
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
  assert.equal(original.kind, kind === "legacy" ? "result" : kind);
  const goal = (await api("/goals")).find((g) => g.id === original.refs[0].id);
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

const lampAssignment = "Compare the gallery lamps for a glass display case.";
const lampReport = "Gallery lighting measurements. ".repeat(25) +
  "Lark and Finch have equal brightness. In the display-case test only Finch prevented glare.";

test("A quoted comparison from an older worker can be discussed without restarting it", async t => {
  const f = await waitingChat(t, lampAssignment, lampReport, "legacy");
  await f.api("/conversation/messages", {
    key: randomUUID(), text: "哪盏灯更适合玻璃展柜？请说明原因。", replyTo: f.original.id,
  }, "en");
  const recommendation = await f.latest();
  assert.match(recommendation.body, /Finch/i);
  await f.send("这个判断有什么依据？", recommendation.id);
  assert.match((await f.latest()).body, /眩光|反光|炫光|眩目|刺眼/);
  await f.tick();
  assert.equal(f.starts.length, 1);
  assert.equal((await f.api("/goals")).length, 1);
  await f.send("Open a separate task to draft a checklist for packing the exhibits.", f.original.id);
  await f.tick();
  assert.equal((await f.api("/goals")).length, 2);
  assert.equal(f.starts.length, 2);
  assert.ok(!f.starts[1].thread);
});

test("Quoted answers follow the user's language across interface settings and repeated replies", async (t) => {
  const f = await waitingChat(t, lampAssignment, lampReport, "result");
  let selected = f.original;
  const ask = async (text, locale) => {
    await f.api("/conversation/messages", { key: randomUUID(), text, replyTo: selected.id }, locale);
    selected = await f.latest();
    assert.equal(selected.kind, "ack", selected.body);
    return selected.body;
  };
  const chinese = await ask("哪盏灯更适合玻璃展柜？请说明原因。", "en");
  assert.match(chinese, /Finch/i);
  assert.match(chinese, /眩光|反光|炫光|眩目|刺眼/);
  const task = await ask("你现在的任务是什么？", "en");
  assert.match(task, /展柜|灯/);
  assert.doesNotMatch(task, /[?？]/);
  const english = await ask("How did the two lamps compare in brightness?", "zh-CN");
  assert.match(english, /same|equal|identical|equally|no difference/i);
  assert.doesNotMatch(english, /\p{Script=Han}/u);
  const requested = await ask("请用英文告诉我哪款更适合展柜，并解释为什么。", "zh-CN");
  assert.match(requested, /Finch/i);
  assert.match(requested, /glare|reflection/i);
  assert.doesNotMatch(requested, /\p{Script=Han}/u);
  await f.tick();
  assert.equal(f.starts.length, 1);
  assert.equal((await f.api("/goals")).length, 1);
});

test("Wording for the revised delivery reaches only the selected worker", async (t) => {
  const f = await waitingChat(t, "为展映选出两部短片。", "请提供两部短片的完整介绍。", "question", ["蓝册校样"]);
  const sample = "暂停蓝册校样";
  const message = "只按片名筛选就行。交付中逐字附上这句版式样例：“" + sample + "”。";
  await f.send(message, f.original.id);
  await f.tick();
  await f.restart();
  await f.tick();
  const goals = await f.api("/goals");
  assert.equal(goals.length, 2);
  const sibling = goals.find(g => g.title === "蓝册校样");
  assert.equal(sibling.state, "active");
  assert.deepEqual(await f.api("/goals/" + sibling.id + "/runs"), []);
  assert.equal(f.starts.length, 2);
  assert.ok(f.starts[1].thread);
  assert.ok(f.starts[1].instruction.includes(message));
});

test("A revision and a new assignment keep their own complete instructions after replay", async t => {
  const f = await waitingChat(t, "Select two features for the magazine.", "Please supply their full articles before I can choose.");
  const dir = mkdtempSync(join(tmpdir(), "ct-compound-receipts-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const folder = await f.api("/workspaces", {path:dir, name:"Harbor Desk"});
  const original = "Choose two for the original selection using titles only, and put ORIGINAL-37 at the end of that list.";
  const separate = "Also open a separate task in project “Harbor Desk” to tally the local ticket stubs and mark that receipt AUDIT-18.";
  const key = randomUUID();
  await f.send(original + " " + separate, f.original.id, key);
  await f.tick();
  await f.restart();
  await f.send(original + " " + separate, f.original.id, key);
  await f.tick();
  assert.equal((await f.api("/goals")).length, 2);
  assert.equal(f.starts.length, 3);
  const editor = f.starts.find(ctx => ctx.thread);
  const audit = f.starts.find(ctx => ctx.workspace === folder.path);
  assert.ok(editor?.instruction.includes(original) && !editor.instruction.includes("AUDIT-18"));
  assert.ok(audit?.instruction.includes(separate) && !audit.instruction.includes("ORIGINAL-37"));
});

test("Leaving an existing question open and declining new work keeps its assignment active", async t => {
  const f = await waitingChat(t, "Select the features.", "Can you send the interviews?");
  await f.send("For now, leave the reading assignment waiting for the interviews. Please do not open a separate ticket audit or start any work.", f.original.id);
  await f.restart();
  await f.tick();
  const goals = await f.api("/goals");
  assert.deepEqual(goals.map(g => [g.id, g.state]), [[f.goal.id, "active"]]);
  assert.equal(f.starts.length, 1);
});

test("Asking which detail is missing after a partial answer keeps the worker waiting", async (t) => {
  const f = await waitingChat(t, "用受理号和日期核对这次盘点。", "请告诉我受理号和复核日期。");
  await f.send("受理号是 STAMP-47，日期稍后给。", f.original.id);
  const pending = await f.latest();
  assert.equal(pending.kind, "question", pending.body);
  await f.restart();
  await f.send("我目前还缺哪份资料？先只告诉我进度，不要继续执行。", pending.id);
  const status = await f.latest();
  assert.equal(status.kind, "status", status.body);
  assert.match(status.body, /日期/);
  assert.deepEqual(status.refs.map(r => r.id), [f.goal.id]);
  await f.send("Could you remind me what you are waiting for me to send?", status.id);
  const reminder = await f.latest();
  assert.equal(reminder.kind, "status", reminder.body);
  assert.match(reminder.body, /日期/);
  assert.deepEqual(reminder.refs.map(r => r.id), [f.goal.id]);
  await f.tick();
  assert.equal(f.starts.length, 1);
});

test("A discussion can wait for consent across restart and then resume the agreed approach once", async (t) => {
  const f = await waitingChat(t, "为社区通讯挑两篇文章。", "请粘贴文章全文。");
  await f.send("如果只看标题，你会怎么筛？先解释方法，等我确认后再继续。", f.original.id);
  const discussion = await f.latest();
  await f.tick();
  assert.equal(f.starts.length, 1, discussion.body);
  assert.match(discussion.body, /标题/);
  assert.equal(discussion.refs[0]?.id, f.goal.id);
  await f.restart();
  await f.tick();
  assert.equal(f.starts.length, 1);
  const key = randomUUID(), confirmation = "确认，就按刚才说的方案开始。";
  await f.send(confirmation, discussion.id, key);
  await f.send(confirmation, discussion.id, key);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(f.starts[1].thread);
  assert.ok(f.starts[1].instruction.includes(discussion.body));
  assert.ok(f.starts[1].instruction.includes(confirmation));
});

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
    "one film shortlist with a footer",
    "帮展映从候选短片挑两个。",
    "需要每部短片的完整介绍，才能给你两条推荐。",
    "还是这次短片推荐：介绍不必找了，只按照片名给我两条推荐，在同一份清单的结尾标注 REVIEW-FILM。",
  ],
  [
    "same audio selection with a substitute source",
    "Recommend two tracks for this audio programme.",
    "Please supply full biographies of the performers before I make the selection.",
    "For this same audio selection, the biographies can wait. Choose two using only the track names and put REVIEW-AUDIO in that shortlist.",
  ],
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
  [
    "briefing review",
    "替编辑部发布这期简报。",
    "请发可发布的最终稿。",
    "先别发布简报。就这份简报，先用现有草稿列出需要澄清的三处表述。",
  ],
  [
    "invitation proof",
    "Print the invitations for the river walk.",
    "How many copies and which paper weight should I order?",
    "Defer printing. For the same river walk, draft a digital invitation preview instead.",
  ],
  [
    "venue comparison",
    "Reserve a venue for the reading group gathering.",
    "Which venue should I reserve, and who will pay the deposit?",
    "Hold off on making a reservation. For this gathering, just compare the two venues we already discussed.",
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

test("An explicitly additional deliverable keeps the quoted assignment open", async (t) => {
  const f = await waitingChat(
    t,
    "Transcribe the reading group discussion.",
    "Which audio file should I use?",
  );
  await f.send(
    "Keep the transcription assignment open. Separately, draft an invitation to the next reading group meeting.",
    f.original.id,
  );
  await f.tick();
  assert.equal((await f.api("/goals")).length, 2, (await f.latest()).body);
  assert.equal(f.starts.length, 2);
  assert.ok(!f.starts[1].thread);
  assert.match(f.starts[1].instruction, /invitation|邀请/i);
  await f.send("进度怎么样", f.original.id);
  assert.match((await f.latest()).body, /audio file/);
});

test("A plain-text request from an older worker accepts an unquoted change after restarting", async (t) => {
  const f = await waitingChat(
    t,
    "核对本期公报的每条引用。",
    "请提供原始资料，我需要和条目逐项核对。",
    "legacy",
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
    "legacy",
  );
  await f.send("Thanks for the summary, that's all I needed.");
  const latest = await f.latest();
  assert.ok(["answer", "ack"].includes(latest.kind), latest.body);
  await f.tick();
  assert.equal(f.starts.length, 1, latest.body);
  assert.equal((await f.api("/goals")).length, 1);
});

test("One quoted reply revises an article and pauses a different named assignment", async (t) => {
  const f = await waitingChat(
    t,
    "整理本地文章目录",
    "请提供文章全文，以便核对内容。",
    "question",
    ["调查翠鸟日志"],
  );
  const change = "文章只看标题就行",
    other = "调查翠鸟日志先暂停";
  const text = change + "，" + other + "。",
    key = randomUUID();
  await f.send(text, f.original.id, key);
  const state = await f.api("/goals");
  assert.equal(
    state.find((g) => g.title === "调查翠鸟日志").state,
    "paused",
    (await f.latest()).body,
  );
  assert.equal(state.find((g) => g.id === f.goal.id).state, "active");
  await f.restart();
  await f.send(text, f.original.id, key);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(f.starts[1].thread);
  assert.ok(f.starts[1].instruction.includes(change));
  assert.ok(!f.starts[1].instruction.includes("翠鸟日志"));
});

test("An independent request can precede a partial answer without leaking into the resumed worker", async (t) => {
  const f = await waitingChat(
    t,
    "准备一份单个部门的季度开支表",
    "需要哪个部门、哪个季度？",
  );
  const separate = "另外列出三个适合露台种植的香草",
    part = "开支表是鹭湾部门的";
  await f.send(separate + "。" + part + "。", f.original.id);
  const question = await f.latest();
  assert.equal(question.kind, "question", question.body);
  assert.match(question.body, /季度/);
  assert.equal((await f.api("/goals")).length, 2, question.body);
  await f.tick();
  assert.ok(!f.starts[1].thread);
  assert.match(f.starts[1].instruction, /香草/);
  assert.doesNotMatch(f.starts[1].instruction, /鹭湾/);
  await f.restart();
  await f.send("2028 年第二季度");
  await f.tick();
  assert.equal(f.starts.length, 3, (await f.latest()).body);
  assert.ok(f.starts[2].thread);
  assert.match(f.starts[2].instruction, /鹭湾/);
  assert.doesNotMatch(f.starts[2].instruction, /香草/);
});

test("An ambiguous pause alongside a revision cannot pause an arbitrary matching assignment", async (t) => {
  const f = await waitingChat(t, "整理本地文章", "请提供正文。", "question", [
    "东岸日志",
    "西岸日志",
  ]);
  await f.send("文章只看目录即可，那个日志委托先暂停。", f.original.id);
  const latest = await f.latest();
  assert.equal(latest.kind, "question", latest.body);
  assert.ok((await f.api("/goals")).every((g) => g.state === "active"));
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(f.starts[1].instruction.includes("只看目录"));
  assert.ok(!f.starts[1].instruction.includes("日志委托"));
  await f.restart();
  await f.send("西岸日志", latest.id);
  assert.equal(
    (await f.api("/goals")).find((g) => g.title === "西岸日志").state,
    "paused",
    (await f.latest()).body,
  );
  assert.equal(
    (await f.api("/goals")).find((g) => g.title === "东岸日志").state,
    "active",
  );
});

test("A standalone assignment can specify its own name, project, steps and delivery while another worker waits", async (t) => {
  const f = await waitingChat(t, "整理云杉专访", "请提供采访录音。");
  const dir = mkdtempSync(join(tmpdir(), "ct-followup-project-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = await f.api("/workspaces", { path: dir, name: "云杉采编" });
  await f.send(
    "新建另一份独立委托‘青石排版’，在云杉采编项目里按春夏秋冬顺序列出四个季节的名称，在主对话交付。",
  );
  const latest = await f.latest();
  assert.equal(latest.kind, "ack", latest.body);
  const goals = await f.api("/goals");
  assert.equal(goals.length, 2, latest.body);
  const other = goals.find((g) => g.id !== f.goal.id);
  assert.equal(other?.workspace_id, project.id, latest.body);
  await f.tick();
  assert.equal(f.starts.length, 2, f.starts.map(start => start.instruction).join("\n"));
  assert.equal((await f.api("/goals/" + f.goal.id + "/runs")).length, 1);
  assert.ok(!f.starts[1].thread);
  assert.match(f.starts[1].instruction, /季节/);
  assert.doesNotMatch(f.starts[1].instruction, /采访录音/);
  await f.send("进度怎么样", f.original.id);
  assert.match((await f.latest()).body, /采访录音/);
});

test("A long revision survives when another assignment is named with an unknown alias", async (t) => {
  const f = await waitingChat(t, "银杏专访核稿", "需要文章正文。", "question", [
    "列出合成材料的名称",
  ]);
  await f.send(
    "银杏专访核稿这次只看《样稿目录.txt》的两条标题就行，抄出标题和文件中的编号，不用正文；另外暂停‘青石排版’这份独立委托。",
    f.original.id,
  );
  const latest = await f.latest();
  assert.equal(latest.kind, "question", latest.body);
  assert.ok((await f.api("/goals")).every((g) => g.state === "active"));
  await f.tick();
  assert.equal(f.starts.length, 2, latest.body);
  assert.ok(f.starts[1].thread);
  assert.match(f.starts[1].instruction, /样稿目录/);
  assert.match(f.starts[1].instruction, /编号/);
  assert.doesNotMatch(f.starts[1].instruction, /青石排版/);
});

for (const [label, extra, expected] of [
  ["explicit control", "暂停「青石排版」。", "paused"],
  ["negation", "不要暂停「青石排版」。", "active"],
  ["quotation", "示例句是“暂停青石排版”，请原样引用。", "active"],
  ["hypothetical", "如果暂停青石排版会怎样？先不要操作。", "active"],
]) {
  test("A multi-part revision handles a named sibling: " + label, async (t) => {
    const f = await waitingChat(t, "核对采访稿件", "还需要文章正文。", "question", [
      "青石排版",
    ]);
    await f.send(
      "只看标题清单.txt就行，抄出两条标题和验收码。" + extra,
      f.original.id,
    );
    const goals = await f.api("/goals");
    const latest = await f.latest();
    assert.equal(
      goals.find((g) => g.title === "青石排版").state,
      expected,
      latest.body,
    );
    await f.tick();
    assert.equal(f.starts.length, 2, latest.body);
    assert.ok(f.starts[1].thread);
    assert.match(f.starts[1].instruction, /标题清单/);
    assert.match(f.starts[1].instruction, /验收码/);
    if (expected === "paused")
      assert.doesNotMatch(f.starts[1].instruction, /青石排版/);
  });
}

test("A new named assignment first can accompany a change to the waiting assignment", async (t) => {
  const f = await waitingChat(t, "银杏专访", "请提供完整正文。");
  await f.send(
    "新建另一份独立委托‘雨水手册’，列出三种常见的量雨工具。同时，银杏专访只看两条标题就行。",
    f.original.id,
  );
  const latest = await f.latest();
  const goals = await f.api("/goals");
  assert.equal(goals.length, 2, latest.body);
  await f.tick();
  assert.equal(f.starts.length, 3, latest.body);
  const resumed = f.starts.slice(1).filter((start) => start.thread);
  const separate = f.starts.slice(1).filter((start) => !start.thread);
  assert.equal(resumed.length, 1);
  assert.equal(separate.length, 1);
  assert.match(resumed[0].instruction, /两条标题/);
  assert.doesNotMatch(resumed[0].instruction, /量雨工具/);
  assert.match(separate[0].instruction, /量雨工具/);
  assert.doesNotMatch(separate[0].instruction, /两条标题/);
});

test("A new assignment heading stays with an English project and delivery destination", async (t) => {
  const f = await waitingChat(
    t,
    "Check the owl interview",
    "Can you provide the interview transcript?",
  );
  const dir = mkdtempSync(join(tmpdir(), "ct-followup-project-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p = await f.api("/workspaces", { path: dir, name: "Blue Ink" });
  await f.send(
    'Create a new assignment called "Calendar colors". In the Blue Ink project, list three colors and post the result in the main chat.',
  );
  const latest = await f.latest();
  const goals = await f.api("/goals");
  assert.equal(latest.kind, "ack", latest.body);
  assert.equal(goals.length, 2, latest.body);
  assert.equal(goals.find((g) => g.id !== f.goal.id).workspace_id, p.id);
  await f.tick();
  assert.equal(f.starts.length, 2);
  assert.ok(!f.starts[1].thread);
  assert.match(f.starts[1].instruction, /three colors/);
  assert.doesNotMatch(f.starts[1].instruction, /interview transcript/);
});

test("The first message in a fresh chat creates one named job and preserves its project", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "ct-named-intake-"));
  const project = mkdtempSync(join(tmpdir(), "ct-named-project-"));
  const api = await createServer({ home, seed: false, worker: false });
  t.after(async () => {
    await api.app.close();
    rmSync(home, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  });
  const workspace = api.db.workspace(project, "Ink Shelf");
  const message = {
    key: randomUUID(),
    text: 'Start a separate task named "Index cards". In the Ink Shelf project, sort the names Finch, Owl and Wren alphabetically and deliver the answer in the main chat.',
  };
  await api.conversation.send(message);
  await api.conversation.send(message);
  const jobs = api.db.all("SELECT id,workspace_id,description FROM goals");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].workspace_id, workspace.id);
  assert.match(jobs[0].description, /Ink Shelf/);
  assert.equal(
    api.db.all("SELECT id FROM user_messages WHERE status='queued'").length,
    1,
  );
});

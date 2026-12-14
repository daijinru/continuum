import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { saveMemory } from "../apps/api/src/chat-memory.ts";
import { Problem, uid } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";
import { post, timeline } from "../apps/api/src/main-conversation.ts";
import type { Intent } from "../apps/api/src/main-model.ts";
import type { Context } from "../packages/agent-core/src/index.ts";

const work = (text: string, extras: Partial<Intent> = {}): Intent => ({
  type: "work",
  text,
  target: "",
  at: "",
  cadence: "once",
  notify: "always",
  ...extras,
});
async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "ct-intake-brief-"));
  const opts = { home, seed: false, worker: false };
  let app = await createServer(opts);
  t.after(async () => {
    await app.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    get app() {
      return app;
    },
    async restart() {
      await app.app.close();
      app = await createServer(opts);
    },
    async send(text: string, key = uid(), replyTo?: string, images?: string[]) {
      const r = await app.app.inject({
        method: "POST",
        url: "/api/v1/conversation/messages",
        headers: { "x-continuum-token": app.token },
        payload: { key, text, replyTo, images },
      });
      assert.equal(r.statusCode, 200, r.body);
      return timeline(app.db).at(-1)!;
    },
    async run() {
      const workers: Context[] = [];
      app.s.adapters.codex.start = async (c) => {
        workers.push(c);
        c.emit({ key: "start", type: "run.started", title: "Started" });
        c.emit({ key: "done", type: "run.completed", title: "Ended" });
      };
      await app.worker.tick();
      return workers;
    },
  };
}

test("An image caption can start separate work from an old status, survive folder selection and replay once", async t => {
  const f = await fixture(t);
  const old = f.app.s.createCommission("Old cover", uid(), undefined, false);
  const status = post(f.app.db, "assistant", "status", "Old cover status", [old.id], "fixture:" + uid());
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "studio-")), "Studio");
  const images: string[] = [], expected: string[] = [];
  for (const value of [1, 2]) {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, value]);
    const uploaded = await f.app.app.inject({method:"POST", url:"/api/v1/conversation/images",
      headers:{"x-continuum-token":f.app.token, "content-type":"image/png"}, payload:bytes});
    assert.equal(uploaded.statusCode, 200);
    images.push(uploaded.json().data.id);
    expected.push("data:image/png;base64," + bytes.toString("base64"));
  }
  const caption = "Start a separate cover inventory using the two attached drawings and a project I choose.";
  f.app.conversation.route = async input => {
    assert.equal(input.attachedImages, 2);
    assert.deepEqual(input.replyTargets, [old.id]);
    return [work(caption, {project:"?", clause:caption})];
  };
  const key = uid();
  const choice = await f.send(caption, key, status, images);
  assert.equal(choice.kind, "project");
  assert.deepEqual(await f.run(), []);
  await f.restart();
  await f.send(caption, key, status, images);
  await f.send("Studio", uid(), choice.id);
  const workers = await f.run();
  assert.equal(workers.length, 1);
  assert.equal(workers[0].workspace, project.path);
  assert.deepEqual(workers[0].imageUrls, expected);
  assert.equal(f.app.db.must("SELECT count(*) n FROM agent_runs WHERE goal_id=?", old.id).n, 0);
  await f.restart();
  await f.send(caption, key, status, images);
  assert.deepEqual(await f.run(), []);
});

test("Single work carries the complete redacted source through restart, project selection and dispatch", async (t) => {
  const f = await fixture(t);
  const path = mkdtempSync(join(f.app.db.home, "project-"));
  const project = f.app.db.workspace(path, "Cedar");
  const prefix = "新建独立委托，核对项目里的清单。";
  const tail = "最后写入 receipt.txt，内容为 FINISHED。";
  const secret = " token=abc-example-synthetic ";
  const request =
    prefix +
    "x".repeat(4000 - prefix.length - tail.length - secret.length) +
    secret +
    tail;
  const key = uid();
  f.app.conversation.route = async () => [work(prefix, { project: "?" })];
  const question = await f.send(request, key);
  assert.equal(question.kind, "project");
  await f.restart();
  f.app.conversation.resolveProject(question.id, {
    kind: "select",
    workspaceId: project.id,
  });
  await f.send(request, key);
  const [g] = f.app.db.all("SELECT * FROM goals");
  assert.equal(g.workspace_id, project.id);
  assert.ok(g.description.endsWith(tail));
  assert.doesNotMatch(g.description, /token=abc/);
  const workers = await f.run();
  assert.equal(workers.length, 1);
  assert.ok(workers[0].instruction.includes(g.description));
  assert.ok(workers[0].instruction.includes(tail));
  assert.match(workers[0].instruction, /当前工作目录已经分配/);
  assert.equal(workers[0].workspace, realpathSync(path));
});

test("Project choices survive older routing metadata and do not dispatch twice", async (t) => {
  const f = await fixture(t);
  const path = mkdtempSync(join(f.app.db.home, "picker-"));
  const project = f.app.db.workspace(path, "Cedar");
  for (const title of ["Morning inventory", "Evening inventory"])
    f.app.s.createCommission(title, uid(), undefined, false);
  const choose = (id: string, payload: Record<string, unknown>) => f.app.app.inject({
    method: "POST", url: "/api/v1/conversation/projects/" + id,
    headers: { "x-continuum-token": f.app.token }, payload,
  });
  for (const answer of ["button", "typed", "cancel"] as const) {
    const request = "Read the manifest for batch " + answer + " and report its final entry.";
    f.app.conversation.route = async () => [work("Read the manifest", {
      project: "?", targetMention: "", pendingOperation: "", workload: "light",
    })];
    const card = await f.send(request);
    assert.equal(card.kind, "project");
    const stored = JSON.parse(f.app.db.must("SELECT intent FROM main_project_questions WHERE message_id=?", card.id).intent);
    assert.equal("pendingOperation" in stored, false);
    assert.equal("targetMention" in stored, false);
    if (answer === "button") {
      f.app.db.run("UPDATE main_project_questions SET intent=? WHERE message_id=?",
        JSON.stringify({ ...stored, type: "resume" }), card.id);
      assert.equal((await choose(card.id, { kind: "select", workspaceId: project.id })).statusCode, 422);
      assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 2);
    }
    // Older cards included fields used only to interpret the active message.
    f.app.db.run("UPDATE main_project_questions SET intent=? WHERE message_id=?",
      JSON.stringify({ ...stored, pendingOperation: "", targetMention: "", futureRoutingHint: "unused" }), card.id);
    await f.restart();
    const decision = answer === "cancel" ? { kind: "cancel" } : { kind: "select", workspaceId: project.id };
    if (answer === "typed") await f.send("Cedar", uid(), card.id);
    const [first, replay] = await Promise.all([choose(card.id, decision), choose(card.id, decision)]);
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual(replay.json(), first.json());
    if (answer !== "cancel") {
      const buttonReplay = await choose(card.id, { ...decision, enable: false });
      assert.equal(buttonReplay.statusCode, 200);
      assert.deepEqual(buttonReplay.json(), first.json());
      assert.equal((await choose(card.id, { kind: "select", workspaceId: uid() })).statusCode, 409);
    }
    assert.equal((await choose(card.id, { kind: "independent" })).statusCode, 409);
    const rows = f.app.db.all("SELECT id, workspace_id FROM goals WHERE description=?", request);
    assert.equal(rows.length, answer === "cancel" ? 0 : 1);
    if (rows.length) assert.equal(rows[0].workspace_id, project.id);
  }
  const runs = await f.run();
  assert.equal(runs.length, 2);
  assert.ok(runs.every(run => run.workspace === realpathSync(path)));
  assert.ok(runs.every(run => run.instruction.includes("用户已在主会话选定了这项委托的执行目录")));
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 4);
});

test("An inferred project or memory cannot use another action or an example as evidence", async (t) => {
  const f = await fixture(t);
  const project = f.app.db.workspace(
    mkdtempSync(join(f.app.db.home, "project-")),
    "Cedar",
  );
  const settings = await f.app.app.inject({
    method: "PATCH",
    url: "/api/v1/settings",
    headers: { "x-continuum-token": f.app.token },
    payload: { memoryMode: "automatic" },
  });
  assert.equal(settings.statusCode, 200);
  saveMemory(f.app.db, uid(), {
    version: 0,
    kind: "fact",
    scope: "subject",
    subject: "Cedar",
    cue: "",
    value: "PRIVATE-CEDAR-NOTE",
  });
  f.app.conversation.route = async () => [
    work("Prepare a second report (PRIVATE-OTHER-GOAL)", {
      project: "Cedar",
      subject: "Cedar",
    }),
  ];
  const q = await f.send(
    "Prepare a second report. The name Cedar is only an example. Exclude finance records.",
  );
  assert.equal(q.kind, "project");
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 0);
  f.app.conversation.resolveProject(q.id, { kind: "independent" });
  const [g] = f.app.db.all("SELECT * FROM goals");
  assert.notEqual(g.workspace_id, project.id);
  assert.match(g.description, /Exclude finance records/);
  const [worker] = await f.run();
  assert.doesNotMatch(
    worker.instruction,
    /PRIVATE-CEDAR-NOTE|PRIVATE-OTHER-GOAL/,
  );
  assert.equal(f.app.db.must("SELECT count(*) n FROM assignment_memory").n, 0);
  const a = "独立核对红库的测试编号 R-117";
  const b = "另将青库的访谈材料交给陈某。";
  f.app.conversation.route = async () => [work(a), work(b)];
  await f.send(a + "；" + b);
  const jobs = f.app.db
    .all("SELECT description FROM goals ORDER BY rowid")
    .slice(1);
  assert.deepEqual(
    jobs.map((j) => j.description),
    [a, b],
  );
  const next = await f.run();
  assert.equal(next.length, 2);
  assert.ok(next.every(run => !run.instruction.includes("用户已在主会话选定了这项委托的执行目录")));
});

test("A verified independent clause keeps its steps while a private answer stays on its original thread", async (t) => {
  const f = await fixture(t);
  const g = f.app.s.commission("Investigate private account details", uid());
  f.app.s.adapters.codex.start = async (c) => {
    c.reference("old-thread", "turn");
    c.emit({ key: "start", type: "run.started", title: "Started" });
    c.emit({
      key: "q",
      type: "agent.message",
      title: "Which account?",
      data: { followup: "Which account?" },
    });
    c.emit({ key: "end", type: "run.completed", title: "Ended" });
  };
  await f.app.worker.tick();
  const q = timeline(f.app.db).at(-1)!;
  const answer = "Use the private account PRIVATE-712.";
  const separate =
    "Separately review items A and B. Write a file listing both, then check its contents.";
  f.app.conversation.route = async () => [
    work("", { type: "supply", clause: answer, target: g.id }),
    work("Review items", { clause: separate }),
  ];
  await f.send(answer + " " + separate, uid(), q.id);
  const n = f.app.db.must("SELECT * FROM goals WHERE id<>?", g.id);
  assert.equal(n.description, separate);
  assert.doesNotMatch(n.description + n.title, /PRIVATE-712/);
  const queued = f.app.db.all(
    "SELECT goal_id,content FROM user_messages WHERE status='queued'",
  );
  assert.equal(queued.find((v) => v.goal_id === g.id)?.content, answer);
  assert.equal(queued.find((v) => v.goal_id === n.id)?.content, separate);
});

test("A project question next to a worker revision keeps only its own commission across restart", async t => {
  const f = await fixture(t);
  const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "ticket-")), "票房");
  const original = f.app.s.commission("刊物推荐", uid());
  f.app.s.adapters.codex.start = async c => {
    c.reference("editor-thread", "first-turn");
    c.emit({key:"started", type:"run.started", title:"Started"});
    c.emit({key:"ask", type:"agent.message", title:"需要正文。", data:{followup:"需要正文。"}});
    c.emit({key:"done", type:"run.completed", title:"Ended"});
  };
  await f.app.worker.tick();
  const question = timeline(f.app.db).at(-1)!;
  const revision = "按标题完成选稿，页脚写 EDITOR-8。";
  const separate = "另请清点本地车票，回执写 TICKET-7，执行目录由我选。";
  f.app.conversation.route = async () => [
    work("", {type:"revise", target:original.id, clause:revision}),
    work("应在哪个项目清点车票？", {type:"clarify", clause:separate}),
  ];
  f.app.conversation.parseProjectIntake = async source => {
    assert.equal(source, separate);
    return work(source, {project:"?", workload:"standard"});
  };
  const key = uid();
  await f.send(revision + separate, key, question.id);
  const card = timeline(f.app.db).find(m => m.kind === "project")!;
  assert.ok(card);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 1);
  const pending = f.app.db.must("SELECT content FROM user_messages WHERE goal_id=? AND status='queued'", original.id);
  assert.equal(pending.content, revision);
  await f.restart();
  const choice = uid();
  for (let i = 0; i < 2; i++) {
    await f.send(revision + separate, key, question.id);
    await f.send("用票房项目。", choice, card.id);
  }
  const second = f.app.db.must("SELECT description,workspace_id FROM goals WHERE id<>?", original.id);
  assert.deepEqual([second.description, second.workspace_id], [separate, folder.id]);
  const workers = await f.run();
  assert.equal(workers.length, 2);
  const independent = workers.find(c => c.workspace === folder.path)!;
  assert.ok(independent.instruction.includes(separate));
  assert.ok(!independent.instruction.includes("EDITOR-8"));
  const editor = workers.find(c => c.thread === "editor-thread")!;
  assert.ok(editor.instruction.includes(revision));
  assert.ok(!editor.instruction.includes("TICKET-7"));
});

test("Choosing a separate assignment after a clarification and restart carries only its original material and the choice", async (t) => {
  const f = await fixture(t);
  const g = f.app.s.commission(
    "Private report: private-original.example",
    uid(),
  );
  f.app.s.adapters.codex.start = async (c) => {
    c.reference("old-thread", "turn");
    c.emit({ key: "start", type: "run.started", title: "Started" });
    c.emit({
      key: "q",
      type: "agent.message",
      title: "Provide private case ID Q-444",
      data: { followup: "Provide private case ID Q-444" },
    });
    c.emit({ key: "end", type: "run.completed", title: "Ended" });
  };
  await f.app.worker.tick();
  const source =
    "Another reference: https://new-material.example.test/guide. " +
    "x".repeat(3920);
  const clarification =
    "Open a separate assignment and deliver a table. " +
    "y".repeat(300) +
    " Include the final reference in the table.";
  f.app.conversation.route = async () => [
    work("Use the same assignment, or a separate one?", {
      type: "clarify_followup",
      target: g.id,
    }),
  ];
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const upload = await f.app.app.inject({
    method: "POST",
    url: "/api/v1/conversation/images",
    headers: { "x-continuum-token": f.app.token, "content-type": "image/png" },
    payload: image,
  });
  assert.equal(upload.statusCode, 200, upload.body);
  const q = await f.send(source, uid(), undefined, [upload.json().data.id]);
  assert.equal(q.kind, "question");
  await f.restart();
  f.app.conversation.route = async (input) => {
    assert.equal(input.followup?.clarification?.request, source);
    return [work("Prepare a table", { target: g.id })];
  };
  await f.send(clarification, uid(), q.id);
  const [worker] = await f.run();
  assert.ok(worker.instruction.includes(source));
  assert.ok(worker.instruction.includes(clarification));
  assert.doesNotMatch(worker.instruction, /private-original|Q-444/);
  assert.ok(!worker.thread);
  assert.deepEqual(worker.imageUrls, [
    "data:image/png;base64," + image.toString("base64"),
  ]);
});

test("An empty interpretation can dispatch one grounded request with its remembered project, while unscoped empty jobs remain atomic", async (t) => {
  const f = await fixture(t);
  const project = f.app.db.workspace(
    mkdtempSync(join(f.app.db.home, "project-")),
    "Blue",
  );
  saveMemory(f.app.db, uid(), {
    version: 0,
    scope: "subject",
    subject: "Orchid",
    cue: "logs",
    kind: "project",
    value: project.id,
  });
  const settings = await f.app.app.inject({
    method: "PATCH",
    url: "/api/v1/settings",
    headers: { "x-continuum-token": f.app.token },
    payload: { memoryMode: "automatic" },
  });
  assert.equal(settings.statusCode, 200);
  f.app.conversation.route = async () => [
    work("  ", { subject: "Orchid", project: "?" }),
  ];
  const source =
    "Inspect Orchid logs and include the two request IDs in the result.";
  const key = uid();
  const ack = await f.send(source, key);
  assert.equal(ack.kind, "ack");
  await f.send(source, key);
  const [goal] = f.app.db.all("SELECT * FROM goals");
  assert.equal(goal.workspace_id, project.id);
  assert.equal(goal.description, source);
  const workers = await f.run();
  assert.equal(workers.length, 1);
  assert.ok(workers[0].instruction.includes(source));
  f.app.conversation.route = async () => [
    work("Review the other account PRIVATE-504"),
    work("", { project: "?", subject: "Orchid" }),
  ];
  const bad = await f.app.app.inject({
    method: "POST",
    url: "/api/v1/conversation/messages",
    headers: { "x-continuum-token": f.app.token },
    payload: {
      key: uid(),
      text: "Review PRIVATE-504 separately and investigate Orchid logs too.",
    },
  });
  assert.equal(bad.statusCode, 422, bad.body);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 1);
  assert.equal(
    f.app.db.must("SELECT count(*) n FROM user_messages WHERE status='queued'")
      .n,
    0,
  );
});


test("A declaration in a named brief establishes the project even if the action summary omits it", async (t) => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Blue Ink");
  const action = (clause: string) => work("List three colors.", {project:"Blue Ink", clause, assignmentName:"Colors"});
  const request = 'Create a new assignment called "Colors". In the Blue Ink project, list three colors.';
  f.app.conversation.route = async () => [action(request)];
  assert.equal((await f.send(request)).kind, "ack");
  assert.equal(f.app.db.must("SELECT workspace_id FROM goals").workspace_id, project.id);
  const example = 'Create a new assignment called "Colors". For example, in the Blue Ink project, people use green. List three colors.';
  f.app.conversation.route = async () => [action(example)];
  assert.equal((await f.send(example)).kind, "project");
});

test("The current assignment's project declaration survives a shortened or mistaken summary", async t => {
  const chosen = "Depot, West";
  const other = "Depot";
  for (const [instruction, hint, expected] of [
    ["核对本批运单。本单用「Depot, West」。这次的选择别记住。", chosen, chosen],
    ["核对本批运单。我选的项目是「Depot, West」。", "?", chosen],
    ['Check the ledger. For this run, work in the “Depot, West” project.', other, chosen],
    ['A separate inventory: count the damaged tiles within the “Depot, West” project and record the total.', other, chosen],
    ['Independently, reconcile paper records in the Depot project or the Other project.', other, ""],
    ["核对运单。样本中有“本单用「Depot」项目”。这单实际在「Depot, West」项目核对原文件。", other, chosen],
    ['Check the ledger. Use the “Depot” project. For this job switch to the “Depot, West” project.', other, chosen],
    ['Check the ledger. Use the Depot project. Switch to the Depot Annex project.', other, ""],
    ["核对运单。示例原话是“这单实际在「Depot, West」项目核对”。工作目录我还没选。", chosen, ""],
    ["核对运单。如果要用「Depot, West」项目，我会另外告诉你。这次等我选。", chosen, ""],
    ["核对运单。我选的项目是「Depot」。我选的项目是「Depot, West」。", other, ""],
    ["核对运单。工作目录指定为「Depot」。工作目录指定为「Depot, West」。", chosen, ""],
  ]) {
    const f = await fixture(t);
    for (const name of [other, chosen]) f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), name);
    f.app.conversation.route = async () => [work(expected ? "Check this batch of shipments." : instruction, {project: hint})];
    const reply = await f.send(instruction);
    assert.equal(reply.kind, expected ? "ack" : "project", instruction);
    const workers = await f.run();
    assert.equal(workers.length, expected ? 1 : 0, instruction);
    if (expected) assert.equal(workers[0].workspace, f.app.db.must("SELECT path FROM workspaces WHERE name=?", expected).path);
  }
});

test("Project evidence belongs to the user's own instruction and later examples cannot change it", async t => {
  const owner = "Lake House";
  for (const [text, evidence, expected] of [
    ['Check the log. My working folder for this assignment is “Lake House”.', 'My working folder for this assignment is “Lake House”.', "ack"],
    ["请在「Lake House」项目核实示例文件，报告列出标注的错误。", "", "ack"],
    ['Check the log. The source quotes “Use the Lake House project”.', 'Use the Lake House project', "project"],
    ['Check the log. The source quotes “Use the Lake House project”.', 'Use Lake House for the inspection.', "project"],
    ['Check the log. If we agree, use the Lake House project.', 'use the Lake House project', "project"],
  ]) {
    const f = await fixture(t);
    const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), owner);
    f.app.conversation.route = async () => [work(expected === "ack" ? "Check the log." : text, {project: owner, projectEvidence: evidence})];
    assert.equal((await f.send(text)).kind, expected, text);
    const workers = await f.run();
    assert.equal(workers.length, expected === "ack" ? 1 : 0);
    if (workers.length) assert.equal(workers[0].workspace, project.path);
  }
});

test("An inline working location belongs to the current commission, including after restart", async t => {
  const chosen = "Jetty, East";
  const other = "Studio";
  for (const [text, evidence, expected] of [
    ["旧事先放着。我另有件事，请在「Jetty, East」项目从已有票根文件核对数量。", "请在「Jetty, East」项目", chosen],
    ["新建一项叫「清点」的委托，在项目「Jetty, East」核对本地票根。", "在项目「Jetty, East」", chosen],
    ["我单独交办一份清点，在工作区「Jetty, East」里查存根。", "", chosen],
    ['Create a separate assignment named “Tally” in project “Jetty, East” to count ticket stubs.', 'in project “Jetty, East”', chosen],
    ['Create a separate ticket audit in project “Jetty, East” and return the count.', 'Create a separate ticket audit in project “Jetty, East”', chosen],
    ['Also open a separate task in project “Jetty, East” to tally the ticket stubs.', 'in project “Jetty, East”', chosen],
    ["另外，请另建一个任务在项目「Jetty, East」读取本周收据，给出合计。", "在项目「Jetty, East」", chosen],
    ["先另开一份工作，把「Jetty, East」项目的收条合计，写入回执。", "「Jetty, East」项目", chosen],
    ['For a separate assignment, read receipts in the “Jetty, East” project and return the total.', 'read receipts in the “Jetty, East” project', chosen],
    ['I also need a separate ticket count from the “Jetty, East” project, marked FINAL.', '“Jetty, East” project', chosen],
    ['Separately, create a delivery from the “Jetty, East” project with the local total.', 'create a delivery from the “Jetty, East” project', chosen],
    ['If approved later, read receipts from the “Jetty, East” project. The actual workspace is undecided.', 'read receipts from the “Jetty, East” project', ""],
    ['The report quotes “read receipts in the Jetty, East project”. Please calculate the total after I choose a folder.', 'read receipts in the Jetty, East project', ""],
    ['The previous assignment used project “Studio”. For this separate ticket audit, use folder “Jetty, East” to count the stubs.', 'use folder “Jetty, East”', chosen],
    ["上一单在「Studio」项目，本次明确在项目「Jetty, East」核对存根。", "本次明确在项目「Jetty, East」", chosen],
    ["上一单已结束。这份独立清点请在项目「Jetty, East」中核对票根。", "请在项目「Jetty, East」中", chosen],
    ['Separately, inspect the invoice files in the “Jetty, East” project and total their amounts.', 'inspect the invoice files in the “Jetty, East” project', chosen],
    ['If we receive permission, use folder “Jetty, East” to count the records.', 'use folder “Jetty, East”', ""],
    ['If the client approves, for this new assignment, use folder “Jetty, East” to count the records.', 'use folder “Jetty, East”', ""],
    ['The brief says “work in project Jetty, East”. Count the stubs in a separate assignment.', 'work in project Jetty, East', ""],
    ['In a prior audit we worked in project “Jetty, East”. Count this batch after I select a folder.', 'in project “Jetty, East”', ""],
    ['The old instructions follow.\n> Use folder “Jetty, East” to count the packages.\nPlease open an independent audit of the stubs.', 'Use folder “Jetty, East” to count the packages.', ""],
    ['A sample from the archived brief:\n```\nUse folder “Jetty, East” to count the stubs.\n```\nCreate a separate ticket audit.', 'Use folder “Jetty, East” to count the stubs.', ""],
    ["新委托要调查名为「Jetty, East」的项目，在哪里执行待定。", "名为「Jetty, East」的项目", ""],
    ["另建一个任务，在项目「Jetty, East」核对；同时在项目「Studio」也核对。", "在项目「Jetty, East」", ""],
    ['For this batch, use folder “Jetty, East” or the Studio project to verify the receipts.', 'use folder “Jetty, East”', ""],
  ]) {
    const f = await fixture(t);
    const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "east-")), chosen);
    f.app.db.workspace(mkdtempSync(join(f.app.db.home, "studio-")), other);
    f.app.conversation.route = async () => [work("Count the ticket stubs.", {project: chosen, projectEvidence: evidence})];
    const key = uid();
    const first = await f.send(text, key);
    assert.equal(first.kind, expected ? "ack" : "project", text);
    await f.restart();
    assert.equal((await f.send(text, key)).id, first.id);
    const workers = await f.run();
    assert.equal(workers.length, expected ? 1 : 0);
    if (expected) assert.equal(workers[0].workspace, folder.path);
  }
});

test("A blank project hint preserves an applicable default for an explicit local-file check", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Default lab");
  saveMemory(f.app.db, uid(), {version: 0, kind: "project", scope: "subject", subject: "Orchid", cue: "logs", value: project.id});
  const settings = await f.app.app.inject({method: "PATCH", url: "/api/v1/settings",
    headers: {"x-continuum-token": f.app.token}, payload: {memoryMode: "automatic"}});
  assert.equal(settings.statusCode, 200);
  f.app.conversation.route = async input => [work(input.text, {project: "", subject: "Orchid"})];
  await f.send("Check the local service logs for Orchid and report the errors.");
  const [worker] = await f.run();
  assert.equal(worker.workspace, project.path);
  const draft = "Edit the wording of this sentence for Orchid: “Check the local service logs.”";
  await f.send(draft);
  const [independent] = await f.run();
  assert.notEqual(independent.workspace, project.path);
});

test("Independent jobs use the project in their own source sentence", async t => {
  for (const [text, first, second, expected] of [
    ["分别开两项独立委托。第一项到「船笛甲库」项目查实际运单数。第二项核对另一批库房记录，目录等我自己选。",
      "查实际运单数。", "核对另一批库房记录。", 1],
    ["Two independent assignments. First, in the “船笛甲库” project, count the shipments. Second, check the other ledger after I select its folder.",
      "Count the shipments.", "Check the other ledger.", 1],
    ["Two independent assignments. For the first, use the “船笛甲库” project to count the shipments. For the second, check the other ledger after I select its folder.",
      "Count the shipments.", "Check the other ledger.", 1],
    ["第一项查实际运单数。第二项到「船笛甲库」项目核对另一批库房记录。",
      "查实际运单数。", "核对另一批库房记录。", 1],
    ["第一项如果到「船笛甲库」项目就查实际运单数，我还没选。第二项核对另一批库房记录，目录待定。",
      "查实际运单数。", "核对另一批库房记录。", 0],
    ["第一项的例句是“到「船笛甲库」项目查实际运单数”。第二项核对另一批库房记录，目录待定。",
      "查实际运单数。", "核对另一批库房记录。", 0],
    ["第一项到「船笛甲库」项目查实际运单数，同时核对另一批库房记录，两份工作各选各的地方。",
      "查实际运单数。", "核对另一批库房记录。", 0],
  ] as const) {
    const f = await fixture(t);
    const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "船笛甲库");
    const evidence = text.startsWith("Two") ? "in the “船笛甲库” project" : "到「船笛甲库」项目";
    const otherOwnsProject = text.startsWith("第一项查实际");
    f.app.conversation.route = async () => [
      work(first, {project: project.name, projectEvidence: evidence}),
      work(second, {project: otherOwnsProject ? project.name : "?", projectEvidence: otherOwnsProject ? evidence : ""}),
    ];
    await f.send(text);
    const tasks = f.app.db.all("SELECT description,workspace_id FROM goals");
    assert.equal(tasks.length, expected, text);
    assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions WHERE resolved_by IS NULL").n, 2 - expected, text);
    if (expected) {
      assert.equal(tasks[0].workspace_id, project.id);
      assert.equal(tasks[0].description, otherOwnsProject ? second : first);
    }
  }
});

test("A third assignment retains its named project even with an empty router hint", async t => {
  const f = await fixture(t);
  const first = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "first-")), "Cedar");
  const third = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "third-")), "Aspen");
  f.app.conversation.route = async () => [
    work("在「Cedar」项目盘点纸箱数量。", {project: first.name}),
    work("核对铜线进货价。", {project: "?"}),
    work("在「Aspen」项目核算印章库存。", {project: ""}),
  ];
  await f.send("开三项独立委托。第一项在「Cedar」项目盘点纸箱数量。第二项核对铜线进货价，该项项目由我再选。第三项在「Aspen」项目核算印章库存。");
  const workers = await f.run();
  assert.deepEqual(workers.map(w => w.workspace), [first.path, third.path]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions WHERE resolved_by IS NULL").n, 1);
});

test("An unplaced project selection cannot silently become a separate workspace", async t => {
  const f = await fixture(t);
  f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  f.app.conversation.route = async () => [
    work("Calculate the material balance.", {project: "", projectEvidence: "在「Cedar」项目"}),
    work("Draft a greeting."),
  ];
  await f.send("分别建两项委托。第一项在「Cedar」项目核算本批材料余量。第二项独立起草一段问候语。");
  assert.deepEqual(f.app.db.all("SELECT description FROM goals").map(g => g.description), ["Draft a greeting."]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions WHERE resolved_by IS NULL").n, 1);
});

test("Two independently named jobs may both select the same project", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  const scope = { project: "Cedar", projectEvidence: "在「Cedar」项目" };
  f.app.conversation.route = async () => [
    work("在「Cedar」项目核查干花报损数。", scope), work("在「Cedar」项目核查花瓶进库价。", scope),
  ];
  await f.send("分别建两项委托。第一项在「Cedar」项目核查干花报损数。第二项也在「Cedar」项目核查花瓶进库价。");
  assert.deepEqual((await f.run()).map(run => run.workspace), [project.path, project.path]);
});

test("A main-chat project clarification waits for a selection and carries the complete original assignment", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar, West");
  const problem = "Which folder should I use for this assignment?";
  const original = "Audit the source manifests. " + "Include every earlier batch. ".repeat(75) + "Send the receipt marked END-MANIFEST.";
  f.app.conversation.route = async () => [{ ...work(problem), type: "clarify" }];
  f.app.conversation.parseProjectIntake = async source => work(source, {project: "?", workload: "deep"});
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 11]);
  const upload = await f.app.app.inject({method: "POST", url: "/api/v1/conversation/images",
    headers: {"x-continuum-token": f.app.token, "content-type": "image/png"}, payload: image});
  assert.equal(upload.statusCode, 200);
  const card = await f.send(original, uid(), undefined, [upload.json().data.id]);
  assert.equal(card.kind, "project");
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 0);
  await f.restart();
  const key = uid();
  await f.send('Use the “Cedar, West” project.', key, card.id);
  await f.send('Use the “Cedar, West” project.', key, card.id);
  const workers = await f.run();
  assert.equal(workers.length, 1);
  assert.equal(workers[0].workspace, project.path);
  assert.ok(workers[0].instruction.includes(original));
  assert.equal(workers[0].workload, "deep");
  assert.deepEqual(workers[0].imageUrls, ["data:image/png;base64," + image.toString("base64")]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions WHERE resolved_by IS NOT NULL").n, 1);
});

test("Recovered project intake honors a declared enabled folder and otherwise keeps its picker", async t => {
  for (const [request, enabled, expected] of [
    ["本次调查要从本地文件读取运单。来源文件的一个标签叫「Studio」。我选的执行目录是「Jetty, East」。", true, "ack"],
    ['Read the local manifest. For this run, use the “Jetty, East” project.', true, "ack"],
    ['Review the manifest. The sample says “use the Jetty, East project”.', true, "project"],
    ['For this audit, use folder “Jetty, East” or the Studio project.', true, "project"],
    ['Review the manifest. Use folder “Jetty, East”.', false, "project"],
  ] as const) {
    const f = await fixture(t);
    f.app.conversation.route = async () => [{ ...work("Which table did you mean?"), type: "clarify" }];
    f.app.conversation.parseIntakeMaterial = async () => ({kind:"unrelated"});
    await f.send("Talk about the tables first.");
    const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "east-")), "Jetty, East");
    f.app.db.workspace(mkdtempSync(join(f.app.db.home, "studio-")), "Studio");
    if (!enabled) f.app.db.run("UPDATE workspaces SET enabled=0 WHERE id=?", folder.id);
    f.app.conversation.route = async () => [{ ...work("请确认这项工作所选择的执行目录。"), type: "talk" }];
    let recovered = 0;
    f.app.conversation.parseProjectIntake = async source => {
      assert.equal(source, request);
      recovered++;
      return work(source, {project:"?", workload:"deep"});
    };
    const key = uid();
    const reply = await f.send(request, key);
    assert.equal(recovered, 1);
    assert.equal(reply.kind, expected, request);
    await f.restart();
    assert.equal((await f.send(request, key)).id, reply.id);
    const workers = await f.run();
    assert.equal(workers.length, expected === "ack" ? 1 : 0);
    if (workers.length) {
      assert.equal(workers[0].workspace, folder.path);
      assert.ok(workers[0].instruction.includes(request));
    }
  }
});

test("An older text-only project question can receive a quoted answer after other messages and a restart", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "青瓦");
  const question = "这项核对需要在哪个项目中执行？";
  const source = "请核对交班单。开头标记 BEGIN。"+"每个批次都要合计。".repeat(150)+"在回执中写入 END。";
  f.app.conversation.route = async () => [{...work(question), type: "clarify"}];
  f.app.conversation.parseProjectIntake = async () => { throw new Problem("Temporarily offline", 503); };
  const old = await f.send(source);
  assert.equal(old.kind, "question");
  f.app.conversation.route = async () => [{...work("收到。"), type: "talk"}];
  f.app.conversation.parseIntakeMaterial = async () => ({kind:"unrelated"});
  for (let n = 0; n < 9; n++) await f.send("闲聊 " + n);
  await f.restart();
  let validations = 0;
  f.app.conversation.parseProjectIntake = async (original, asked) => {
    validations++;
    assert.equal(original, source);
    assert.equal(asked, question);
    return work(original, {project: "?"});
  };
  await f.send("用「青瓦」项目。", uid(), old.id);
  await f.restart();
  await f.send("青瓦", uid(), old.id);
  assert.equal(validations, 1);
  const [worker] = await f.run();
  assert.equal(worker.workspace, project.path);
  assert.ok(worker.instruction.includes(source));
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 1);
});

test("A separate commission can be sent while a quoted project question remains open", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  f.app.conversation.route = async () => [work("Check the OLD-MANIFEST.", {project: "?"})];
  const card = await f.send("Check the OLD-MANIFEST in a project I will choose.");
  assert.equal(card.kind, "project");
  await f.restart();
  const fresh = "另开一个独立委托，整理三条观影建议，在结尾写出 NEW-RESULT。";
  f.app.conversation.route = async input => {
    assert.equal(input.replyText, null);
    return [work("Prepare recommendations.")];
  };
  await f.send(fresh, uid(), card.id);
  const [separate] = await f.run();
  assert.ok(separate.instruction.includes(fresh));
  assert.ok(!separate.instruction.includes("OLD-MANIFEST"));
  assert.notEqual(separate.workspace, project.path);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions WHERE resolved_by IS NULL").n, 1);
  await f.send("请用项目 Cedar。", uid(), card.id);
  const [original] = await f.run();
  assert.equal(original.workspace, project.path);
  assert.ok(original.instruction.includes("OLD-MANIFEST"));
  assert.ok(!original.instruction.includes("NEW-RESULT"));
});

test("A separate approval or project discussion keeps its original scope", async t => {
  const f = await fixture(t);
  f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  const prompt = "Which project should I use?";
  f.app.conversation.route = async () => [{...work(prompt), type: "clarify"}];
  f.app.conversation.parseProjectIntake = async () => { throw Error("A held request reached project intake"); };
  const held = await f.send("先不要执行，只和我讨论检查库存的方法。");
  assert.equal(held.kind, "question");
  f.app.conversation.route = async () => [{...work("已收到项目名。"), type: "talk"}];
  await f.send("Cedar", uid(), held.id);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 0);
  f.app.conversation.route = async () => [{...work("这份项目介绍需要写哪个项目名称？"), type: "clarify"}];
  f.app.conversation.parseProjectIntake = async () => undefined;
  const discussion = await f.send("为我解释如何写一个项目介绍。");
  assert.equal(discussion.kind, "question");
  f.app.conversation.route = async () => [{...work("可以把项目的用途列在第一段。"), type: "talk"}];
  await f.send("Cedar", uid(), discussion.id);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions").n, 0);
  assert.equal(f.app.db.must("SELECT count(*) n FROM user_messages").n, 0);
});

test("A question about saving a project preference never commissions the example task", async t => {
  const f = await fixture(t);
  f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  f.app.conversation.route = async () => [{...work("应该记住哪个项目？"), type: "clarify"}];
  f.app.conversation.parseProjectIntake = async () => { throw Error("A preference reached project intake"); };
  f.app.conversation.parseMemory = async () => ({op:"ordinary",kind:"project",subject:"",cue:"",value:""});
  const question = await f.send("以后我说看春潮的送货单时，请记得这个项目归属。");
  assert.equal(question.kind, "question");
  await f.restart();
  f.app.conversation.route = async () => [{...work("收到。"), type: "talk"}];
  f.app.conversation.parseProjectIntake = async () => { throw Error("A saved preference reached project intake"); };
  f.app.conversation.parseMemory = async () => ({op:"save",kind:"project",subject:"春潮",cue:"送货单",value:""});
  f.app.conversation.parseMemoryReply = async () => ({decision:"choose",name:"Cedar",evidence:"Use the Cedar project."});
  await f.send("Use the Cedar project.", uid(), question.id);
  assert.deepEqual(await f.run(), []);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions").n, 0);
});

test("A saved folder reply cannot grant a separate approval to start the entire assignment", async t => {
  const f = await fixture(t);
  f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  f.app.conversation.route = async () => [{...work("Which workspace would you like to register?"), type: "clarify"}];
  f.app.conversation.parseProjectIntake = async () => { throw Error("Folder selection was mistaken for approval"); };
  const message = await f.send("Record the folder now. Wait for my separate approval before starting any work.");
  assert.equal(message.kind, "question");
  await f.restart();
  f.app.conversation.route = async () => { throw Error("Folder choice fell through to new work"); };
  const key = uid();
  const receipt = await f.send("Use the Cedar project.", key, message.id);
  assert.equal(receipt.kind, "ack");
  assert.match(receipt.body, /单独同意|separate approval/iu);
  await f.send("Use the Cedar project.", key, message.id);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 0);
  assert.equal(f.app.db.must("SELECT count(*) n FROM main_project_questions").n, 0);
});

test("A legacy question answered by an earlier release cannot commission the same work again", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Cedar");
  const original = "Inspect the batch inventory once I choose its folder.";
  f.app.conversation.parseProjectIntake = async () => undefined;
  f.app.conversation.route = async () => [{...work("Which project should I use?"), type: "clarify"}];
  const question = await f.send(original);
  f.app.conversation.route = async () => [work(original, {project: "Cedar"})];
  const routed = await f.send("Cedar", uid(), question.id);
  if (routed.kind === "project") f.app.conversation.resolveProject(routed.id, {kind: "select", workspaceId: project.id});
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 1);
  await f.restart();
  f.app.conversation.parseProjectIntake = async () => { throw Error("Already handled"); };
  const again = await f.app.app.inject({method:"POST", url:"/api/v1/conversation/messages",
    headers:{"x-continuum-token":f.app.token}, payload:{text:"Use Cedar.",key:uid(),replyTo:question.id}});
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n, 1);
});

test("A new assignment uses its own declared project when its summary omits the folder", async (t) => {
  for (const [source, expected] of [
    ["原来的事先放着。请在青苔工作室项目另建委托，名称是「盘点」，核对目录中的索引文件。", "ack"],
    ["这次请用青苔工作室，核对索引文件。", "ack"],
    ["请使用「青苔工作室」，核对索引文件。", "ack"],
    ["In the 青苔工作室 project, create a new assignment called “Inventory” and check the index.", "ack"],
    ["写一段教程，示例是“请在青苔工作室项目另建委托”。核对索引文件。", "project"],
    ["先别在青苔工作室项目新建任务。核对索引文件，但我要另选目录。", "project"],
    ["假如在青苔工作室项目创建委托会如何？实际目录我还没选。", "project"],
    ["请在青苔工作室项目新建委托，稍等，改用我还没给你的目录。", "project"],
  ]) {
    const f = await fixture(t);
    const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "青苔工作室");
    const original = f.app.s.commission("旧任务", uid());
    f.app.s.adapters.codex.start = async ctx => {
      ctx.reference("old-thread", "old-turn");
      ctx.emit({ key: "start", type: "run.started", title: "Started" });
      ctx.emit({ key: "ask", type: "agent.message", title: "请给正文。", data: { followup: "请给正文。" } });
      ctx.emit({ key: "end", type: "run.completed", title: "Done" });
    };
    await f.app.worker.tick();
    const question = timeline(f.app.db).at(-1)!;
    f.app.conversation.route = async () => [work("核对索引文件。", { project: "青苔工作室" })];
    assert.equal((await f.send(source, uid(), question.id)).kind, expected, source);
    const workers = await f.run();
    assert.equal(workers.length, expected === "ack" ? 1 : 0, source);
    if (workers.length) {
      assert.equal(workers[0].workspace, project.path);
      assert.ok(!workers[0].thread);
    }
    assert.equal(f.app.db.must("SELECT count(*) n FROM agent_runs WHERE goal_id=?", original.id).n, 1);
  }
});

test("A newly arrived local batch can use its scoped directory even when the planner shortens the user's words", async t => {
  for (const [request, accepted] of [
    ["请调查产品「云湾」的交班清单，从本地工程文件核对第9批。", true],
    ["核查产品「云湾」的交班清单第八批。请读项目文件，给我该批次的差异。", true],
    ["调查产品「云湾」的交班清单，去现有仓库查原始文件。", true],
    ["新一份交班清单到了。调查产品「云湾」第十批，从项目文件核对差异。", true],
    ["刚收到一份交班清单。请核对产品「云湾」第16批，从本地仓库文件整理差异。", true],
    ["A fresh 交班清单 has arrived. Audit product 云湾 for batch 13 using the existing project files.", true],
    ["上一单是交班清单。调查产品「云湾」第十批的退货单，从项目文件核对。", false],
    ["例句是“新一份交班清单到了”。调查产品「云湾」第十批的退货单，从项目文件核对。", false],
    ["新的交班清单和退款清单到了。调查产品「云湾」第十批，从项目文件核对。", false],
    ["新一份交班清单到了。调查产品「云湾」第十批的退款单，从项目文件核对。", false],
    ["A previous 交班清单 has arrived. Audit product 云湾 for batch 13 using the existing project files.", false],
  ] as const) {
    const f = await fixture(t);
    const w = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "project-")), "Checks");
    saveMemory(f.app.db, uid(), {version:0, scope:"subject", kind:"project",subject:"云湾",cue:"交班清单",value:w.id});
    const response = await f.app.app.inject({method:"PATCH",url:"/api/v1/settings",headers:{"x-continuum-token":f.app.token},payload:{memoryMode:"automatic"}});
    assert.equal(response.statusCode,200);
    f.app.conversation.route = async () => [work("核对云湾本批次的差异。", {subject:"云湾", project:""})];
    const posted = await f.send(request);
    assert.equal(posted.kind,accepted ? "ack" : "project",request);
    const workers = await f.run();
    assert.deepEqual(workers.map(c => c.workspace),accepted ? [w.path] : [],request);
  }
});

test("A mistaken unlinked batch rerun is replanned without the earlier project or thread", async t => {
  const f = await fixture(t);
  const old = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"old-")), "Past");
  const fresh = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"new-")), "New");
  const previous = f.app.s.createCommission("Inspect batch 7 in Past", uid(), old.id, false);
  const text = "Audit batch 9 in the New project and deliver its differences.";
  const wrong = work(text,{type:"rerun",target:previous.id});
  let calls = 0;
  f.app.conversation.route = async input => {
    calls++;
    if (calls === 1) return [wrong];
    assert.deepEqual(input.goals,[]);
    assert.deepEqual(input.recent,[]);
    assert.equal(input.text,text);
    return [work(text,{project:"New"})];
  };
  f.app.conversation.readBatchRepeat = async (request, title) => {
    assert.equal(request,text);
    assert.match(title,/batch 7/);
    return "new_work";
  };
  const key = uid();
  const receipt = await f.send(text,key);
  assert.equal(receipt.kind,"ack");
  assert.equal(calls,2);
  assert.equal(f.app.db.must("SELECT count(*) n FROM agent_runs WHERE goal_id=?",previous.id).n,0);
  const workers = await f.run();
  assert.deepEqual(workers.map(c=>c.workspace),[fresh.path]);
  await f.restart();
  await f.send(text,key);
  assert.equal(timeline(f.app.db).filter(m => m.id === receipt.id).length,1);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,2);
  assert.deepEqual(await f.run(),[]);
});

test("An ambiguous batch repeat asks and an explicit repeat retains its original project", async t => {
  const f = await fixture(t);
  const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"prior-")), "Prior");
  const previous = f.app.s.createCommission("Receipt check for batch 7",uid(),folder.id,false);
  f.app.conversation.route = async () => [work("Receipt check", {type:"rerun",target:previous.id})];
  f.app.conversation.readBatchRepeat = async () => "unclear";
  assert.equal((await f.send("Would it be possible to repeat batch 7?")).kind,"question");
  assert.deepEqual(await f.run(),[]);
  f.app.conversation.readBatchRepeat = async () => "repeat";
  await f.send("Run the previous check for batch 7 again, exactly as before.");
  assert.deepEqual((await f.run()).map(c=>c.workspace),[folder.path]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,1);
});

test("An empty interpretation retries once before dispatch, with the original request and project", async t => {
  const f = await fixture(t);
  const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"parcel-")),"Parcel room");
  const request = "Read the parcel receipts in the Parcel room project and return the total.";
  let calls = 0;
  f.app.conversation.route = async input => {
    calls++;
    assert.equal(input.text,request);
    if (calls === 1) return [work("  \n",{type:"talk"})];
    assert.equal(input.requireVisibleReply,true);
    return [work(request,{project:"Parcel room"})];
  };
  const key = uid();
  const response = await f.send(request,key);
  assert.equal(response.kind,"ack");
  assert.ok(response.body.trim());
  assert.equal(calls,2);
  assert.deepEqual((await f.run()).map(c=>c.workspace),[folder.path]);
  await f.restart();
  await f.send(request,key);
  assert.deepEqual(await f.run(),[]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,1);
});

test("Repeated empty chat, an empty clarification and useful mixed replies stay visible", async t => {
  const f = await fixture(t);
  let calls = 0;
  f.app.conversation.route = async () => {
    calls++;
    return [work(calls === 1 ? "" : "\n ",{type:calls === 1 ? "talk" : "clarify"})];
  };
  const why = await f.send("Could you explain how this works?");
  assert.equal(why.kind,"question");
  assert.match(why.body,/重新发送|send.*again|retry/iu);
  assert.equal(calls,2);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,0);
  f.app.conversation.route = async () => [work(" ",{type:"talk"}),work("",{type:"status"})];
  const status = await f.send("I have another question about the current situation.");
  assert.equal(status.kind,"status");
  assert.ok(status.body.trim());
  assert.equal(status.body,status.body.trim());
  const old = post(f.app.db,"assistant","ack"," ",[],"ack:"+uid());
  await f.restart();
  assert.match(timeline(f.app.db).find(row=>row.id===old)!.body,/重新发送|send.*again|retry/iu);
});

test("A pre-start material reply recovers the authored brief, both images and the project after a restart", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"cedar-")),"Cedar");
  const image = async (n: number) => {
    const bytes = Buffer.from([137,80,78,71,13,10,26,10,n]);
    const response = await f.app.app.inject({method:"POST",url:"/api/v1/conversation/images",headers:{"x-continuum-token":f.app.token,"content-type":"image/png"},payload:bytes});
    return {id: response.json().data.id, url:"data:image/png;base64,"+bytes.toString("base64")};
  };
  const a = await image(1), b = await image(2);
  const request = "Write the printed badge in the Cedar project, using my two drawings. Ask for the caption before writing.";
  f.app.conversation.route = async () => [work("What caption should appear?",{type:"clarify"})];
  const card = await f.send(request,uid(),undefined,[a.id]);
  assert.equal(card.kind,"question");
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,0);
  await f.restart();
  const answer="Use the caption ‘SEA-029’.";
  f.app.conversation.parseIntakeMaterial = async input => {
    assert.equal(input.request,request);
    assert.equal(input.question,card.body);
    assert.equal(input.answer,answer);
    return {kind:"complete",project:"Cedar",workload:"standard"};
  };
  const key=uid();
  const response=await f.send(answer,key,card.id,[b.id]);
  assert.equal(response.kind,"ack",response.body);
  const [worker]=await f.run();
  assert.equal(worker.workspace,project.path);
  assert.deepEqual(worker.imageUrls,[a.url,b.url]);
  assert.match(worker.instruction,/材料已收到/);
  const past = timeline(f.app.db).find(m=>m.id===card.id)!;
  assert.equal(past.resolvedBy,key);
  assert.equal(past.refs.length,1);
  assert.ok(worker.instruction.includes(request) && worker.instruction.includes(answer));
  await f.restart();
  await f.send(answer,key,card.id,[b.id]);
  await f.send(answer,uid(),card.id);
  assert.deepEqual(await f.run(),[]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,1);
});

test("Partial intake survives a project chooser, while an unrelated turn cannot consume the draft", async t => {
  const f=await fixture(t);
  const project=f.app.db.workspace(mkdtempSync(join(f.app.db.home,"box-")),"徽章室");
  const request="核对我稍后选择的项目下的材料，生成登记单。开始前先问我场次和编号。";
  f.app.conversation.route=async()=>[work("请给出场次和编号。",{type:"clarify"})];
  const q=await f.send(request);
  f.app.conversation.parseIntakeMaterial=async()=>({kind:"unrelated"});
  f.app.conversation.route=async()=>[work("可以。",{type:"talk"})];
  const small=await f.send("你能解释登记单的格式吗？",uid(),q.id);
  assert.equal(small.kind,"ack");
  f.app.conversation.parseIntakeMaterial=async()=>({kind:"partial",question:"编号是多少？"});
  const next=await f.send("场次是晚场。",uid(),q.id);
  assert.equal(next.kind,"question");
  await f.restart();
  f.app.conversation.parseIntakeMaterial=async input=>{
    assert.deepEqual(input.previous,["场次是晚场。"]);
    return {kind:"complete",project:"?",workload:"standard"};
  };
  const picker=await f.send("编号是 CX-399。",uid(),next.id);
  assert.equal(picker.kind,"project");
  assert.deepEqual(await f.run(),[]);
  await f.restart();
  await f.send("徽章室",uid(),picker.id);
  const [worker]=await f.run();
  assert.equal(worker.workspace,project.path);
  for(const line of [request,"场次是晚场。","编号是 CX-399。"]) assert.ok(worker.instruction.includes(line));
  for (const id of [q.id,next.id]) assert.equal(timeline(f.app.db).find(m=>m.id===id)?.refs.length,1);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,1);
});

test("A photo sent without a caption supplies the pending draft after restart", async t => {
  const f=await fixture(t);
  const request="In the Cedar project write a note about the photo I will send. Ask me for that photo first.";
  const project=f.app.db.workspace(mkdtempSync(join(f.app.db.home,"studio-")),"Cedar");
  f.app.conversation.route=async()=>[work("Please attach the photo.",{type:"clarify"})];
  await f.send(request);
  await f.restart();
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,3]);
  const photo=await f.app.app.inject({method:"POST",url:"/api/v1/conversation/images",headers:{"x-continuum-token":f.app.token,"content-type":"image/png"},payload:bytes});
  f.app.conversation.parseIntakeMaterial=async input=>{
    assert.equal(input.attachedImages,1);
    assert.equal(input.answer,"");
    return {kind:"complete",project:"Cedar",workload:"standard"};
  };
  const ack=await f.send("",uid(),undefined,[photo.json().data.id]);
  assert.equal(ack.kind,"ack");
  const [worker]=await f.run();
  assert.equal(worker.workspace,project.path);
  assert.deepEqual(worker.imageUrls,["data:image/png;base64,"+bytes.toString("base64")]);
  assert.ok(worker.instruction.includes(request));
});

test("A direct request to ask for missing content before writing stays in chat until the user answers",async t=>{
  const f=await fixture(t);
  const request="In the Cedar project, write a badge. Ask me for its caption before starting.";
  f.app.conversation.route=async()=>[work(request,{project:"Cedar"})];
  f.app.conversation.readMaterialTiming=async(source,images)=>{
    assert.equal(source,request);assert.equal(images,0);
    return work("Which caption should I use?",{type:"clarify"});
  };
  assert.equal((await f.send(request)).kind,"question");
  assert.deepEqual(await f.run(),[]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,0);
});

test("A conversational misreading of a new local batch is checked before asking for another commission",async t=>{
  const f=await fixture(t);
  const folder=f.app.db.workspace(mkdtempSync(join(f.app.db.home,"usual-")),"Usual");
  const prior=f.app.db.workspace(mkdtempSync(join(f.app.db.home,"other-")),"One-off");
  const old=f.app.s.createCommission("Previous batch",uid(),prior.id,false);
  const text="核对墨燕的轮岗存根，在项目目录内读取下一个批次的记录。";
  let calls=0;
  f.app.conversation.route=async input=>{
    calls++;
    if(calls===1) return [work(" ",{type:"talk"})];
    if(calls===2) return [work("请明确你是否要委托这项工作。",{type:"talk"})];
    assert.equal(input.confirmedNewBatch,true);
    assert.equal(input.text,text);
    assert.deepEqual(input.goals,[]);
    return [work(text,{project:"?"})];
  };
  f.app.conversation.readBatchRepeat=async(source,priorTitle)=>{
    assert.equal(source,text);assert.equal(priorTitle,"");return "new_work";
  };
  const key=uid();
  const choice=await f.send(text,key);
  assert.equal(choice.kind,"project");assert.equal(calls,3);
  assert.deepEqual(await f.run(),[]);
  await f.restart();
  await f.send("Usual",uid(),choice.id);
  assert.deepEqual((await f.run()).map(c=>c.workspace),[folder.path]);
  await f.send(text,key);
  assert.equal(f.app.db.must("SELECT count(*) n FROM agent_runs WHERE goal_id=?",old.id).n,0);
  assert.deepEqual(await f.run(),[]);
});

test("Local batch questions, examples, progress and conditions cannot turn chat into new work",async t=>{
  const f=await fixture(t);
  f.app.conversation.route=async()=>[work("Let's discuss the checks.",{type:"talk"})];
  f.app.conversation.readBatchRepeat=async()=>{throw Error("A non-commission reached batch adjudication")};
  for (const text of [
    "What would checking the next batch of local project files involve?",
    "只说明如何核对下一批，不要从项目文件中读取任何数据。",
    "请复述示例：“核对下一批，从本地项目文件中读取所有记录”。",
    "Do not check the next batch using local project files.",
    "上一批轮岗存根核对的进度怎样？",
  ]) await f.send(text);
  assert.deepEqual(await f.run(),[]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,0);
});

test("A batch incorrectly read as continuing the old thread can start in its own folder",async t=>{
  const f=await fixture(t);
  const folder=f.app.db.workspace(mkdtempSync(join(f.app.db.home,"batch-")),"Birch");
  const old=f.app.s.createCommission("Earlier audit",uid(),undefined,false);
  const text="Check the next batch of local project files in the Birch project.";
  f.app.conversation.route=async input=>input.confirmedNewBatch
    ? [work(text,{project:"Birch"})] : [work(text,{type:"continue",target:old.id})];
  f.app.conversation.readBatchRepeat=async()=>"new_work";
  await f.send(text);
  assert.deepEqual((await f.run()).map(c=>c.workspace),[folder.path]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM agent_runs WHERE goal_id=?",old.id).n,0);
});

test("A request to inspect first can recover from a premature unlinked material question", async t => {
  const f = await fixture(t);
  const project = f.app.db.workspace(mkdtempSync(join(f.app.db.home, "concert-")), "Concert");
  const request = "In the “Concert” project, read the register and list the acts. If it is absent, ask me for the register.";
  const key = uid();
  f.app.conversation.route = async () => [work("Please provide the register.", {type:"clarify"})];
  f.app.conversation.readMaterialTiming = async () => work(request,{project:"Concert", workload:"standard"});
  const accepted = await f.send(request,key);
  assert.equal(accepted.kind,"ack");
  const [worker] = await f.run();
  assert.equal(worker.workspace,project.path);
  assert.ok(worker.instruction.includes(request));
  await f.restart();
  await f.send(request,key);
  assert.deepEqual(await f.run(),[]);
  assert.equal(f.app.db.must("SELECT count(*) n FROM goals").n,1);
});

test("Explicit pre-start content takes precedence over an unrelated intake question", async t => {
  const f = await fixture(t);
  const request = "In the Cedar project, ask me for the year before you inspect any files.";
  f.app.conversation.route = async () => [work("Which project?",{type:"clarify"})];
  f.app.conversation.readMaterialTiming = async () => work("Which year should I inspect?",{type:"clarify"});
  assert.equal((await f.send(request)).body,"Which year should I inspect?");
  assert.deepEqual(await f.run(),[]);
  const offline = await fixture(t);
  offline.app.conversation.route = async () => [work("Which year?",{type:"clarify"})];
  offline.app.conversation.readMaterialTiming = async () => {throw new Problem("Unavailable",503);};
  assert.equal((await offline.send(request)).body,"Which year?");
  assert.deepEqual(await offline.run(),[]);
});

test("An isolated missing-material fallback is omitted only when interpreting the immediate request",async () => {
  const { workBeforeMaterialFallback } = await import("../apps/api/src/main-model.ts");
  const start = "Check the project files and draft a schedule.";
  assert.equal(workBeforeMaterialFallback(start + " If there is no roster in that folder, ask me to provide it."), start);
  assert.equal(workBeforeMaterialFallback("请在项目核对票据，若缺存根请先问我。写出数量。"), "请在项目核对票据。写出数量。");
  for (const request of [
    start + " If there is no roster, ask me for approval before you start.",
    "Ask me for the week first. " + start + " If the roster is missing, ask me for it.",
    "Check the project if the roster is missing, ask me for it.",
    "请在项目核对票据。如果缺存根，请先问我并等我批准开工。",
    "Please explain this example: “If the roster is missing, ask me for it.”",
  ]) assert.equal(workBeforeMaterialFallback(request),undefined,request);
});

test("An instruction can select a sequenced location or the folder identified by a missing-file condition", async t => {
  const conditional = "If the roster is missing from the “Bay, East” project, ask me for a copy.";
  const pointer = "Inspect that project and produce the list of departures.";
  for (const [request,evidence,shouldDispatch] of [
    ["先到项目「Bay, East」检查交班表。只有没记班次才让我补充。","项目「Bay, East」",true],
    ["请先在「Bay, East」目录核对票数。","先在「Bay, East」目录",true],
    ["从「Bay, East」项目现存文件提取所有展品编号。如果缺少登记表再问我。","「Bay, East」项目",true],
    ["请先从「Bay, East」项目现存文件提取编号。","「Bay, East」项目",true],
    ["从「Bay, East」项目现存文件提取编号后写到「West」项目。","「Bay, East」项目",false],
    ["根据样例“从「Bay, East」项目现存文件提取编号”拟一份说明。","「Bay, East」项目",false],
    [conditional + " " + pointer,pointer,true],
    ["If the roster is missing from the Bay, East project, ask me for a copy. " + pointer,pointer,false],
    [conditional + " Tell me which folder I should select.",conditional,false],
    [conditional + " You may inspect that project if I approve later.",conditional,false],
    ["If the roster is absent in the “Bay, East” project but present in the “West” project, ask me. " + pointer,pointer,false],
    ["If the roster is missing from the “Bay, East” project, ask me whether to use “West”. " + pointer,pointer,false],
    [conditional + " “" + pointer + "” is an example.",conditional,false],
    ["If the roster is missing from the “West” or “Bay, East” project, ask me. " + pointer,pointer,false],
    ["If the roster is missing from the “Bay, East” project, ask me. The previous job used West. " + pointer,pointer,false],
  ] as const) {
    const f = await fixture(t);
    const target = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"east-")),"Bay, East");
    f.app.db.workspace(mkdtempSync(join(f.app.db.home,"west-")),"West");
    f.app.conversation.route = async () => [work("Inspect project files.",{project:"Bay, East",projectEvidence:evidence})];
    f.app.conversation.readMaterialTiming = async () => undefined;
    const key = uid(), message = await f.send(request,key);
    assert.equal(message.kind, shouldDispatch ? "ack" : "project",request);
    await f.restart();
    assert.equal((await f.send(request,key)).id,message.id);
    const workers = await f.run();
    assert.equal(workers.length,shouldDispatch ? 1 : 0);
    if (shouldDispatch) {
      assert.equal(workers[0].workspace,target.path);
      assert.ok(workers[0].instruction.includes(request));
    }
  }
});

test("An account log investigation resolves the working project before the first run", async t => {
  for (const saved of [false,true]) {
    const f = await fixture(t);
    const folder = f.app.db.workspace(mkdtempSync(join(f.app.db.home,"logs-")),"Service Desk");
    if (saved) {
      await f.app.app.inject({method:"PATCH",url:"/api/v1/settings",headers:{"x-continuum-token":f.app.token},payload:{memoryMode:"automatic"}});
      saveMemory(f.app.db,uid(),{version:0,scope:"subject",kind:"project",subject:"Juniper",cue:"日志",value:folder.id});
    }
    const source = saved ? "调查 Juniper 的客户端日志，核对报错时间。" :
      "调查用户 sample@example.test 当天日志，他反馈弹出错误提示。";
    f.app.conversation.route = async () => [work(saved ? "核查 Juniper 日志" : "查明报错",{subject:saved ? "Juniper" : ""})];
    const response = await f.send(source);
    if (!saved) {
      assert.equal(response.kind,"project");
      assert.equal(f.app.db.all("SELECT id FROM goals").length,0);
      assert.deepEqual(await f.run(),[]);
      await f.send("Service Desk",uid(),response.id);
    } else assert.equal(response.kind,"ack");
    const runs = await f.run();
    assert.deepEqual(runs.map(r => r.workspace),[folder.path]);
    assert.ok(runs[0].instruction.includes(source));
  }
});

test("Project log intake distinguishes retrieval from supplied logs and examples", async () => {
  const {readsLocalRecords} = await import("../apps/api/src/assignment-source.ts");
  for (const source of [
    "调查用户 sample@example.test 当天日志",
    "请查一下 Orchid 客户端日志，看看刚才为什么报错。",
    "Check today's application logs for account sample@example.test.",
    "Investigate the client logs for this user and identify the first failure.",
  ]) assert.equal(readsLocalRecords(source),true,source);
  for (const source of [
    "整理下列用户日志，按时间排序。", "请分析附件中的客户端日志。", "写一份如何排查用户日志的说明。",
    "核对“请调查用户 sample@example.test 当天日志”这句话的译文。", "检查用户日志格式是否符合下面的模板。",
    "Review the attached client logs.", "Write a guide for investigating application logs.",
    "Inspect the following logs for this user.", "Check the application logs dashboard design.",
  ]) assert.equal(readsLocalRecords(source),false,source);
});

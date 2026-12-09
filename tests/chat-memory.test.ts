import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "../apps/api/src/server.ts";
import { post } from "../apps/api/src/main-messages.ts";
import type { Intent } from "../apps/api/src/main-model.ts";

const key = () => crypto.randomUUID();
const work = (text: string, project: string): Intent => ({
  type: "work",
  text,
  project,
  target: "",
  at: "",
  cadence: "once",
  notify: "always",
});
async function fixture(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "continuum-memory-")));
  const open = () => createServer({ home, worker: false, seed: false });
  let api = await open();
  t.after(async () => {
    await api.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const request = async (
    path: string,
    body?: object,
    method?: "POST" | "PATCH" | "DELETE",
  ) => {
    const response = await api.app.inject({
      url: "/api/v1" + path,
      method: method ?? (body ? "POST" : "GET"),
      headers: { "x-continuum-token": api.token },
      payload: body,
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  };
  return {
    get api() {
      return api;
    },
    request,
    project: (name: string) =>
      request("/workspaces", {
        name,
        path: mkdtempSync(join(home, "project-")),
      }),
    send: (text: string, extra: object = {}) =>
      request("/conversation/messages", { key: key(), text, ...extra }),
    async restart() {
      await api.app.close();
      api = await open();
    },
  };
}

test("A deferred memory survives restart, waits for a real choice and needs a confirmed review", async t => {
  const f = await fixture(t);
  const file = await f.project("Green Ledger");
  const scope = {op:"save", kind:"project", subject:"Orchid", cue:"invoices", value:""} as const;
  f.api.conversation.parseMemory = async () => scope;
  await f.send("Remember my project for Orchid invoices. I will give its name next.");
  const question = (await f.request("/conversation")).at(-1);
  assert.equal(question.kind, "question");
  assert.match(question.body, /Orchid.*invoices/);
  await f.restart();
  f.api.conversation.parseMemory = async () => assert.fail("Stored scope must survive restart");
  f.api.conversation.parseMemoryReply = async () => ({decision:"wait", name:""});
  await f.send("I am considering two folders.");
  assert.equal((await f.request("/conversation")).at(-1).kind, "question");
  const answer = {key:key(), text:"I choose Green Ledger."};
  await f.request("/conversation/messages", answer);
  const proposal = (await f.request("/conversation")).at(-1);
  assert.equal(proposal.kind, "memory");
  assert.deepEqual(await f.request("/memory"), []);
  await f.restart();
  await f.request("/conversation/messages", answer);
  await f.request("/conversation/memory/" + proposal.id, {apply:true});
  await f.request("/conversation/memory/" + proposal.id, {apply:true});
  const [record] = await f.request("/memory");
  assert.deepEqual([record.subject, record.cue, record.value, record.version], ["Orchid", "invoices", file.id, 1]);
  assert.deepEqual(await f.request("/goals"), []);
  const stale = await f.api.app.inject({method:"POST",url:"/api/v1/conversation/messages",
    headers:{"x-continuum-token":f.api.token},payload:{key:key(),text:"Green Ledger",replyTo:question.id}});
  assert.equal(stale.statusCode, 409);
});

test("An older picker for a memory request confirms only the memory, with identical button replays", async t => {
  const f = await fixture(t);
  const project = await f.project("West");
  f.api.conversation.parseMemory = async () => ({op:"ordinary", kind:"project", subject:"", cue:"", value:""});
  f.api.conversation.route = async () => [work("Check Orchid invoices", "?")];
  await f.send("Remember the project for Orchid invoices. Its name comes next.");
  const picker = (await f.request("/conversation")).at(-1);
  assert.equal(picker.kind, "project");
  await f.restart();
  f.api.conversation.parseMemory = async () => ({op:"save", kind:"project", subject:"Orchid", cue:"invoices", value:""});
  const select = () => f.request("/conversation/projects/" + picker.id, {kind:"select",workspaceId:project.id});
  const [one, two] = await Promise.all([select(), select()]);
  assert.equal(one.id, two.id);
  assert.equal((await f.request("/conversation")).filter((m: {kind:string}) => m.kind === "memory").length, 1);
  assert.deepEqual(await f.request("/memory"), []);
  assert.deepEqual(await f.request("/goals"), []);
});

test("A deferred rule preserves the named activity and leaves an unrelated commission independent", async t => {
  const f = await fixture(t);
  const selected = await f.project("日账");
  await f.project("西库");
  f.api.conversation.parseMemory = async () =>
    ({op:"save", kind:"project", subject:"雏菊", cue:"核对", value:""});
  await f.send("请记住雏菊的流水单通常在哪个项目核对，我下一条给项目名。");
  const first = (await f.request("/conversation")).at(-1);
  assert.match(first.body, /雏菊 · 流水单/);
  f.api.conversation.parseMemoryReply = async () => undefined;
  const unrelated = "另开一项委托，在西库项目清点纸票。";
  f.api.conversation.route = async () => [work(unrelated, "西库")];
  await f.send(unrelated, {replyTo:first.id});
  assert.equal((await f.request("/goals")).length, 1);
  assert.deepEqual(await f.request("/memory"), []);
  await f.send("日账", {replyTo:first.id});
  const review = (await f.request("/conversation")).at(-1);
  await f.request("/conversation/memory/" + review.id, {apply:true});
  const [stored] = await f.request("/memory");
  assert.deepEqual([stored.subject,stored.cue,stored.value], ["雏菊","流水单",selected.id]);
  assert.equal((await f.request("/goals")).length, 1);
});

test("Older text clarifications and cancellation respect the user's source and the current rule", async t => {
  const f = await fixture(t);
  const project = await f.project("Green");
  const plan = {op:"save",kind:"project",subject:"Orchid",cue:"invoices",value:""} as const;
  f.api.conversation.parseMemory = async () => plan;
  const source = post(f.api.db,"user","message","Remember the workspace for Orchid invoices.",[],"in:"+key());
  const ask = post(f.api.db,"assistant","ack","Which workspace?",[],"ack:"+source,source);
  await f.send("Never mind", {replyTo:ask});
  assert.deepEqual(await f.request("/memory"), []);
  const reopen = await f.api.app.inject({method:"POST",url:"/api/v1/conversation/messages",
    headers:{"x-continuum-token":f.api.token},payload:{key:key(),text:"Green",replyTo:ask}});
  assert.equal(reopen.statusCode, 409);
  await f.send("Remember the workspace for Orchid invoices, I will choose in my next reply.");
  const pending = (await f.request("/conversation")).at(-1);
  await f.request("/memory/" + key(), {kind:"project",subject:"Orchid",cue:"invoices",value:project.id,version:0});
  const changed = await f.api.app.inject({method:"POST",url:"/api/v1/conversation/messages",
    headers:{"x-continuum-token":f.api.token},payload:{key:key(),text:"Green",replyTo:pending.id}});
  assert.equal(changed.statusCode, 409);
  assert.equal((await f.request("/memory")).length, 1);
  assert.deepEqual(await f.request("/goals"), []);
});

test("A project answer survives restart; replay dispatches one job to the chosen folder", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  await f.project("Green");
  f.api.conversation.route = async () => [work("Inspect Orchid logs", "?")];
  await f.send("Inspect Orchid logs");
  const question = (await f.request("/conversation")).at(-1);
  assert.equal(question.kind, "project");
  assert.deepEqual(await f.request("/goals"), []);
  await f.restart();
  const confirm = () =>
    f.request("/conversation/projects/" + question.id, {
      kind: "select",
      workspaceId: blue.id,
    });
  assert.deepEqual(await confirm(), await confirm());
  const starts: string[] = [];
  f.api.s.adapters.codex.start = async (c) => {
    starts.push(c.workspace);
  };
  await f.api.worker.tick();
  assert.deepEqual(starts, [blue.path]);
  assert.equal((await f.request("/goals")).length, 1);
});

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aousAAAAASUVORK5CYII=",
  "base64",
);
async function upload(f: Awaited<ReturnType<typeof fixture>>) {
  const response = await f.api.app.inject({
    url: "/api/v1/conversation/images",
    method: "POST",
    headers: { "x-continuum-token": f.api.token, "content-type": "image/png" },
    payload: png,
  });
  assert.equal(response.statusCode, 200);
  return response.json().data.id;
}
test("A screenshot stays with its caption through project selection, restart and dispatch", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  f.api.conversation.route = async () => [work("Investigate the logs", "?")];
  const caption =
    "Trace the two jobs in the project logs; the image shows the total.";
  const image = await upload(f);
  const submission = { key: key(), images: [image] };
  await f.send(caption, submission);
  const question = (await f.request("/conversation")).at(-1);
  assert.equal(question.kind, "project");
  assert.deepEqual(await f.request("/goals"), []);
  await f.restart();
  await f.send(caption, submission);
  const confirm = () =>
    f.request("/conversation/projects/" + question.id, {
      kind: "select",
      workspaceId: blue.id,
    });
  await Promise.all([confirm(), confirm()]);
  const starts: { folder: string; images?: string[]; instruction: string }[] =
    [];
  f.api.s.adapters.codex.start = async (ctx) => {
    starts.push({
      folder: ctx.workspace,
      images: ctx.imageUrls,
      instruction: ctx.instruction,
    });
  };
  await f.api.worker.tick();
  assert.equal(starts.length, 1);
  assert.equal(starts[0].folder, blue.path);
  assert.deepEqual(starts[0].images, [
    "data:image/png;base64," + png.toString("base64"),
  ]);
  assert.ok(starts[0].instruction.includes(caption));
  const original = (await f.request("/conversation")).find(
    (m: { id: string }) => m.id === submission.key,
  );
  assert.deepEqual(original.images, [image]);
});

test("Explicit memories survive restart, accept a correction and stay forgotten after a stale write", async (t) => {
  const f = await fixture(t);
  const other = await fixture(t);
  const id = key();
  const path = "/memory/" + id;
  const first = {
    version: 0,
    kind: "preference",
    subject: "Orchid",
    cue: "report",
    value: "List totals first",
  };
  await f.request(path, first);
  await f.request(path, first);
  await f.restart();
  const [saved] = await f.request("/memory");
  assert.equal(saved.value, first.value);
  assert.equal(saved.version, 1);
  assert.equal(saved.source_message, null);
  assert.deepEqual(await other.request("/memory"), []);
  await f.request(path, {
    ...first,
    version: 1,
    value: "Lead with the evidence",
  });
  assert.equal((await f.request("/memory"))[0].version, 2);
  await assert.rejects(
    f.request(path, { ...first, version: 1, value: "Obsolete" }),
  );
  await f.request(path + "/forget", { version: 2 });
  await f.request(path + "/forget", { version: 2 });
  await f.restart();
  assert.deepEqual(await f.request("/memory"), []);
  await assert.rejects(f.request(path, first));
});

test("A remembered folder is suggested first, automatic only on opt-in; local evidence stays scoped", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  const green = await f.project("Green");
  const rule = {
    version: 0,
    kind: "project",
    subject: "Orchid",
    cue: "logs",
    value: blue.id,
  };
  await f.request("/memory/" + key(), rule);
  await f.request("/memory/" + key(), {
    ...rule,
    kind: "preference",
    value: "Present evidence before totals.",
  });
  const ask = async (text: string, hint = "?") => {
    f.api.conversation.route = async () => [
      { ...work(text, hint), subject: "Orchid" },
    ];
    await f.send(text);
    return (await f.request("/conversation")).at(-1);
  };
  assert.equal((await ask("Review Orchid logs")).project, "Blue");
  assert.deepEqual(await f.request("/goals"), []);
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  assert.equal((await ask("Inspect the Orchid logs today")).kind, "ack");
  const starts: { folder: string; instruction: string }[] = [];
  f.api.s.adapters.codex.start = async (c) => {
    starts.push({ folder: c.workspace, instruction: c.instruction });
    c.emit({ key: "end", type: "run.completed", title: "Done" });
  };
  await f.api.worker.tick();
  assert.equal(starts[0].folder, blue.path);
  assert.match(starts[0].instruction, /Present evidence before totals/);
  await ask("Use Green for Orchid logs today", "Green");
  await f.api.worker.tick();
  assert.equal(starts[1].folder, green.path);
  await f.restart();
  assert.equal((await ask("Orchid logs for Monday")).kind, "ack");
  assert.equal((await ask("Inspect Orchidium logs")).kind, "project");
  assert.equal((await ask("Inspect Iris logs")).kind, "project");
  await f.request("/workspaces/" + blue.id, { enabled: false }, "PATCH");
  assert.equal((await ask("Inspect Orchid logs tonight")).kind, "project");
  await f.request("/workspaces/" + blue.id, { enabled: true }, "PATCH");
  await f.request("/settings", { memoryMode: "off" }, "PATCH");
  assert.equal((await ask("Inspect Orchid logs again")).project, "?");
});

test("Generic workspace words can use a confirmed project, while a literally named workspace wins", async t => {
  const f = await fixture(t);
  const saved = await f.project("Archive"), literal = await f.project("项目");
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  await f.request("/memory/" + key(), {kind:"project", subject:"水仙", cue:"日志", value:saved.id, version:0});
  for (const [request, hint, expected] of [
    ["调查水仙的日志。请在项目目录内读取 usage.log，然后报告总数。", "项目", saved.id],
    ["调查水仙的日志。在这个项目目录中读取本地文件。", "这个项目", saved.id],
    ["Investigate 水仙 日志. In the project folder, read the local file.", "project", saved.id],
    ["调查水仙的日志。在「项目」目录里读取日志。", "?", literal.id],
    ["调查水仙的日志。在项目目录内读文件。这次改用「项目」目录。", "项目", literal.id],
    ["调查水仙的日志。在项目目录内读取原件，这次的工作项目改用「项目」。", "项目", literal.id],
  ]) {
    f.api.conversation.route = async () => [{...work("Read the indicated file and report the total.", hint), subject:"水仙", projectEvidence:request}];
    await f.send(request);
    const last = (await f.request("/conversation")).at(-1);
    assert.equal(last.kind, "ack", last.body);
    assert.equal((await f.request("/goals/" + last.refs[0].id)).workspace_id, expected);
  }
  await f.request("/settings", {memoryMode:"off"}, "PATCH");
  const request = "调查水仙的日志。请在项目目录内读取 usage.log。";
  f.api.conversation.route = async () => [{...work(request, "项目"), subject:"水仙"}];
  await f.send(request);
  assert.equal((await f.request("/conversation")).at(-1).kind, "project");
});

test("Revocation, forgetting and unrelated memories are checked at actual dispatch", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  const rule = {
    kind: "project",
    subject: "水仙",
    cue: "日志",
    version: 0,
    value: blue.id,
  };
  await f.request("/memory/" + key(), rule);
  const note = "/memory/" + key();
  await f.request(note, {
    ...rule,
    kind: "fact",
    value: "secret-fixture-from-old-note",
  });
  const inputs: string[] = [];
  f.api.s.adapters.codex.start = async (c) => {
    inputs.push(c.instruction);
    c.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  let routed = "";
  f.api.conversation.route = async (input) => {
    routed = JSON.stringify(input);
    return [{ ...work(String(input.text), "?"), subject: "水仙" }];
  };
  await f.send("核对水仙今天的日志");
  await f.request(note + "/forget", { version: 1 });
  await f.request("/workspaces/" + blue.id, { enabled: false }, "PATCH");
  await f.api.worker.tick();
  assert.equal(inputs.length, 0);
  await f.request("/workspaces/" + blue.id, { enabled: true }, "PATCH");
  await f.api.worker.tick();
  assert.equal(inputs.length, 1);
  assert.ok(!inputs[0].includes("secret-fixture"));
  for (let i = 0; i < 8; i++)
    await f.request("/memory/" + key(), {
      ...rule,
      kind: "fact",
      value: "预算用例".repeat(80) + i,
    });
  await f.request("/memory/" + key(), {
    ...rule,
    subject: "银杏",
    kind: "fact",
    value: "unrelated-private-note",
  });
  await f.send("再核对水仙的日志");
  await f.api.worker.tick();
  assert.equal(inputs.length, 2);
  const start = inputs[1].indexOf("Saved context");
  assert.ok(start >= 0);
  assert.ok(Buffer.byteLength(inputs[1].slice(start)) <= 1200);
  assert.ok(!inputs[1].includes("unrelated-private-note"));
  assert.ok(
    !routed.includes("预算用例") && !routed.includes("unrelated-private-note"),
  );
  await f.send("核对水仙和银杏两边的日志");
  assert.equal((await f.request("/conversation")).at(-1).kind, "project");
  await f.project("Blue");
  await f.send("再查水仙的日志");
  assert.equal((await f.request("/conversation")).at(-1).kind, "project");
});

test("Chat proposals require an explicit decision, preserve provenance, and never replay forgotten content", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue"),
    green = await f.project("Green");
  const ordinary = () => Promise.resolve([work("Independent assignment", "")]);
  f.api.conversation.route = ordinary;
  const propose = async (
    text: string,
    value: string,
    op: "save" | "forget" = "save",
    replyTo?: string,
  ) => {
    f.api.conversation.parseMemory = async () => ({
      op,
      kind: "project",
      subject: replyTo ? "" : "Orchid",
      cue: replyTo ? "" : "logs",
      value,
    });
    await f.send(text, replyTo ? { replyTo } : {});
    const msg = (await f.request("/conversation")).at(-1);
    assert.equal(msg.kind, "memory");
    return msg;
  };
  const decide = (id: string, apply = true) =>
    f.request("/conversation/memory/" + id, { apply });
  const first = await propose("Remember: use Blue for Orchid logs", "Blue");
  assert.deepEqual(await f.request("/memory"), []);
  await f.restart();
  await Promise.all([decide(first.id), decide(first.id)]);
  const [saved] = await f.request("/memory");
  assert.equal(saved.value, blue.id);
  assert.equal(saved.source_message, first.reply_to);
  const correction = await propose("以后迁到 Green", "Green", "save", first.id);
  await decide(correction.id);
  assert.equal((await f.request("/memory"))[0].value, green.id);
  const forgotten = await propose("忘记这条", "", "forget", correction.id);
  await decide(forgotten.id);
  await decide(first.id);
  assert.deepEqual(await f.request("/memory"), []);
  assert.deepEqual(await f.request("/goals"), []);
});

test("A reply to a memory receipt cannot change an unrelated assignment when interpretation is uncertain", async (t) => {
  const f = await fixture(t);
  await f.project("Blue");
  f.api.conversation.parseMemory = async () => ({
    op: "save",
    kind: "project",
    subject: "Orchid",
    cue: "logs",
    value: "Blue",
  });
  await f.send("Remember Orchid logs use Blue");
  const pending = (await f.request("/conversation")).at(-1);
  const receipt = await f.request("/conversation/memory/" + pending.id, {
    apply: true,
  });
  f.api.conversation.route = async () => [work("Proofread notes", "")];
  await f.send("Proofread notes");
  f.api.conversation.route = async () => {
    throw Error("A memory reply reached ordinary work routing");
  };
  f.api.conversation.parseMemory = async (_text, _meter, linked) => {
    assert.deepEqual(linked, {
      subject: "Orchid",
      cue: "logs",
      kind: "project",
    });
    return { op: "ordinary", kind: "fact", subject: "", cue: "", value: "" };
  };
  await f.send("以后迁到另一个位置", { replyTo: receipt.id });
  assert.equal((await f.request("/conversation")).at(-1).kind, "question");
  assert.equal((await f.request("/goals")).length, 1);
  assert.equal((await f.request("/memory"))[0].version, 1);
});

test("Cancelled and stale proposals cannot write; an attachment can never authorize durable memory", async (t) => {
  const f = await fixture(t);
  f.api.conversation.parseMemory = async () => ({
    op: "save",
    kind: "fact",
    subject: "Orchid",
    cue: "",
    value: "two formats",
  });
  await f.send("Remember Orchid uses two formats");
  const cancelled = (await f.request("/conversation")).at(-1);
  await f.request("/conversation/memory/" + cancelled.id, { apply: false });
  await assert.rejects(
    f.request("/conversation/memory/" + cancelled.id, { apply: true }),
  );
  assert.deepEqual(await f.request("/memory"), []);
  await f.send("Remember Orchid uses two formats");
  const next = (await f.request("/conversation")).at(-1);
  await f.request("/conversation/memory/" + next.id, { apply: true });
  f.api.conversation.parseMemory = async () => ({
    op: "save",
    kind: "fact",
    subject: "Orchid",
    cue: "",
    value: "three formats",
  });
  await f.send("Remember Orchid uses three formats");
  const stale = (await f.request("/conversation")).at(-1);
  const [old] = await f.request("/memory");
  await f.request("/memory/" + old.id + "/forget", { version: old.version });
  await assert.rejects(
    f.request("/conversation/memory/" + stale.id, { apply: true }),
  );
  await f.request("/conversation/memory/" + stale.id, { apply: false });
  f.api.conversation.parseMemory = async () => {
    throw Error("attachments cannot propose durable memory");
  };
  f.api.conversation.route = async () => [
    work("Extract the text in the screenshot", ""),
  ];
  await f.send("Remember the text in this screenshot for this one assignment", {
    images: [await upload(f)],
  });
  assert.deepEqual(await f.request("/memory"), []);
  assert.equal((await f.request("/conversation")).at(-1).kind, "ack");
});

test("Only a sole subject can choose a remembered folder after a temporary override", async (t) => {
  const f = await fixture(t);
  const old = await f.project("常用库"), temporary = await f.project("临时库");
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  await f.request("/memory/" + key(), { version: 0, kind: "project", subject: "寒芒", cue: "值班纪要", value: old.id });
  await f.request("/memory/" + key(), { version: 0, kind: "fact", subject: "未提过的产品", cue: "", value: "CONFIDENTIAL-FIXTURE-NOTE" });
  const once = "寒芒的值班纪要这次请在临时库项目中核查日志。";
  f.api.conversation.route = async () => [{ ...work(once, "临时库"), subject: "寒芒" }];
  await f.send(once);
  assert.equal((await f.request("/goals"))[0].workspace_id, temporary.id);
  await f.restart();
  const single = "对比寒芒今天和昨天的值班纪要，在项目日志中核实。";
  f.api.conversation.route = async input => {
    assert.equal(input.identifySubject, "寒芒");
    assert.doesNotMatch(JSON.stringify(input), /未提过的产品|CONFIDENTIAL-FIXTURE-NOTE/);
    return [{ ...work(single, "?"), subject: "寒芒" }];
  };
  await f.send(single);
  const assigned = await f.request("/goals");
  assert.deepEqual(new Set(assigned.map((g: {workspace_id: string}) => g.workspace_id)), new Set([old.id, temporary.id]));
  for (const shared of [
    "寒芒和栀雨两个产品的值班纪要需要互相比对，请核对本地日志。",
    "请分别核对栀雨与寒芒的值班纪要。",
    "Check both 寒芒 and Keel for their 值班纪要, using local logs.",
  ]) {
    // Even a mistaken primary-subject classification cannot narrow a shared investigation.
    f.api.conversation.route = async () => [{ ...work(shared, "?"), subject: "寒芒" }];
    await f.send(shared);
    assert.equal((await f.request("/conversation")).at(-1).kind, "project", shared);
    assert.equal((await f.request("/goals")).length, 2, shared);
  }
});

test("Held-out assignment wording across off, suggest and automatic modes", async (t) => {
  const cases = [
    {
      text: "Investigate the missing Orchid logs from Monday",
      subject: "Orchid",
      match: true,
    },
    {
      text: "Summarize yesterday’s logs from ORCHID",
      subject: "ORCHID",
      match: true,
    },
    {
      text: "Compare two entries in the Orchid logs",
      subject: "Orchid",
      match: true,
    },
    {
      text: "Investigate Iris logs; use the title from the Orchid logs example",
      subject: "Iris",
      match: false,
    },
    {
      text: "Find where the sample string 'Orchid logs' occurs",
      subject: "Orchid",
      match: false,
    },
    {
      text: "请在现有代码项目的测试文件里定位示例字符串“Orchid logs”，给出文件名。",
      subject: "Orchid",
      match: false,
    },
    {
      text: "Inspect Orchidium logs for the error",
      subject: "Orchidium",
      match: false,
    },
    {
      text: "Check Iris and Orchid logs side by side",
      subject: "",
      match: false,
    },
    { text: "Review Orchid release notes", subject: "Orchid", match: false },
  ];
  for (const mode of ["off", "suggest", "automatic"]) {
    const f = await fixture(t);
    const blue = await f.project("Blue");
    await f.request("/settings", { memoryMode: mode }, "PATCH");
    await f.request("/memory/" + key(), {
      version: 0,
      subject: "Orchid",
      cue: "logs",
      kind: "project",
      value: blue.id,
    });
    let launches = 0,
      suggestions = 0;
    for (const sample of cases) {
      f.api.conversation.route = async () => [
        { ...work(sample.text, "?"), subject: sample.subject },
      ];
      await f.send(sample.text);
      const reply = (await f.request("/conversation")).at(-1);
      if (reply.kind === "ack") launches++;
      if (reply.project === "Blue") suggestions++;
      assert.equal(
        reply.kind,
        sample.match && mode === "automatic" ? "ack" : "project",
        mode + " / " + sample.text,
      );
      if (reply.kind === "project")
        assert.equal(
          reply.project,
          sample.match && mode === "suggest" ? "Blue" : "?",
        );
    }
    const assigned = await f.request("/goals");
    assert.equal(assigned.length, launches);
    assert.ok(
      assigned.every(
        (g: { workspace_id: string }) => g.workspace_id === blue.id,
      ),
    );
    assert.equal(launches, mode === "automatic" ? 3 : 0);
    assert.equal(suggestions, mode === "suggest" ? 3 : 0);
  }
});
test("Across days the temporary folder lasts one assignment; correction survives restart and revocation stops dispatch", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2031-01-04T09:00:00Z"),
  });
  const f = await fixture(t),
    blue = await f.project("Blue"),
    green = await f.project("Green");
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  const model = () => {
    f.api.conversation.route = async (input) => {
      const text = String(input.text);
      return [
        {
          ...work(text, text.includes("Green") ? "Green" : "?"),
          subject: "Orchid",
        },
      ];
    };
  };
  const run = async (text: string, folder: string, images?: string[]) => {
    const starts: string[] = [];
    f.api.s.adapters.codex.start = async (c) => {
      starts.push(c.workspace);
      c.emit({ key: "done", type: "run.completed", title: "Done" });
    };
    await f.send(text, images ? { images } : {});
    await f.api.worker.tick();
    assert.deepEqual(starts, [folder]);
  };
  f.api.conversation.parseMemory = async () => ({
    op: "save",
    kind: "project",
    subject: "Orchid",
    cue: "logs",
    value: "Blue",
  });
  await f.send("Remember that Orchid logs are in Blue");
  const proposal = (await f.request("/conversation")).at(-1);
  const saved = await f.request("/conversation/memory/" + proposal.id, {
    apply: true,
  });
  t.mock.timers.setTime(new Date("2031-01-05T09:00:00Z").getTime());
  await f.restart();
  model();
  await run("Review the newest Orchid logs", blue.path, [await upload(f)]);
  await run("Use Green this time for Orchid logs", green.path);
  await run("Continue the daily review of Orchid logs", blue.path);
  await f.send("Switch to Green", { replyTo: saved.id });
  const correction = (await f.request("/conversation")).at(-1);
  const changed = await f.request("/conversation/memory/" + correction.id, {
    apply: true,
  });
  t.mock.timers.setTime(new Date("2031-01-07T09:00:00Z").getTime());
  await f.restart();
  model();
  await run("Inspect Orchid logs today", green.path);
  await f.request("/workspaces/" + green.id, { enabled: false }, "PATCH");
  await f.send("Inspect the latest Orchid logs");
  assert.equal((await f.request("/conversation")).at(-1).kind, "project");
  await f.send("Forget this memory", { replyTo: changed.id });
  await f.request(
    "/conversation/memory/" + (await f.request("/conversation")).at(-1).id,
    { apply: true },
  );
  assert.deepEqual(await f.request("/memory"), []);
  assert.equal((await f.request("/goals")).length, 4);
});

test("Personal reporting defaults apply only to this profile and never decide a folder", async (t) => {
  const f = await fixture(t),
    other = await fixture(t);
  await f.project("Blue");
  const pref = {
    kind: "preference",
    scope: "profile",
    subject: "",
    cue: "",
    value: "Lead with totals",
    version: 0,
  };
  await f.request("/memory/" + key(), pref);
  assert.deepEqual(await other.request("/memory"), []);
  await assert.rejects(
    f.request("/memory/" + key(), { ...pref, kind: "project" }),
  );
  await assert.rejects(
    f.request("/memory/" + key(), { ...pref, kind: "fact" }),
  );
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  const instructions: string[] = [];
  f.api.s.adapters.codex.start = async (ctx) => {
    instructions.push(ctx.instruction);
    ctx.emit({ key: "end", type: "run.completed", title: "Done" });
  };
  const ask = async (text: string, project: string, subject = "") => {
    f.api.conversation.route = async (input) => {
      if (!subject) assert.equal(input.identifySubject, undefined);
      return [{ ...work(text, project), subject }];
    };
    await f.send(text);
    await f.api.worker.tick();
  };
  await ask("Write a short independent report", "");
  assert.match(instructions[0], /Lead with totals/);
  await ask("Check the logs in my project", "?");
  assert.equal(instructions.length, 1);
  assert.equal((await f.request("/conversation")).at(-1).kind, "project");
  await f.request("/memory/" + key(), {
    ...pref,
    scope: "subject",
    subject: "Orchid",
    value: "Lead with dates",
  });
  await ask("Write an Orchid report", "", "Orchid");
  assert.match(instructions[1], /Lead with dates/);
  assert.ok(!instructions[1].includes("Lead with totals"));
  await f.request("/settings", { memoryMode: "off" }, "PATCH");
  await ask("Write a separate note", "");
  assert.ok(!instructions[2].includes("Lead with totals"));
});

test("Chat confirms the reach of a personal default and keeps a named subject scoped", async (t) => {
  const f = await fixture(t);
  const save = async (text: string, subject: string) => {
    f.api.conversation.parseMemory = async () => ({
      op: "save",
      kind: "preference",
      subject,
      cue: "",
      value: "先列结论",
    });
    await f.send(text);
    const proposal = (await f.request("/conversation")).at(-1);
    assert.equal(proposal.kind, "memory");
    const reach = subject
      ? /水仙/
      : /此工作台的所有委托|All assignments in this profile/;
    assert.match(proposal.body, reach);
    await f.request("/conversation/memory/" + proposal.id, { apply: true });
    const saved = (await f.request("/conversation")).at(-1);
    assert.equal(saved.kind, "memory-receipt");
    assert.match(saved.body, reach);
    return saved.id;
  };
  const id = await save("记住：所有委托的汇报先列结论", "");
  await save("记住：水仙的所有报告先列结论", "水仙");
  await f.restart();
  const rows = await f.request("/memory");
  assert.deepEqual(rows.map((r: { scope: string }) => r.scope).sort(), [
    "profile",
    "subject",
  ]);
  await f.send("忘记这条", { replyTo: id });
  const proposal = (await f.request("/conversation")).at(-1);
  await f.request("/conversation/memory/" + proposal.id, { apply: true });
  assert.deepEqual(
    (await f.request("/memory")).map((r: { subject: string }) => r.subject),
    ["水仙"],
  );
});

type ChatFixture = Awaited<ReturnType<typeof fixture>>;
async function chooseFor(
  f: ChatFixture,
  destination: string | null,
  text = "Inspect Orchid logs",
  subject = "Orchid",
  activity = "logs",
  hint = "?",
) {
  f.api.conversation.route = async (input) => [
    {
      ...work(text, hint),
      subject,
      ...(input.observeProjectChoice ? { activity } : {}),
    },
  ];
  await f.send(text);
  const question = (await f.request("/conversation")).at(-1);
  assert.equal(question.kind, "project");
  const url = "/conversation/projects/" + question.id;
  const choice = destination
    ? { kind: "select", workspaceId: destination }
    : { kind: "independent" };
  const result = await f.request(url, choice);
  assert.deepEqual(await f.request(url, choice), result);
  return result.id;
}
const offers = async (f: ChatFixture) =>
  (await f.request("/conversation")).filter((m: { origin: string }) =>
    m.origin.startsWith("project-memory-suggestion:"),
  );
test("A project suggestion traces its three choices and a correction survives an automatic dispatch", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue"), green = await f.project("Green");
  const examples = [1, 2, 3].map(n => "Inspect Orchid logs for batch " + n);
  await chooseFor(f, blue.id, "Inspect Orchid logs for a previous batch");
  await chooseFor(f, green.id);
  for (const example of examples) await chooseFor(f, blue.id, example);
  const [offer] = await offers(f);
  await f.request("/conversation/memory/" + offer.id, {apply:true});
  const ask = async () => {
    const task = "Inspect fresh Orchid logs";
    f.api.conversation.route = async () => [{...work(task, "?"), subject:"Orchid"}];
    await f.send(task);
    return (await f.request("/conversation")).at(-1);
  };
  const card = await ask();
  assert.equal(card.project, "Blue");
  assert.equal(card.projectMemories?.length, 1, "explain the suggested project on its card");
  const [match] = card.projectMemories;
  assert.deepEqual([match.subject,match.cue,match.projectName], ["Orchid","logs","Blue"]);
  const path = "/conversation/project-memory/" + match.id;
  const detail = await f.request(path);
  assert.equal(detail.origin, "learned");
  assert.deepEqual(detail.sources.map((s: {text:string}) => s.text), examples);
  await f.request(path, {workspaceId:green.id});
  await f.request(path, {workspaceId:green.id});
  await f.restart();
  const old = (await f.request("/conversation")).find((m: {id:string}) => m.id === card.id);
  assert.deepEqual(old.projectMemories, card.projectMemories);
  assert.equal(old.project, "Green");
  assert.equal((await f.request(path)).current, false);
  await f.request("/conversation/projects/" + card.id, {kind:"cancel"});
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  const receipt = await ask();
  assert.equal(receipt.kind, "ack");
  assert.equal(receipt.projectMemories[0].projectName, "Green");
  const automatic = "/conversation/project-memory/" + receipt.projectMemories[0].id;
  assert.equal((await f.request(automatic)).origin, "correction");
  await f.request(automatic, {workspaceId:blue.id});
  assert.equal((await f.request("/goals"))[0].workspace_id, green.id);
  assert.equal((await ask()).projectMemories[0].projectName, "Blue");
});

test("Manually saved rules identify their source; stale cards cannot overwrite a later edit", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue"), green = await f.project("Green");
  const id = key(), rule = {kind:"project", subject:"Orchid", cue:"logs"};
  const save = (value:string,version:number) => f.request("/memory/" + id, {...rule,value,version});
  const ask = async () => {
    const text = "Inspect today's Orchid logs";
    f.api.conversation.route = async () => [{...work(text,"?"),subject:"Orchid"}];
    await f.send(text);
    return (await f.request("/conversation")).at(-1);
  };
  await save(blue.id,0);
  const card = await ask();
  const path = "/conversation/project-memory/" + card.projectMemories[0].id;
  assert.deepEqual(await f.request(path), {origin:"settings",current:true,currentRule:null,sources:[]});
  await save(green.id,1);
  for (const payload of [{workspaceId:blue.id},{forget:true}]) {
    const response = await f.api.app.inject({method:"POST",url:"/api/v1"+path,
      headers:{"x-continuum-token":f.api.token},payload});
    assert.equal(response.statusCode,409);
  }
  await f.request("/conversation/projects/" + card.id,{kind:"cancel"});
  const next = await ask();
  assert.equal(next.project,"Green");
  const forget = "/conversation/project-memory/" + next.projectMemories[0].id;
  await f.request(forget,{forget:true});
  await f.request(forget,{forget:true});
  assert.deepEqual(await f.request("/memory"),[]);
  const pending = (await f.request("/conversation")).find((m:{id:string}) => m.id === next.id);
  assert.equal(pending.project,"?");
  assert.equal(pending.projectMemories[0].projectName,"Green");
  await f.request("/conversation/projects/" + next.id,{kind:"cancel"});
  assert.deepEqual((await ask()).projectMemories,[]);
});

test("An upgraded learned rule links only to the selection the old database retained", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  for (let n=1; n<=3; n++) await chooseFor(f, blue.id, "Inspect Orchid logs for batch " + n);
  const [offer] = await offers(f);
  await f.request("/conversation/memory/" + offer.id,{apply:true});
  // Recreate the v43 schema, which stored counts and a final proposal reference.
  f.api.db.db.exec(`DROP TABLE project_memory_uses;
    ALTER TABLE project_choice_patterns DROP COLUMN choices;
    DELETE FROM schema_migrations WHERE version>=44;`);
  await f.restart();
  const text = "Review new Orchid logs";
  f.api.conversation.route = async () => [{...work(text,"?"),subject:"Orchid"}];
  await f.send(text);
  const card = (await f.request("/conversation")).at(-1);
  const detail = await f.request("/conversation/project-memory/" + card.projectMemories[0].id);
  assert.equal(detail.origin,"learned");
  assert.deepEqual(detail.sources.map((s:{text:string}) => s.text),["Inspect Orchid logs for batch 3"]);
});

test("A profile stamped v44 without project choice timestamps can open the manager and keep learning", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  const note = key();
  await f.request("/memory/" + note, {kind:"fact",subject:"Iris",cue:"",value:"Uses two ledgers",version:0});
  for (let i=0; i<3; i++) await chooseFor(f,blue.id);
  await chooseFor(f,blue.id,"Inspect Cedar logs","Cedar");
  await chooseFor(f,blue.id,"Inspect Maple logs","Maple");
  const [offer] = await offers(f);
  // Early installs had v27 recorded before its final table layout. A later
  // upgrade added choices, but old partial streaks can lack linked messages.
  f.api.db.db.exec(`UPDATE project_choice_patterns SET choices='[]' WHERE subject='Maple';
    ALTER TABLE project_choice_patterns DROP COLUMN last_choice;
    DELETE FROM schema_migrations WHERE version=45;`);
  await f.restart();
  const view = () => f.request("/memory/manager");
  const {saved,pending,learning} = await view();
  assert.equal(saved[0].id,note);
  assert.deepEqual(pending.map((p:{id:string}) => p.id),[offer.id]);
  assert.equal(pending[0].sources.length,3);
  assert.deepEqual(learning.map((p:{subject:string}) => p.subject),["Cedar"]);
  await f.request("/conversation/memory/"+offer.id,{apply:true});
  await chooseFor(f,blue.id,"Inspect Cedar logs","Cedar");
  await chooseFor(f,blue.id,"Inspect Maple logs","Maple");
  await f.restart();
  const after = await view();
  assert.equal(after.saved.length,2);
  assert.equal(after.learning.find((p:{subject:string}) => p.subject==="Cedar").selections,2);
  assert.equal(after.learning.find((p:{subject:string}) => p.subject==="Maple").selections,1);
});

test("Settings manages observations, proposed and saved memories, and shows the latest project decision", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  const overview = () => f.request("/memory/manager");
  assert.deepEqual(await overview(), {saved:[], pending:[], learning:[]});
  const examples = [1,2,3].map(n => "Inspect Orchid logs for batch " + n);
  await chooseFor(f,blue.id,examples[0]);
  assert.equal((await overview()).learning[0].selections,1);
  await chooseFor(f,blue.id,examples[1]);
  await chooseFor(f,blue.id,examples[2]);
  const {saved,pending,learning} = await overview();
  assert.deepEqual([saved.length,pending.length,learning.length],[0,1,0]);
  assert.deepEqual(pending[0].sources.map((s:{text:string}) => s.text),examples);
  await f.request("/conversation/memory/" + pending[0].id,{apply:true});
  await f.restart();
  const first = (await overview()).saved[0];
  assert.equal(first.origin,"learned");
  assert.equal(first.lastUse,null);
  assert.deepEqual(first.sources,pending[0].sources);
  const text = "Inspect the latest Orchid logs";
  f.api.conversation.route = async () => [{...work(text,"?"), subject:"Orchid"}];
  await f.send(text);
  const card = (await f.request("/conversation")).at(-1);
  assert.equal((await overview()).saved[0].lastUse.kind,"suggestion");
  await f.request("/conversation/projects/" + card.id,{kind:"cancel"});
  await f.request("/settings",{memoryMode:"automatic"},"PATCH");
  await f.send(text);
  const lastUse = (await overview()).saved[0].lastUse;
  assert.equal(lastUse.kind,"automatic");
  assert.match(lastUse.text,/Orchid/);
  await f.request("/memory/" + first.id + "/forget",{version:first.version});
  assert.deepEqual(await overview(),{saved:[],pending:[],learning:[]});
});

test("The manager distinguishes a manual chat proposal from automatically learned project choices", async t => {
  const f = await fixture(t);
  f.api.conversation.parseMemory = async () => ({op:"save",kind:"preference",subject:"Orchid",cue:"",value:"totals first"});
  await f.send("Remember that Orchid reports should put totals first.");
  const view = () => f.request("/memory/manager");
  const [proposal] = (await view()).pending;
  assert.deepEqual([proposal.origin,proposal.operation,proposal.kind],["chat","save","preference"]);
  await f.request("/conversation/memory/"+proposal.id,{apply:true});
  const [pref] = (await view()).saved;
  assert.equal(pref.origin,"chat");
  assert.match(pref.sources[0].text,/totals first/);
  await f.request("/memory/"+pref.id,{version:pref.version,kind:"preference",subject:"Orchid",cue:"",value:"two examples"});
  const [edited] = (await view()).saved;
  assert.equal(edited.origin,"settings");
  assert.deepEqual(edited.sources,[]);
});

test("Account investigations learn a scoped incident and reuse it only for that work", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue");
  await f.project("Green");
  const reading = {
    product:"", material:"日志", materialEvidence:"日志", component:"子代理",
    componentEvidence:"子代理", symptom:"中断", symptomEvidence:"被打断",
  };
  const ask = async (text: string, investigation: Intent["investigation"], legacySubject = "") => {
    f.api.conversation.route = async () => [{...work(text, "?"), subject:legacySubject, activity:"日志", investigation}];
    await f.send(text);
    return (await f.request("/conversation")).at(-1);
  };
  f.api.conversation.compareInvestigationCue = async (scope, candidates) => {
    assert.deepEqual(candidates, ["中断"]);
    assert.equal(scope.activityEvidence, "半路停止");
    return "中断";
  };
  for (const [i, account] of ["alpha", "beta", "gamma"].entries()) {
    const variant = i === 2 ? {...reading, symptom:"中途停止", symptomEvidence:"半路停止"} : reading;
    const question = await ask("分析 " + account + "@example.test 的日志，查子代理为什么" + variant.symptomEvidence, variant);
    assert.equal(question.project, "?");
    await f.request("/conversation/projects/" + question.id, {kind:"select", workspaceId:blue.id});
    assert.equal((await offers(f)).length, i === 2 ? 1 : 0);
  }
  const [proposal] = await offers(f);
  assert.deepEqual(await f.request("/memory"), []);
  await f.request("/conversation/memory/" + proposal.id, {apply:true});
  const [rule] = await f.request("/memory");
  assert.deepEqual([rule.subject,rule.cue,rule.value], ["子代理","中断",blue.id]);
  await f.restart();
  const variant = {...reading, componentEvidence:"子智能体", symptomEvidence:"突然停了"};
  const text = "核查 delta@example.test 的日志，子智能体为什么突然停了";
  const suggestion = await ask(text, variant);
  assert.equal(suggestion.project, "Blue");
  await f.request("/conversation/projects/" + suggestion.id, {kind:"cancel"});
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  assert.equal((await ask(text, variant)).kind, "ack");
  assert.equal((await f.request("/goals"))[0].workspace_id, blue.id);
  // A literal component + symptom in other work isn't an incident.
  assert.equal((await ask("请在项目里编写子代理中断的培训材料。", null, "子代理")).project, "?");
  await f.request("/memory/" + rule.id + "/forget", {version:rule.version});
  assert.equal((await ask(text, variant)).project, "?");
});

test("A saved activity routes account log investigations even when the router identifies the account as its subject", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue"), green = await f.project("Green");
  const rule = {kind:"project", subject:"分析用户日志", cue:"", version:0};
  const id = key();
  await f.request("/memory/" + id, {...rule, value:blue.id});
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  await f.restart();
  const replay = async (text: string, materialEvidence: string, subject = "person@example.test") => {
    f.api.conversation.route = async () => [{
      ...work(text, "?"), subject, activity:"日志",
      investigation:{product:"", material:"日志", materialEvidence, component:"", componentEvidence:"", symptom:"", symptomEvidence:""},
    }];
    await f.send(text);
    return (await f.request("/conversation")).at(-1);
  };
  const first = await replay("分析用户日志 person@example.test，排查模型没有交付结果的问题。", "日志");
  assert.equal(first.kind, "ack");
  assert.equal(first.projectMemories[0].projectName, blue.name);
  assert.equal((await f.request("/goals"))[0].workspace_id, blue.id);
  const override = "请在Green里分析用户日志，调查未完成的原因。";
  f.api.conversation.route = async () => [{...work(override, "Green"), projectEvidence:"请在Green里分析用户日志",
    subject:"日志"}];
  await f.send(override);
  assert.equal((await f.request("/goals"))[0].workspace_id, green.id);
  const changed = "核对另一位用户的运行记录";
  const second = await replay(changed + "，查找连接超时的原因。", "运行记录");
  assert.equal(second.projectMemories[0].projectName, blue.name);

  const ask = async (text: string, evidence: string) => {
    const card = await replay(text, evidence);
    assert.equal(card.kind, "project");
    assert.equal(card.project, "?");
    assert.deepEqual(card.projectMemories, []);
    await f.request("/conversation/projects/" + card.id, {kind:"cancel"});
  };
  const guide = await replay("在项目里写一份分析用户日志的教程。", "", rule.subject);
  assert.equal(guide.project, "?");
  assert.deepEqual(guide.projectMemories, []);
  await f.request("/conversation/projects/" + guide.id, {kind:"cancel"});
  await ask("在项目里找到示例字符串“分析用户日志”，返回文件名。", "用户日志");
  await ask("检查项目里的报销清单。", "日志");
  await ask("在项目里检查 person@example.test 的报销单。", "person@example.test");
  await f.request("/settings", {memoryMode:"suggest"}, "PATCH");
  const suggestion = await replay(changed, "运行记录");
  assert.equal(suggestion.project, blue.name);
  await f.request("/conversation/projects/" + suggestion.id, {kind:"cancel"});
  await f.request("/settings", {memoryMode:"off"}, "PATCH");
  await ask(changed, "运行记录");
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  const conflicting = key();
  await f.request("/memory/" + conflicting, {...rule, value:green.id});
  await ask(changed, "运行记录");
  await f.request("/memory/" + conflicting + "/forget", {version:1});
  await f.request("/memory/" + id, {...rule, cue:"权限", value:blue.id, version:1});
  await ask(changed, "运行记录");
  assert.equal((await f.request("/goals")).length, 3);
});

test("Investigation labels must come from the request and respect a named product and conflicting destinations", async t => {
  const f = await fixture(t);
  const blue = await f.project("Blue"), green = await f.project("Green");
  const reading = {product:"雾岛", material:"运行记录", materialEvidence:"运行记录", component:"队列",
    componentEvidence:"队列", symptom:"超时", symptomEvidence:"超时"};
  await f.request("/memory/" + key(), {kind:"project", subject:"雾岛", cue:"日志", value:blue.id, version:0});
  await f.request("/settings", {memoryMode:"automatic"}, "PATCH");
  const ask = async (text: string) => {
    f.api.conversation.route = async () => [{...work(text, "?"), subject:"雾岛", investigation:reading}];
    await f.send(text);
    return (await f.request("/conversation")).at(-1);
  };
  assert.equal((await ask("查雾岛用户的运行记录，核对队列超时。")).kind, "ack");
  assert.equal((await f.request("/goals"))[0].workspace_id, blue.id);
  for (const negative of ["查风铃的运行记录，核对队列超时。", "在项目里查示例字符串“雾岛的运行记录”。",
    "请比较雾岛和风铃两个产品的运行记录。"]) {
    const card = await ask(negative);
    assert.equal(card.project, "?", negative);
    await f.request("/conversation/projects/" + card.id, {kind:"cancel"});
  }
  await f.request("/memory/" + key(), {kind:"project", subject:"雾岛", cue:"运行记录", value:green.id, version:0});
  const conflict = await ask("查雾岛用户的运行记录，核对队列超时。");
  assert.equal(conflict.project, "?");
  await f.request("/conversation/projects/" + conflict.id, {kind:"cancel"});
  reading.material = "日志";
  assert.equal((await ask("查雾岛的运行记录，核对队列超时。")).project, "?");
  assert.equal((await f.request("/goals")).length, 1);
});


test("Repeated project choices learn the named work from the request when the router supplies only a storage label", async t => {
  const scenarios = [
    { subject: "云鹜", cue: "交班清单", generic: "项目文件", text: (n: number) => `请核对产品「云鹜」的交班清单，在项目文件中查验第${n}批。` },
    { subject: "Sedge", cue: "handover checklist", generic: "project files", text: (n: number) => `Inspect the handover checklist for product Sedge in the project files. Verify batch ${n}.` },
    { subject: "Marula", cue: "incident register", generic: "project files", text: (n: number) => `Audit Marula’s incident register using the project files for batch ${n}.` },
  ];
  for (const { subject, cue, generic, text } of scenarios) {
    const f = await fixture(t);
    const project = await f.project("Handovers");
    await chooseFor(f, project.id, text(1), subject, "");
    await f.restart();
    await chooseFor(f, project.id, text(2), subject, generic);
    assert.deepEqual(await offers(f), []);
    await chooseFor(f, project.id, text(3), subject, cue);
    const [offer] = await offers(f);
    assert.ok(offer?.body.includes(subject + " · " + cue), JSON.stringify(offer));
    assert.deepEqual(await f.request("/memory"), []);
    await f.request("/conversation/memory/" + offer.id, {apply:true});
    await f.restart();
    const [saved] = await f.request("/memory");
    assert.deepEqual([saved.subject,saved.cue,saved.value], [subject,cue,project.id]);
    assert.equal((await f.request("/goals")).length, 3);
  }
});

test("Generic storage, quoted examples and multiple products do not establish a routine", async t => {
  for (const [subject, cue, text] of [
    ["Sedge", "project files", "Inspect the project files for product Sedge."],
    ["Sedge", "handover checklist", "Search the project files for the quoted example “handover checklist for product Sedge”."],
    ["云鹜", "项目文件", "核对产品「云鹜」和「冬青」的交班清单，在项目文件中查验实际进度。"],
    ["Sedge", "", "Compare the handover checklist for product Sedge and product Quartz in the project files."],
    ["白禾", "", "查看用户「白禾」的个人账单，在项目文件中核实条目。"],
    ["Cedar", "logs", "Inspect the logs for cedar@example.test in the project files."],
    ["Cedar", "logs", "Inspect the logs in the project files under /exports/Cedar/batch."],
  ]) {
    const f = await fixture(t), project = await f.project("Records");
    for (let n = 0; n < 3; n++) await chooseFor(f, project.id, text, subject, cue);
    assert.deepEqual(await offers(f), [], text);
    assert.equal(f.api.db.must("SELECT count(*) n FROM project_choice_patterns").n, 0, text);
  }
});

test("A recoverable folder clarification can learn an explicitly named product without router labels", async t => {
  const f = await fixture(t), project = await f.project("West");
  const source = "核对产品「玉衡」的交班清册，按序列出差异。请让我选工作目录。";
  for (let n = 0; n < 3; n++) {
    f.api.conversation.route = async () => [{...work("这项核对要使用哪个工作目录？", ""), type:"clarify"}];
    f.api.conversation.parseProjectIntake = async text => work(text, "?");
    await f.send(source);
    const card = (await f.request("/conversation")).at(-1);
    assert.equal(card.kind, "project");
    await f.request("/conversation/projects/" + card.id, {kind:"select", workspaceId: project.id});
    if (n === 1) await f.restart();
  }
  const [offer] = await offers(f);
  assert.ok(offer?.body.includes("玉衡 · 交班清册"));
  assert.deepEqual(await f.request("/memory"), []);
});

test("A project file explicitly used as evidence remains a manual choice when the model omits the folder", async t => {
  const f = await fixture(t), folder = await f.project("Dispatch");
  const texts = [
    "核对产品「云鹜」的交班清单，在项目文件中查验第一批差异。",
    "查一查云鹜的交班清单，在项目文件里核对进度。",
    "翻一下产品“云鹜”的交班清单，拿项目里的文件核实交接记录。",
  ];
  for (const [i,text] of texts.entries())
    await chooseFor(f, folder.id, text, "云鹜", i === 2 ? "交接记录" : "交班清单", "");
  assert.equal((await offers(f)).length, 1);
  const english = "Inspect the packing slips for product Sedge in the project files.";
  await chooseFor(f, folder.id, english, "Sedge", "", "");
  const output = "Review the text supplied here and save a short result in the project files.";
  f.api.conversation.route = async () => [work(output, "")];
  await f.send(output);
  assert.equal((await f.request("/conversation")).at(-1).kind, "ack");
});

test("Three distinct manual project answers offer a memory without blocking work; only confirmation enables reuse", async (t) => {
  const f = await fixture(t),
    blue = await f.project("Blue");
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id, "Read the latest Orchid logs");
  assert.deepEqual(await offers(f), []);
  await f.restart();
  const source = await chooseFor(f, blue.id, "Review yesterday's Orchid logs");
  const [offer] = await offers(f);
  assert.equal(offer.reply_to, source);
  assert.match(offer.body, /Orchid · logs/);
  assert.ok(offer.body.includes(blue.path));
  assert.deepEqual(await f.request("/memory"), []);
  const starts: string[] = [];
  f.api.s.adapters.codex.start = async (c) => {
    starts.push(c.workspace);
    c.emit({ key: "done", type: "run.completed", title: "Done" });
  };
  for (let i = 0; i < 3; i++) await f.api.worker.tick();
  assert.deepEqual(starts, [blue.path, blue.path, blue.path]);
  await f.restart();
  const decision = () =>
    f.request("/conversation/memory/" + offer.id, { apply: true });
  assert.deepEqual(await decision(), await decision());
  const records = await f.request("/memory");
  assert.equal(records.length, 1);
  assert.equal(records[0].source_message, source);
  assert.equal(records[0].value, blue.id);
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  const text = "Check Orchid logs";
  f.api.conversation.route = async () => [
    { ...work(text, "?"), subject: "Orchid", activity: "logs" },
  ];
  await f.send(text);
  assert.equal((await f.request("/goals")).length, 4);
  assert.equal((await offers(f)).length, 1);
  const [last] = await f.request("/goals");
  assert.equal(last.workspace_id, blue.id);
  await f.request("/memory/" + records[0].id + "/forget", {
    version: records[0].version,
  });
  for (let i = 0; i < 3; i++) await chooseFor(f, blue.id);
  assert.equal((await offers(f)).length, 1);
  assert.deepEqual(await f.request("/memory"), []);
});

test("Project patterns separate activities, reset on other destinations, and remember a dismissal", async (t) => {
  const f = await fixture(t),
    blue = await f.project("Blue"),
    green = await f.project("Green");
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id, "Inspect Orchid tests", "Orchid", "tests");
  await chooseFor(f, blue.id, "Inspect Iris logs", "Iris", "logs");
  await chooseFor(f, green.id);
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id);
  await chooseFor(f, null);
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id);
  assert.deepEqual(await offers(f), []);
  await chooseFor(f, blue.id);
  const [offer] = await offers(f);
  await f.send("不用", { replyTo: offer.id });
  await f.restart();
  for (let i = 0; i < 3; i++) await chooseFor(f, blue.id);
  assert.equal((await offers(f)).length, 1);
  assert.deepEqual(await f.request("/memory"), []);
});

test("An activity alone can prompt; stale observations expire and a short yes confirms the latest offer", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2031-01-01T10:00:00Z"),
  });
  const f = await fixture(t),
    blue = await f.project("Blue");
  const choose = () => chooseFor(f, blue.id, "Review the logs", "logs", "logs");
  await choose();
  await choose();
  t.mock.timers.setTime(Date.parse("2031-02-11T10:00:00Z"));
  await choose();
  await choose();
  assert.deepEqual(await offers(f), []);
  await choose();
  const answer = { key: key(), text: "好" };
  await f.request("/conversation/messages", answer);
  await f.request("/conversation/messages", answer);
  const [record] = await f.request("/memory");
  assert.equal(record.subject, "logs");
  assert.equal(record.cue, "");
  assert.equal(record.value, blue.id);
  assert.equal((await f.request("/goals")).length, 5);
});

test("Off, temporary instructions and ungrounded activity cannot create a project suggestion", async (t) => {
  const f = await fixture(t),
    blue = await f.project("Blue");
  await f.request("/settings", { memoryMode: "off" }, "PATCH");
  for (let i = 0; i < 3; i++) await chooseFor(f, blue.id);
  await f.request("/settings", { memoryMode: "suggest" }, "PATCH");
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id, "Inspect Orchid logs just this time");
  await chooseFor(f, blue.id, "Review Orchid release notes", "Orchid", "logs");
  await chooseFor(f, blue.id, "Compare Orchid logs and Iris logs", "", "");
  assert.deepEqual(await offers(f), []);
  await chooseFor(f, blue.id);
  const [offer] = await offers(f);
  await f.request("/settings", { memoryMode: "off" }, "PATCH");
  await f.request("/conversation/memory/" + offer.id, { apply: true });
  assert.deepEqual(await f.request("/memory"), []);
  assert.ok((await offers(f))[0].resolvedBy);
});

test("A one-time project selection starts the requested job without counting toward a memory", async (t) => {
  const f = await fixture(t);
  const blue = await f.project("Blue, West"), gray = await f.project("Gray");
  const count = () => f.api.db.one("SELECT selections FROM project_choice_patterns WHERE workspace_id=?", blue.id)?.selections;
  await chooseFor(f, blue.id);
  await chooseFor(f, blue.id);
  await f.restart();
  await chooseFor(f, blue.id, "Inspect Orchid logs. Do not remember which folder I choose for this assignment.");
  assert.equal(count(), 2);
  await chooseFor(f, gray.id, "请检查 Orchid 的 logs。这一次的目录不要记住，也别当作我的偏好。");
  assert.equal(count(), 2);
  const request = "Inspect Orchid logs in the project files.";
  f.api.conversation.route = async () => [{...work(request, "?"), subject: "Orchid", activity: "logs"}];
  await f.send(request);
  const waiting = (await f.request("/conversation")).at(-1);
  assert.equal(waiting.kind, "project");
  const answer = {key: key(), text: "请用「Blue, West」。这次的选择请不要记住。", replyTo: waiting.id};
  await f.request("/conversation/messages", answer);
  await f.request("/conversation/messages", answer);
  assert.equal(count(), 2);
  assert.equal((await f.request("/goals")).length, 5);
  const dispatch = f.api.db.must("SELECT workspace_id FROM goals ORDER BY rowid DESC LIMIT 1");
  assert.equal(dispatch.workspace_id, blue.id);
  assert.deepEqual(await offers(f), []);
  assert.deepEqual(await f.request("/memory"), []);
  // Quoted report content is ordinary material and cannot opt out for the user.
  await chooseFor(f, blue.id, "Inspect Orchid logs for the phrase “do not remember this folder”.");
  assert.equal(count(), 3);
  assert.equal((await offers(f)).length, 1);
});

test("Only one enabled project and an explicit choice qualifier can answer the project question", async () => {
  const {declinesProjectLearning, projectReplyChoice} = await import("../apps/api/src/project-choices.ts");
  const blue = {id: "b", name: "Blue, West", enabled: 1};
  const gray = {id: "g", name: "Gray", enabled: 1};
  const projects = [blue, gray, {id: "d", name: "Closed", enabled: 0}];
  for (const text of ["Blue, West. Don't save this choice.", "这回别算我的偏好；选择 Blue, West。",
    "不要把我选的文件夹当成以后的习惯。用「Blue, West」。", "Use Blue, West just this once.",
    "这次用 Blue, West", "Use Blue, West, for this task only."]) {
    const choice = projectReplyChoice(text, projects);
    assert.equal(choice?.project.id, "b", text);
    assert.equal(choice.once, true);
  }
  assert.deepEqual(projectReplyChoice("Use Blue, West.", projects), {project: blue, once: false});
  for (const text of ["不要用 Gray。这次别记。", "用 Gray 或 Blue, West，这次别记。",
    "如果选 Gray，别记住。", "请解释“用 Gray，这次别记住”。", "Closed. Don't save this choice.",
    "Use Missing, just this once.", "Use Gray; delete the report.", "Use Gray. Don't save the report."])
    assert.equal(projectReplyChoice(text, projects), undefined, text);
  assert.equal(projectReplyChoice("Use Gray; don't remember it.", [...projects, {...gray, id: "other"}]), undefined);
  assert.equal(declinesProjectLearning("Inspect the project for batch 3.Do not remember which folder I choose for this assignment."), true);
  assert.equal(declinesProjectLearning("请核对今天的清单。这次选的目录不要记住。"), true);
  assert.equal(declinesProjectLearning("Find the text ‘do not remember this folder’ in the project."), false);
  assert.equal(declinesProjectLearning("请在项目日志里找“别记住这个目录”这条提示。"), false);
});

test("Choosing an alternative once preserves a confirmed association across restart", async (t) => {
  const f = await fixture(t), usual = await f.project("Usual"), other = await f.project("Other");
  const id = key();
  await f.request("/memory/" + id, {kind: "project", subject: "Orchid", cue: "logs", value: usual.id, version: 0});
  await f.request("/settings", {memoryMode: "suggest"}, "PATCH");
  const text = "Inspect Orchid logs in the project files.";
  f.api.conversation.route = async () => [{...work(text, "?"), subject: "Orchid", activity: "logs"}];
  await f.send(text);
  const waiting = (await f.request("/conversation")).at(-1);
  assert.equal(waiting.kind, "project");
  await f.restart();
  await f.send("Use Other. Please don't save this choice.", {replyTo: waiting.id});
  assert.equal(f.api.db.must("SELECT workspace_id FROM goals").workspace_id, other.id);
  const [saved] = await f.request("/memory");
  assert.deepEqual([saved.id, saved.value, saved.version], [id, usual.id, 1]);
  assert.deepEqual(f.api.db.all("SELECT * FROM project_choice_patterns"), []);
});

test("A pending suggestion cannot overwrite a later choice or a manually saved association", async (t) => {
  for (const change of ["other folder", "explicit memory", "revoked"]) {
    const f = await fixture(t),
      blue = await f.project("Blue"),
      green = await f.project("Green");
    for (let i = 0; i < 3; i++) await chooseFor(f, blue.id);
    const [offer] = await offers(f);
    if (change === "other folder") await chooseFor(f, green.id);
    if (change === "explicit memory")
      await f.request("/memory/" + key(), {
        kind: "project",
        subject: "Orchid",
        cue: "",
        value: green.id,
        version: 0,
      });
    if (change === "revoked")
      await f.request("/workspaces/" + blue.id, { enabled: false }, "PATCH");
    await f.request("/conversation/memory/" + offer.id, { apply: true });
    const records = await f.request("/memory");
    assert.equal(records.length, change === "explicit memory" ? 1 : 0);
    assert.ok(records.every((r: { value: string }) => r.value === green.id));
  }
});

test("An explicit unquoted project correction updates only the confirmed association and survives restart", async (t) => {
  const f = await fixture(t);
  const old = await f.project("桑葚档案");
  const next = await f.project("松果档案");
  const id = key();
  const rule = {
    kind: "project",
    subject: "荧桥",
    cue: "采样记录",
    version: 0,
    value: old.id,
  };
  await f.request("/memory/" + id, rule);
  await f.request("/memory/" + key(), { ...rule, cue: "报表" });
  await f.request("/settings", { memoryMode: "automatic" }, "PATCH");
  const correction = "以后荧桥的采样记录改用松果档案项目。";
  const requestKey = key();
  const rows = () =>
    f.request("/memory") as Promise<
      { id: string; value: string; version: number }[]
    >;
  f.api.conversation.parseMemory = async () =>
    assert.fail("A fully specified correction reached the model");
  f.api.conversation.route = async () =>
    assert.fail("A memory correction reached work routing");
  await f.send(correction, { key: requestKey });
  const proposal = (await f.request("/conversation")).at(-1);
  assert.equal(proposal.kind, "memory");
  assert.match(proposal.body, /松果档案/);
  await f.send(correction, { key: requestKey });
  assert.equal((await f.request("/conversation")).at(-1).id, proposal.id);
  assert.ok((await rows()).every((r) => r.value === old.id && r.version === 1));
  await f.request("/conversation/memory/" + proposal.id, { apply: false });
  assert.ok((await rows()).every((r) => r.value === old.id && r.version === 1));
  await f.send(correction);
  const pending = (await f.request("/conversation")).at(-1);
  await f.restart();
  await f.request("/conversation/memory/" + pending.id, { apply: true });
  await f.request("/conversation/memory/" + pending.id, { apply: true });
  await f.restart();
  const saved = await rows();
  assert.equal(saved.length, 2);
  assert.ok(
    saved.every((r) =>
      r.id === id
        ? r.value === next.id && r.version === 2
        : r.value === old.id && r.version === 1,
    ),
  );
  assert.deepEqual(await f.request("/goals"), []);
  const task = "查一下荧桥的采样记录，请到项目目录核对记录文件，列出两条异常。";
  f.api.conversation.route = async () => [
    { ...work(task, "?"), subject: "荧桥" },
  ];
  const starts: string[] = [];
  f.api.s.adapters.codex.start = async (c) => {
    starts.push(c.workspace);
  };
  await f.send(task);
  await f.api.worker.tick();
  assert.deepEqual(starts, [next.path]);
  assert.equal((await f.request("/goals")).length, 1);
});

test("A project correction requires one complete saved scope and one enabled destination", async (t) => {
  const f = await fixture(t);
  const old = await f.project("Previous");
  const next = await f.project("North");
  const sameSuffix = await f.project("North项目");
  const rule = {
    kind: "project",
    subject: "Orchid",
    cue: "logs",
    value: old.id,
    version: 0,
  };
  await f.request("/memory/" + key(), rule);
  await f.request("/memory/" + key(), { ...rule, cue: "weekly logs" });
  f.api.conversation.parseMemory = async () =>
    assert.fail("Uncertain project changes must not fabricate a memory");
  f.api.conversation.route = async () =>
    assert.fail("Uncertain project changes must not dispatch work");
  const check = async (text: string, kind: string) => {
    await f.send(text);
    const message = (await f.request("/conversation")).at(-1);
    assert.equal(message.kind, kind, text);
    return message;
  };
  for (const text of [
    "以后Orchid的logs改用North项目。", // The exact and suffix-stripped names are both enabled.
    "以后Orchid改用North。", // Activity missing.
    "以后Orchidium的logs改用North。", // Subject prefix.
    "以后Orchid的log改用North。", // Activity prefix.
    "以后Orchid的logs不要改用North。", // Explicit negation.
    "以后Orchid的logs改用Lost项目。", // Unknown destination.
    "以后Orchid和Iris的logs改用North。", // Mixed scope.
  ])
    await check(text, "question");
  const exact = await check("以后Orchid的logs改用「North项目」。", "memory");
  assert.ok(exact.body.includes(sameSuffix.path));
  await f.request("/conversation/memory/" + exact.id, { apply: false });
  const exactBase = await check(
    "From now on, switch logs for Orchid to North.",
    "memory",
  );
  assert.ok(exactBase.body.includes(next.path));
  await f.request("/workspaces/" + next.id, { enabled: false }, "PATCH");
  await assert.rejects(
    f.request("/conversation/memory/" + exactBase.id, { apply: true }),
  );
  await check("以后Orchid的logs改用North。", "question");
  await f.request("/memory/" + key(), rule);
  await check("以后Orchid的logs改用「North项目」。", "question");
  assert.deepEqual(await f.request("/goals"), []);
  assert.ok(
    (await f.request("/memory")).every(
      (r: { value: string; version: number }) =>
        r.value === old.id && r.version === 1,
    ),
  );
});

test("A one-time, mixed, or reporting instruction retains its ordinary interpretation", async (t) => {
  const f = await fixture(t);
  const p = await f.project("Blue");
  await f.request("/memory/" + key(), {
    kind: "project",
    subject: "Orchid",
    cue: "logs",
    value: p.id,
    version: 0,
  });
  const interpreted: string[] = [],
    routed: string[] = [];
  f.api.conversation.parseMemory = async (text) => {
    interpreted.push(text);
    return { op: "ordinary", kind: "fact", subject: "", cue: "", value: "" };
  };
  f.api.conversation.route = async ({ text }) => {
    routed.push(text);
    return [
      {
        type: "talk",
        text: "OK",
        project: "",
        target: "",
        at: "",
        cadence: "once",
        notify: "always",
      },
    ];
  };
  const texts = [
    "这次Orchid的logs改用Blue项目。",
    "以后Orchid的logs改用Blue项目，另外整理周报。",
    "以后周报改用表格。",
  ];
  for (const text of texts) await f.send(text);
  assert.deepEqual(interpreted, texts.slice(1));
  assert.equal(routed.length, 3);
  assert.deepEqual(await f.request("/goals"), []);
  assert.equal((await f.request("/memory"))[0].version, 1);
});

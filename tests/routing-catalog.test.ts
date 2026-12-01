import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { uid } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";
import type { Intent } from "../apps/api/src/main-model.ts";
import { timeline } from "../apps/api/src/main-conversation.ts";
import { namedLifecycleRequest, selectedAssignmentName } from "../apps/api/src/assignment-controls.ts";

test("A shared short name needs a selection before either assignment changes", async t => {
  const home = mkdtempSync(join(tmpdir(), "ct-shared-control-"));
  const open = () => createServer({ home, worker: false, seed: false });
  let api = await open();
  t.after(async () => { await api.app.close(); rmSync(home, { recursive: true, force: true }); });
  const spring = api.s.createCommission("鹤亭目录·春", uid(), undefined, false);
  const fall = api.s.createCommission("鹤亭目录·秋", uid(), undefined, false);
  const other = api.s.createCommission("山湖目录·秋", uid(), undefined, false);
  const guessed = async (): Promise<Intent[]> => [{
    type: "pause", target: spring.id, text: "", at: "", cadence: "once", notify: "always",
  }];
  api.conversation.route = guessed;
  await api.conversation.send({ key: uid(), text: "把鹤亭目录暂停。" });
  const question = timeline(api.db).at(-1)!;
  assert.equal(question.kind, "question");
  assert.match(question.body, /鹤亭目录·秋/);
  assert.equal(api.s.goal(spring.id).state, "active");
  assert.equal(api.s.goal(fall.id).state, "active");
  await api.app.close();
  api = await open();
  api.conversation.route = guessed;
  await api.conversation.send({ key: uid(), text: "山湖目录·秋", replyTo: question.id });
  assert.equal(timeline(api.db).at(-1)!.kind, "question");
  assert.deepEqual(timeline(api.db).at(-1)!.refs.map((r: {id: string}) => r.id).sort(), [spring.id, fall.id].sort());
  assert.equal(api.s.goal(other.id).state, "active");
  const answer = { key: uid(), text: "我说的秋那项。", replyTo: timeline(api.db).at(-1)!.id };
  await api.conversation.send(answer);
  await api.conversation.send(answer);
  assert.equal(api.s.goal(spring.id).state, "active");
  assert.equal(api.s.goal(fall.id).state, "paused");
  assert.deepEqual(timeline(api.db).at(-1)!.refs.map((r: {id: string}) => r.id), [fall.id]);
  await api.conversation.send({ key: uid(), text: "我指的是「鹤亭目录·春」。", replyTo: question.id });
  assert.equal(api.s.goal(spring.id).state, "active");
  assert.equal(api.s.goal(other.id).state, "active");
});

test("Selecting a shared name preserves the original rerun instructions and workload", async t => {
  const home = mkdtempSync(join(tmpdir(), "ct-rerun-choice-"));
  const open = () => createServer({home, seed: false, worker: false});
  let api = await open();
  t.after(async () => { await api.app.close(); rmSync(home, {recursive: true, force: true}); });
  const north = api.s.createCommission("Tide papers North", uid(), undefined, false);
  const south = api.s.createCommission("Tide papers South", uid(), undefined, false);
  const request = "Please rerun the Tide papers assignment and include tracking code TR-42.";
  api.conversation.route = async () => [{
    type: "clarify", target: north.id, targetMention: "Tide papers assignment",
    pendingOperation: "rerun", text: "Which one did you mean?", workload: "deep",
    at: "", cadence: "once", notify: "always",
  }];
  await api.conversation.send({key: uid(), text: request});
  const question = timeline(api.db).at(-1)!;
  assert.equal(question.kind, "question");
  assert.deepEqual(question.refs.map((r: {id: string}) => r.id).sort(), [north.id, south.id].sort());
  await api.app.close();
  api = await open();
  const selection = {key: uid(), text: "The South one please.", replyTo: question.id};
  await api.conversation.send(selection);
  await api.conversation.send(selection);
  const messages = api.db.all("SELECT goal_id,content,workload FROM user_messages");
  assert.deepEqual(messages.map(m => [m.goal_id, m.content, m.workload]), [[south.id, request, "deep"]]);
});

test("A complete command retains its literal name; quotations and conditionals remain conversation", () => {
  assert.deepEqual(namedLifecycleRequest("请暂停「夜班，乙组」这项委托。"), { type: "pause", name: "夜班，乙组" });
  assert.deepEqual(namedLifecycleRequest("Cancel the Tide chart task."), { type: "stop", name: "Tide chart" });
  assert.deepEqual(namedLifecycleRequest("把季风清册先暂停一下。"), { type: "pause", name: "季风清册" });
  for (const text of ["如果暂停季风清册会怎样？", "“暂停季风清册”", "请暂停“甲”。稍后撤回乙。", "Pause this one."]) {
    assert.equal(namedLifecycleRequest(text), undefined, text);
  }
  assert.equal(selectedAssignmentName("I meant “Tide chart, north”."), "Tide chart, north");
  assert.equal(selectedAssignmentName("The South one please."), "South");
  assert.equal(selectedAssignmentName("我说的晚班那项。"), "晚班");
});

test("Large histories keep explicit targets, reject ambiguous mutations and retain full status scope", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ct-goal-catalog-"));
  const api = await createServer({
    home: join(root, "data"),
    seed: false,
    worker: false,
  });
  t.after(async () => {
    await api.app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const call = async (
    method: "POST" | "GET" | "PATCH",
    path: string,
    payload?: Record<string, unknown>,
  ) => {
    const r = await api.app.inject({
      method,
      url: "/api/v1" + path,
      headers: { "x-continuum-token": api.token },
      payload,
    });
    assert.equal(r.statusCode, 200, r.body);
    return r.json().data;
  };
  const folder = join(root, "project");
  mkdirSync(folder);
  const workspace = await call("POST", "/workspaces", {
    path: folder,
    name: "Synthetic",
  });
  const add = (title: string) =>
    call("POST", "/goals", {
      title,
      description: title,
      criteria: ["Reviewed"],
      provider: "demo",
      workspaceId: workspace.id,
    });
  const state = (id: string, value: string) =>
    call("PATCH", "/goals/" + id, { state: value });
  const old = await add("Orchid index audit");
  const done = await add("Kestrel review notes");
  await state(done.id, "completed");
  const namesake = await add("Blue inventory");
  await state(namesake.id, "archived");
  for (let i = 0; i < 35; i++) await add("Routine delivery " + (1000 + i));
  const blue = await add("Blue inventory");
  const send = async (text: string, focus?: string) => {
    await call("POST", "/conversation/messages", { key: uid(), text, focus });
    return (await call("GET", "/conversation")).at(-1);
  };
  const act = (type: Intent["type"], target: string): Intent[] => [
    { type, target, text: "", at: "", cadence: "once", notify: "always" },
  ];
  const seen: string[][] = [];
  let route = act("pause", "index audit");
  api.conversation.route = async (input) => {
    assert.equal(input.limitedGoalCatalog, true);
    const directory = input.goals as { id: string; title: string }[];
    assert.ok(directory.length <= 12);
    seen.push(directory.map((g) => g.id));
    return route.map((a) => ({ ...a }));
  };
  await send("Pause the index audit, please.");
  assert.ok(seen.at(-1)!.includes(old.id));
  assert.equal((await call("GET", "/goals/" + old.id)).state, "paused");
  route = act("status", "Kestrel review notes");
  const status = await send(
    "Give me the current state of Kestrel review notes.",
  );
  assert.ok(seen.at(-1)!.includes(done.id));
  assert.deepEqual(
    status.refs.map((r: { id: string }) => r.id),
    [done.id],
  );

  // Even if the interpreter guesses a visible UUID, an older namesake matters.
  route = act("pause", blue.id);
  assert.equal((await send("Pause Blue inventory.")).kind, "question");
  assert.equal((await call("GET", "/goals/" + blue.id)).state, "active");
  route = act("pause", "Blue inventory");
  await send("Pause this Blue inventory.", blue.id);
  assert.equal((await call("GET", "/goals/" + blue.id)).state, "paused");
  assert.equal((await call("GET", "/goals/" + namesake.id)).state, "archived");

  const injected = await add("Unrelated target");
  route = act("pause", injected.id);
  assert.equal(
    (await send("Pause a missing station report.")).kind,
    "question",
  );
  assert.equal((await call("GET", "/goals/" + injected.id)).state, "active");

  api.conversation.route = async () => {
    await add(old.title);
    return act("resume", old.title);
  };
  assert.equal((await send("Resume Orchid index audit.")).kind, "question");
  assert.equal((await call("GET", "/goals/" + old.id)).state, "paused");
  const overview = await send("How is everything going?");
  assert.ok(overview.refs.length > 12);
});

test("Project hints stay bounded while the chooser and dispatch use the complete local directory", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ct-project-catalog-"));
  const api = await createServer({home: join(root, "data"), seed: false, worker: false});
  t.after(async () => {
    await api.app.close();
    rmSync(root, {recursive: true, force: true});
  });
  let size = 0;
  const project = (name: string) => {
    const folder = join(root, "project-" + ++size);
    mkdirSync(folder);
    return api.db.workspace(folder, name);
  };
  const owner = project("Amber North");
  project("Amber");
  project("Amberly");
  const disabled = project("Idle archive");
  api.db.run("UPDATE workspaces SET enabled=0 WHERE id=?", disabled.id);
  project("Shared desk");
  project("Shared desk");
  let hint = "", subject = "";
  const observed: {name: string; enabled: boolean}[][] = [];
  api.conversation.route = async input => {
    observed.push(input.projects as (typeof observed)[number]);
    return [{type: "work", text: input.text, target: "", project: hint, subject,
      at: "", cadence: "once", notify: "always"}];
  };
  async function send(text: string, name: string) {
    hint = name;
    await api.conversation.send({key: uid(), text});
    return timeline(api.db).at(-1)!;
  }
  for (const count of [10, 100, 500]) {
    while (size < count) project("Station " + size);
    const ack = await send("In the Amber North project, open the shift log.", "Amber North");
    assert.equal(ack.kind, "ack");
    assert.equal(api.s.goal(ack.refs[0].id).workspace_id, owner.id);
    const names = observed.at(-1)!.map(p => p.name);
    assert.ok(names.length <= 12);
    assert.ok(names.includes("Amber North"));
    if (count > 12) assert.ok(!names.includes("Amberly"));
    const independent = await send("Make a short checklist from these three lines.", "");
    assert.equal(independent.kind, "ack");
    assert.ok(!api.db.one("SELECT 1 FROM authorized_projects WHERE workspace_id=?",
      api.s.goal(independent.refs[0].id).workspace_id));
    if (count > 12) assert.deepEqual(observed.at(-1), []);
  }
  for (const folder of ["Shared desk", "Idle archive", "Unregistered place"]) {
    assert.equal((await send("Read the files in the " + folder + " project.", folder)).kind, "project");
    if (folder === "Idle archive") assert.deepEqual(observed.at(-1), [{name: folder, enabled: false}]);
  }
  const references = Array.from({length: 14}, (_, i) => "Station " + (100 + i));
  const beyondHints = await send("Look for references to " + references.join(", ") +
    " in the files of the Station 99 project.", "Station 99");
  assert.equal(observed.at(-1)!.length, 12);
  assert.ok(!observed.at(-1)!.some(p => p.name === "Station 99"));
  assert.equal(api.s.goal(beyondHints.refs[0].id).workspace_id,
    api.db.must("SELECT id FROM workspaces WHERE name='Station 99'").id);
  // A model hint can be shorter than the user's literal project name.
  const abbreviated = await send("In the Amber North project, check the logs.", "Amber");
  assert.equal(api.s.goal(abbreviated.refs[0].id).workspace_id, owner.id);
  for (const requested of ["Amberlyn", "Amber North Annex"]) {
    const question = await send("In the " + requested + " project, check the logs.", "Amber");
    assert.equal(question.kind, "project");
    assert.equal(question.project, requested);
  }
  const settings = (await api.app.inject("/api/v1/settings")).json().data;
  assert.equal(settings.workspaces.length, 500);
  const remembered = await api.app.inject({method: "POST", url: "/api/v1/memory/" + uid(),
    headers: {"x-continuum-token": api.token},
    payload: {kind: "project", subject: "Violet", cue: "", value: owner.id, version: 0}});
  assert.equal(remembered.statusCode, 200, remembered.body);
  const settingsChange = await api.app.inject({method: "PATCH", url: "/api/v1/settings",
    headers: {"x-continuum-token": api.token}, payload: {memoryMode: "automatic"}});
  assert.equal(settingsChange.statusCode, 200);
  subject = "Violet";
  const saved = await send("Read the Violet logs.", "?");
  assert.equal(saved.kind, "ack");
  assert.equal(api.s.goal(saved.refs[0].id).workspace_id, owner.id);
  assert.deepEqual(observed.at(-1), []);
});

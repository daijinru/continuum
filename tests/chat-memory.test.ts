import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "../apps/api/src/server.ts";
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
    f.api.conversation.route = async () => [work(text, hint)];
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
    return [work(String(input.text), "?")];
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

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { uid } from "../apps/api/src/db.ts";
import type { Context } from "../packages/agent-core/src/index.ts";

const profile = {
  name: "调研员",
  role: "调研",
  memory: "用表格",
  provider: "claude",
};
async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "ct-bots-"));
  const open = () => createServer({ home, seed: false, worker: false });
  let api = await open();
  const runs: Context[] = [];
  const install = () => {
    for (const provider of ["codex", "claude"])
      api.s.adapters[provider].start = async (c) => {
        runs.push(c);
        c.reference(c.thread || uid(), c.id);
        c.emit({ key: "start", type: "run.started", title: provider });
      };
  };
  install();
  t.after(async () => {
    await api.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  async function request(
    path: string,
    payload?: object,
    method?: "PATCH",
    expected = 200,
  ) {
    const r = await api.app.inject({
      url: "/api/v1" + path,
      method: method ?? (payload ? "POST" : "GET"),
      payload,
      headers: { "x-continuum-token": api.token },
    });
    assert.equal(r.statusCode, expected, r.body);
    return r.json().data;
  }
  return {
    get api() {
      return api;
    },
    runs,
    request,
    async restart() {
      await api.app.close();
      api = await open();
      install();
    },
  };
}
function finish(c: Context, title = "完成") {
  c.emit({ key: "reply", type: "agent.message", title });
  c.emit({ key: "done", type: "run.completed", title: "done" });
}

test("direct Bot chats isolate instructions, history and sessions across retries and restarts", async (t) => {
  const f = await fixture(t);
  const a = await f.request("/bots", profile);
  const b = await f.request("/bots", {
    ...profile,
    name: "Editor",
    role: "编辑",
    provider: "codex",
    memory: "英文",
  });
  await f.request("/bots", profile, undefined, 409);
  const send = (id: string, key = uid()) =>
    f.request("/bots/" + id + "/messages", { key, text: "帮我看看" });
  const key = uid();
  await send(a, key);
  await send(a, key);
  await send(b);
  await f.api.worker.tick();
  assert.equal(f.runs.length, 2);
  const [first, second] = f.runs;
  assert.notEqual(first.workspace, second.workspace);
  assert.match(first.instruction, /用表格/);
  assert.doesNotMatch(second.instruction, /用表格/);
  assert.equal(f.api.s.run(first.id).provider, "claude");
  assert.equal(f.api.s.run(second.id).provider, "codex");
  finish(first, "private one");
  finish(second, "private two");
  const thread = f.api.s.run(first.id).thread_id;
  await f.restart();
  assert.equal(
    (await f.request("/bots/" + a)).messages[0].reply,
    "private one",
  );
  assert.doesNotMatch(
    JSON.stringify(await f.request("/bots/" + b)),
    /private one/,
  );
  assert.deepEqual(await f.request("/goals"), []);
  assert.equal(f.api.db.all("SELECT * FROM main_messages").length, 0);
  await send(a);
  await f.api.worker.tick();
  assert.equal(f.runs[2].thread, thread);
  finish(f.runs[2]);
  await f.request("/bots/" + a, { ...profile, memory: "新的偏好" }, "PATCH");
  await send(a);
  await f.api.worker.tick();
  assert.ok(!f.runs[3].thread);
  assert.doesNotMatch(f.runs[3].instruction, /用表格/);
  assert.equal((await f.request("/bots/" + a)).messages.length, 3);
});

test("@Bot dispatch bypasses interpretation, keeps the owner across edits and delivers once", async (t) => {
  const f = await fixture(t);
  const id = await f.request("/bots", profile);
  const { conversation, worker, db, s } = f.api;
  conversation.route = async () => {
    throw Error("unexpected model call");
  };
  const msg = { key: uid(), text: "@调研员 总结反馈" };
  await conversation.send(msg);
  await conversation.send(msg);
  await f.request(
    "/bots/" + id,
    { ...profile, provider: "codex", memory: "新的偏好" },
    "PATCH",
  );
  await worker.tick();
  assert.equal(f.runs.length, 1);
  assert.match(f.runs[0].instruction, /用表格/);
  assert.equal(s.run(f.runs[0].id).provider, "claude");
  finish(f.runs[0]);
  const report = db.must("SELECT * FROM main_messages WHERE kind='result'");
  assert.equal(report.body, "完成");
  assert.equal((await f.request("/goals"))[0].botName, profile.name);
  assert.equal((await f.request("/bots/" + id)).messages.length, 0);
  assert.equal(db.all("SELECT * FROM main_messages").length, 3);
  const goal = s.run(f.runs[0].id).goal_id;
  await s.start(goal, uid(), "继续", true);
  assert.equal(f.runs[1].thread, s.run(f.runs[0].id).thread_id);
  await assert.rejects(
    conversation.send({ key: uid(), text: "@Nobody test" }),
    /Bot/,
  );
});

test("only opted-in Bot roles are offered to the interpreter, never notes", async (t) => {
  const f = await fixture(t);
  const id = await f.request("/bots", { ...profile, automatic: true });
  await f.request("/bots", { ...profile, name: "hidden" });
  let calls = 0;
  f.api.conversation.route = async (input) => {
    calls++;
    assert.deepEqual(input.bots, [
      { id, name: profile.name, role: profile.role },
    ]);
    return [
      {
        type: "work",
        target: "",
        text: "研究反馈",
        botId: id,
        cadence: "once",
        at: "",
        notify: "always",
      },
    ];
  };
  await f.api.conversation.send({ key: uid(), text: "研究反馈" });
  assert.equal(calls, 1);
  await f.api.worker.tick();
  assert.equal(f.api.s.run(f.runs[0].id).provider, "claude");
});

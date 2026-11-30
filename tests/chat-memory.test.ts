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

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { uid } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";
import type { Intent } from "../apps/api/src/main-model.ts";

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

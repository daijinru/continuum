import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { skillInstructions } from "../apps/api/src/bot-capabilities.ts";
import { createServer } from "../apps/api/src/server.ts";

const profile = { name: "Reviewer", role: "Review changes", provider: "codex" };
const audit = { name: "Audit", instructions: "Check totals", enabled: true };

async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "ct-skill-history-"));
  const open = () => createServer({ home, seed: false, worker: false });
  let api = await open();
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
    const response = await api.app.inject({
      url: "/api/v1" + path,
      method: method ?? (payload ? "POST" : "GET"),
      payload,
      headers: { "x-continuum-token": api.token },
    });
    assert.equal(response.statusCode, expected, response.body);
    return response.json().data;
  }
  return {
    request,
    history: (id: string) => request("/bots/" + id + "/skill-history"),
    instructions: (id: string) => skillInstructions(api.db, id),
    async restart() {
      await api.app.close();
      api = await open();
    },
  };
}

test("saved skill text survives restart and can be restored without reviving old permissions", async (t) => {
  const { request, history, instructions, restart } = await fixture(t);
  const id = await request("/bots", { ...profile, skills: [audit] });
  const path = "/bots/" + id;
  const copy = await request("/bots", { ...profile, name: "Other" });
  const restricted = { ...profile, access: { readOnly: true } };
  await request(path, { ...restricted, skills: [audit] }, "PATCH");
  assert.deepEqual(await history(id), []);
  const before = await request(path);
  const revised = { ...audit, name: "Ledger", instructions: "Check dates" };
  const extra = { name: "Report", instructions: "List gaps", enabled: true };
  const edit = { ...restricted, skills: [revised, extra] };
  await request(path, edit, "PATCH");
  await request(path, edit, "PATCH");
  await restart();
  const versions = await history(id);
  assert.equal(versions.length, 1);
  assert.ok(Number.isFinite(Date.parse(versions[0].savedAt)));
  assert.equal(versions[0].revision, before.capabilityRevision);
  assert.deepEqual(versions[0].skills, [audit]);
  assert.deepEqual(await history(copy), []);
  assert.doesNotMatch(instructions(id), /Check totals/);
  assert.doesNotMatch(JSON.stringify(await request(path)), /Check totals/);
  const current = await request(path);
  const restore = { ...profile, skills: [versions[0].skills[0], extra] };
  await request(
    path,
    { ...restore, capabilityRevision: before.capabilityRevision },
    "PATCH",
    409,
  );
  assert.deepEqual(await history(id), versions);
  assert.match(instructions(id), /Check dates/);
  await request(
    path,
    { ...restore, capabilityRevision: current.capabilityRevision },
    "PATCH",
  );
  assert.deepEqual((await history(id))[0].skills, [revised, extra]);
  assert.deepEqual((await request(path)).access, current.access);
  assert.match(instructions(id), /Check totals/);
  assert.match(instructions(id), /List gaps/);
  assert.doesNotMatch(instructions(id), /Check dates/);
});

test("library edits are recoverable as a private copy without reverting Main Bot or the library", async (t) => {
  const { request, history, instructions } = await fixture(t);
  const { name, instructions: text } = audit;
  const key = await request("/shared-skills", { name, instructions: text });
  const skill = { ...audit, shared: { id: key, revision: 1 } };
  const id = await request("/bots", { ...profile, skills: [skill] });
  const main = await request(
    "/main-bot",
    { role: "", provider: "codex", skills: [skill] },
    "PATCH",
  );
  const library = "/shared-skills/" + key;
  await request(
    library,
    { name, instructions: "Check quantities", revision: 1 },
    "PATCH",
  );
  const [previous] = await history(id);
  assert.deepEqual(previous.skills, [skill]);
  assert.deepEqual((await history(main.id))[0].skills, [skill]);
  const path = "/bots/" + id;
  const capabilityRevision = (await request(path)).capabilityRevision;
  const save = { ...profile, capabilityRevision };
  await request(path, { ...save, skills: previous.skills }, "PATCH", 409);
  const local = { ...previous.skills[0], shared: undefined };
  await request(path, { ...save, skills: [local] }, "PATCH");
  assert.deepEqual((await request(path)).skills, [audit]);
  assert.equal(
    (await request("/shared-skills"))[0].instructions,
    "Check quantities",
  );
  assert.match(instructions(main.id), /Check quantities/);
  await request(library + "/remove", { revision: 2 });
  assert.equal(
    (await history(main.id))[0].skills[0].instructions,
    "Check quantities",
  );
  assert.equal(instructions(main.id), "");
  assert.match(instructions(id), /Check totals/);
});

test("deleting the last skill archives it and only the last twenty nonempty snapshots remain per Bot", async (t) => {
  const { request, history } = await fixture(t);
  const id = await request("/bots", profile);
  const path = "/bots/" + id;
  for (let i = 0; i < 22; i++) {
    const skills = [{ ...audit, instructions: "Rule " + i }];
    await request(path, { ...profile, skills }, "PATCH");
  }
  await request(path, { ...profile, skills: [] }, "PATCH");
  const versions = await history(id);
  assert.equal(versions.length, 20);
  assert.equal(versions[0].skills[0].instructions, "Rule 21");
  assert.equal(versions.at(-1).skills[0].instructions, "Rule 2");
  await request(path, { ...profile, skills: [audit] }, "PATCH");
  assert.deepEqual(await history(id), versions);
});

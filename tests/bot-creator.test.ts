import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createServer } from "../apps/api/src/server.ts";
import { mainBot } from "../apps/api/src/main-bot.ts";
import { saveBot } from "../apps/api/src/bots.ts";
import { writeSkill } from "../apps/api/src/shared-skills.ts";
import { saveLimits } from "../apps/api/src/bot-budget.ts";

async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "ct-creator-"));
  const { app, creator, db, token } = await createServer({
    home,
    worker: false,
    seed: false,
  });
  t.after(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const prompts: string[] = [];
  let output: unknown;
  creator.generate = async (prompt, meter, validate) => {
    prompts.push(prompt);
    meter.begin({ model: "creator-test" }, "light");
    meter({ input: 9, output: 6, total: 15 });
    try {
      const response = validate(output);
      meter.end(true);
      return response;
    } catch (error) {
      meter.end(false);
      throw error;
    }
  };
  async function request(payload: object, code = 200) {
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/bot-creator/draft",
      payload,
      headers: { "x-continuum-token": token, "accept-language": "en" },
    });
    assert.equal(r.statusCode, code, r.body);
    return r.json().data;
  }
  return {
    app,
    request,
    db,
    prompts,
    respond: (value: unknown) => {
      output = value;
    },
  };
}
const input = { provider: "codex", message: "Check receipts" };
const draft = {
  name: "Auditor",
  avatar: "🔍",
  role: "Check receipts for duplicate IDs",
  skill: {
    name: "Compare",
    instructions: "List each ID found twice and its count.",
  },
  firstTask: "Check A, B, A. Show duplicates.",
  output: "reply",
};
const proposal = { reply: "Review this profile", choices: [], draft };

test("template snapshots expose only reusable content from a custom Bot", async (t) => {
  const { db, app, prompts } = await fixture(t);
  const shared = writeSkill(db, draft.skill);
  const id = saveBot(db, {
    name: draft.name,
    avatar: draft.avatar,
    role: draft.role,
    provider: "claude",
    automatic: true,
    privateNote: "secret private note",
    memory: "personal memory",
    dailyRuns: 7,
    skills: [
      { ...draft.skill, enabled: true, shared: { id: shared, revision: 1 } },
      { name: "Disabled", instructions: "Never copy this", enabled: false },
    ],
  });
  const template = (key: string) =>
    app.inject({ method: "GET", url: "/api/v1/bot-creator/templates/" + key });
  const response = await template(id);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().data, {
    name: "Auditor-2",
    role: draft.role,
    avatar: draft.avatar,
    skills: [draft.skill],
  });
  assert.equal((await template(mainBot(db).id)).statusCode, 404);
  assert.equal((await template("missing")).statusCode, 404);
  assert.deepEqual(prompts, []);
  assert.equal(db.all("SELECT * FROM bots").length, 2);
});

test("one clarification leads to a reusable, editable proposal without access to workspace content", async (t) => {
  const { db, prompts, respond, request } = await fixture(t);
  const id = mainBot(db).id;
  db.run(
    "UPDATE bots SET memory='internal-memory', role='internal-role' WHERE id=?",
    id,
  );
  const question = {
    reply: "What should it check?",
    choices: ["Receipts", "Invoices"],
    draft: null,
  };
  respond(question);
  const message = "A checker. Bearer test-token-do-not-use";
  assert.deepEqual(await request({ ...input, message }), question);
  const context = { request: message, question: question.reply };
  respond({ ...proposal, reply: "I already created this Bot." });
  assert.deepEqual(await request({ ...input, context }), {
    ...proposal,
    reply: "Your draft is ready. Review it before creating the Bot.",
  });
  const edited = { ...draft, name: "AuditTeam", role: "Check ferry receipts" };
  respond({ ...proposal, draft: edited });
  const next = await request({
    ...input,
    context: { draft: edited },
    message: "Preserve the new name.",
  });
  assert.equal(next.draft.name, "AuditTeam");
  assert.match(next.reply, /Draft updated/);
  assert.match(prompts[0], /Respond in English/);
  assert.match(prompts[1], /What should it check/);
  assert.match(prompts[2], /Check ferry receipts/);
  assert.match(prompts[2], /Preserve the new name/);
  assert.doesNotMatch(
    prompts.join("\n"),
    /internal-(?:memory|role)|test-token-do-not-use/,
  );
  assert.equal(db.all("SELECT * FROM bots").length, 1);
  assert.equal(db.all("SELECT * FROM agent_runs").length, 0);
  assert.equal(db.all("SELECT * FROM user_messages").length, 0);
  assert.equal(db.must("SELECT sum(total) tokens FROM model_calls").tokens, 45);
});

test("clarification previews describe deliverables but cannot carry settings or secrets", async (t) => {
  const { request, db, respond } = await fixture(t);
  const choice = { label: "Review", description: "List failures by severity." };
  const question = {
    reply: "What should it do?",
    draft: null,
    choices: [
      choice,
      { label: "Summarize", description: "Group notes by topic." },
    ],
  };
  respond(question);
  assert.deepEqual(await request(input), question);
  for (const invalid of [
    { ...choice, label: "a".repeat(49) },
    { ...choice, description: "x".repeat(161) },
    { ...choice, description: " " },
    { ...choice, description: "Bearer test-token-do-not-use" },
    { ...choice, provider: "codex" },
  ]) {
    respond({ ...question, choices: [invalid] });
    await request(input, 502);
  }
  respond({ ...question, choices: Array(4).fill(choice) });
  await request(input, 502);
  respond({ ...proposal, choices: [choice] });
  await request(input, 502);
  assert.equal(db.all("SELECT * FROM agent_runs").length, 0);
});

test("invalid input, stale executor or exhausted Main Bot budget cannot start generation", async (t) => {
  const { db, prompts, respond, request } = await fixture(t);
  respond(proposal);
  await request({ ...input, message: " " }, 422);
  await request({ ...input, message: "x".repeat(2001) }, 422);
  await request({ ...input, provider: "claude" }, 409);
  await request(
    { ...input, context: { draft: { ...draft, automatic: true } } },
    422,
  );
  assert.equal(prompts.length, 0);
  saveLimits(db, mainBot(db).id, 1, 0);
  await request(input);
  await request(input, 429);
  assert.equal(prompts.length, 1);
});

test("reject repeated questions, unsafe fields and unusable suggestions before showing a draft", async (t) => {
  const { db, respond, request } = await fixture(t);
  for (const patch of [
    { name: "bad name" },
    { access: { readOnly: false } },
    { provider: "claude" },
    { connectors: [] },
    { skill: { ...draft.skill, shared: { id: "x" } } },
    { firstTask: "" },
    { firstTask: "/daily 09:00 Send a report" },
    { role: "Bearer test-token-do-not-use" },
  ]) {
    respond({ ...proposal, draft: { ...draft, ...patch } });
    await request(input, 502);
  }
  respond({ reply: "Again?", choices: ["A", "B"], draft: null });
  await request(
    { ...input, context: { request: "Check", question: "Which?" } },
    502,
  );
  await request({ ...input, context: { draft } }, 502);
  assert.equal(
    db.all("SELECT * FROM model_calls WHERE outcome='succeeded'").length,
    0,
  );
  assert.equal(db.all("SELECT * FROM bots").length, 1);
});

test("resolve a conflicting name locally within the Bot name limit", async (t) => {
  const { request, db, prompts, respond } = await fixture(t);
  const name = "A".repeat(32);
  db.run(
    "UPDATE bots SET name=? WHERE id=?",
    name.toLowerCase(),
    mainBot(db).id,
  );
  respond({ ...proposal, draft: { ...draft, name } });
  const answer = await request(input);
  assert.equal(answer.draft.name, "A".repeat(30) + "-2");
  assert.ok(!prompts[0].includes(name.toLowerCase()));
  assert.equal(mainBot(db).name, name.toLowerCase());
});

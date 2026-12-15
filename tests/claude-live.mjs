// Opt-in. Calls the configured Claude service with generated data only.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";

// Simulate a desktop launch with no terminal-specific Anthropic overrides.
// Only the test process is affected. Keep CLAUDE_CONFIG_DIR intact.
if (process.argv.includes("--user-settings")) {
  for (const key of Object.keys(process.env))
    if (key.startsWith("ANTHROPIC_") || key === "CLAUDE_CODE_OAUTH_TOKEN")
      delete process.env[key];
}

const root = realpathSync(
  mkdtempSync(join(tmpdir(), "continuum-claude-live-")),
);
const server = await createServer({
  home: join(root, "data"),
  seed: false,
  worker: false,
});
async function request(path, payload) {
  const res = await server.app.inject({
    url: "/api/v1" + path,
    method: payload ? "POST" : "GET",
    payload,
    headers: { "x-continuum-token": server.token },
  });
  assert.equal(res.statusCode, 200, path);
  return res.json().data;
}
const marker = () => randomBytes(5).toString("hex");
try {
  const check = await request("/agent-connections/check", {
    provider: "claude",
  });
  console.log("Claude sign-in", check.ready);
  assert.ok(check.ready);
  const folders = ["alpha", "beta"].map((name) => {
    const path = join(root, name);
    mkdirSync(path);
    return { path, writable: false };
  });
  const notes = folders.map(({ path }) => {
    const value = marker();
    writeFileSync(join(path, "README.md"), value);
    return value;
  });
  const id = await request("/bots", {
    name: "Verifier",
    role: "简短回答用户的问题。",
    provider: "claude",
    folders,
  });
  const url = "/bots/" + id;
  async function turn(name, text, expected) {
    const key = randomUUID();
    await request(url + "/messages", { key, text });
    await server.worker.tick();
    const start = Date.now();
    while (
      !server.db.one("SELECT finished FROM agent_runs WHERE key=?", key)
        ?.finished
    ) {
      assert.ok(Date.now() - start < 90000, "Claude turn timed out");
      await wait(200);
    }
    const run = server.db.must("SELECT * FROM agent_runs WHERE key=?", key);
    const m = (await request(url)).messages.at(-1);
    console.log(name, {
      status: m.status,
      provider: m.provider,
      session: !!run.thread_id,
      ms: Date.now() - start,
      matched: expected.map((v) => m.reply?.includes(v)),
    });
    assert.equal(m.id, key);
    assert.equal(m.provider, "claude");
    assert.equal(m.status, "succeeded");
    assert.ok(
      expected.every((v) => m.reply?.includes(v)),
      "Expected verification codes missing from Bot reply",
    );
    return run.thread_id;
  }
  const word = marker();
  const session = await turn(
    "chat",
    "你好，请记住验证码 " + word + "，只回复这个验证码，不要使用工具。",
    [word],
  );
  assert.ok(session);
  const next = await turn(
    "resume + file task",
    "请回复上一条消息的验证码，并分别读取两个工作目录 alpha 和 beta 的 README.md，列出其中的两个验证码。不要修改任何文件。只输出这三个验证码。",
    [word, ...notes],
  );
  assert.equal(next, session);
  folders.forEach(({ path }, i) =>
    assert.equal(readFileSync(join(path, "README.md"), "utf8"), notes[i]),
  );
  console.log("PASS: same session, both read-only files verified");
} finally {
  await server.app.close();
  rmSync(root, { recursive: true, force: true });
}

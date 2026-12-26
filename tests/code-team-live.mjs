// Opt-in, two signed-in providers. No production project or credentials in assertions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { livePair } from "./live-pair.mjs";
import { createServer } from "../apps/api/src/server.ts";
import {
  checkEvidence,
  reviewDecision,
} from "../apps/api/src/team-verification.ts";

if (process.argv.includes("--user-settings")) {
  for (const key of Object.keys(process.env))
    if (key.startsWith("ANTHROPIC_") || key === "CLAUDE_CODE_OAUTH_TOKEN")
      delete process.env[key];
}

const command = ["node", "--test", "shipping.test.mjs"];
function fixture(limit) {
  const before =
    "export const shipping = subtotal => subtotal > " + limit + " ? 0 : 8;\n";
  const tests = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import {shipping} from "./shipping.mjs";',
    ...[-1, 0, 1].map(
      (delta) =>
        'test("subtotal ' +
        (limit + delta) +
        '",()=>assert.equal(shipping(' +
        (limit + delta) +
        ")," +
        (delta < 0 ? 8 : 0) +
        "));",
    ),
    "",
  ].join("\n");
  return { before, after: before.replace(" > ", " >= "), tests };
}
function writeFixture(path, source, tests) {
  writeFileSync(join(path, "shipping.mjs"), source);
  writeFileSync(join(path, "shipping.test.mjs"), tests);
}
function verify(source, tests, status) {
  // This independent check only executes known fixture bytes. Never run
  // arbitrary provider output on the host outside the project sandbox.
  const dir = mkdtempSync(join(tmpdir(), "ct-known-code-"));
  try {
    writeFixture(dir, source, tests);
    const r = spawnSync(process.execPath, command.slice(1), {
      cwd: dir,
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(r.status, status);
    assert.match(r.stdout, status ? /pass 2\b/ : /pass 3\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
async function exercise(writer) {
  const reviewer = writer === "claude" ? "codex" : "claude";
  const limit = randomInt(80, 280);
  const { before, after, tests } = fixture(limit);
  verify(before, tests, 1);
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ct-real-code-")));
  const path = join(home, "project");
  mkdirSync(path);
  writeFixture(path, before, tests);
  const { app, db, worker, token } = await createServer({
    home: join(home, "data"),
    seed: false,
    worker: false,
  });
  async function request(route, payload) {
    const res = await app.inject({
      url: "/api/v1" + route,
      method: payload ? "POST" : "GET",
      payload,
      headers: { "x-continuum-token": token },
    });
    assert.equal(
      res.statusCode,
      200,
      "Unexpected response for " + route.split("/")[1],
    );
    return res.json().data;
  }
  try {
    const ids = [];
    for (const [name, provider, role, readOnly] of [
      ["开发员", writer, "负责在项目中修复源码缺陷，只编辑指定文件。", false],
      [
        "验收员",
        reviewer,
        "独立只读代码审查，核对实际修改和预设的项目测试，明确评估验收。",
        true,
      ],
    ])
      ids.push(
        await request("/bots", {
          name,
          provider,
          role,
          automatic: true,
          folders: [{ path, writable: !readOnly }],
          access: { readOnly },
        }),
      );
    const workspaceId = db.workspace(path).id;
    const grant = await request("/workspaces/" + workspaceId + "/check", {
      argv: command,
      once: true,
    });
    const start = Date.now();
    await request("/conversation/messages", {
      key: randomUUID(),
      workspaceId,
      documentTeam: ids,
      documents: [
        {
          name: "policy.txt",
          text: "小计满 " + limit + " 元（含）免运费，未达门槛收 8 元。",
        },
      ],
      text: "请安排两人先后完成当前项目的代码修复和独立验收。开发员负责实际开发，查阅附件的运费规则和 shipping.test.mjs，仅替换 shipping.mjs 中一个错误比较运算符，保持其余字节不变。系统有预设验收测试，勿自行重复运行或改动测试。接着由验收员实际打开这两个文件，只读检查门槛上下和恰好等于时的结果，核对系统测试记录并在回复中明确门槛数值和验收结论。不要联网、提交或发布。\n对照文件：shipping.mjs\n对照文件：shipping.test.mjs",
    });
    const gate = db.one("SELECT * FROM team_verifications");
    assert.ok(
      gate?.developer && gate.reviewer,
      "Planner did not assign a developer and independent reviewer",
    );
    const { pair, result: receipt } = await livePair({
      db,
      worker,
      writer,
      start,
      timeout: 300000,
      receipt: () =>
        db.one(
          "SELECT kind FROM main_messages WHERE origin=?",
          "plan:" + gate.root,
        ),
    });
    assert.ok(pair.every((r) => r.workspace_id === workspaceId));
    for (const [file, expected] of [
      ["shipping.mjs", after],
      ["shipping.test.mjs", tests],
    ]) {
      const p = join(path, file);
      assert.ok(
        lstatSync(p).isFile() &&
          realpathSync(p) === p &&
          readFileSync(p, "utf8") === expected,
        "Unexpected change to " + file,
      );
    }
    verify(after, tests, 0);
    const initial = db.must(
      "SELECT files FROM project_comparisons WHERE root=?",
      gate.root,
    );
    assert.deepEqual(
      JSON.parse(initial.files).map((f) => f.path),
      ["shipping.mjs", "shipping.test.mjs"],
    );
    assert.doesNotMatch(initial.files, /export const|assert.equal/);
    const reply = db.must(
      "SELECT title FROM raw_events WHERE type='agent.message' AND run_id=? ORDER BY seq DESC LIMIT 1",
      pair[1].id,
    ).title;
    assert.ok(
      reply.includes(String(limit)),
      "Reviewer omitted the actual threshold",
    );
    const verdict = reviewDecision(reply).decision;
    const evidence = checkEvidence(
      db,
      pair[0].id,
      undefined,
      grant.id,
      gate.root,
    );
    const state = db.must(
      "SELECT state FROM team_verifications WHERE root=?",
      gate.root,
    ).state;
    console.log({
      writer,
      reviewer,
      models: pair.map((r) => r.model),
      before: 1,
      after: 0,
      managed: evidence.tested,
      verdict,
      state,
      receipt: receipt.kind,
      elapsedMs: Date.now() - start,
    });
    const baseline = db.one(
      `SELECT seq,json_extract(payload,'$.exitCode') code FROM raw_events WHERE run_id=? AND json_extract(payload,'$.baselineCheck')=1`,
      pair[0].id,
    );
    assert.equal(baseline?.code, 1);
    assert.ok(baseline.seq < evidence.lastChange);
    const checks = evidence.checks.filter((c) => c.requiredId === grant.id);
    assert.equal(checks.length, 1);
    assert.ok(checks[0].seq > evidence.lastChange && checks[0].exitCode === 0);
    assert.ok(evidence.tested);
    assert.equal(verdict, "通过");
    assert.equal(state, "passed");
    assert.equal(receipt.kind, "result");
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}
const selected = process.argv
  .slice(2)
  .filter((arg) => arg !== "--user-settings");
assert.ok(selected.every((arg) => ["codex", "claude"].includes(arg)));
for (const provider of selected.length
  ? new Set(selected)
  : ["codex", "claude"])
  await exercise(provider);

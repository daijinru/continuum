import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { botTasks } from "../apps/api/src/bot-tasks.ts";
import { saveBot } from "../apps/api/src/bots.ts";
import { Problem, uid } from "../apps/api/src/db.ts";
import {
  revokeProjectCheck,
  setProjectCheck,
} from "../apps/api/src/project-checks.ts";
import { createServer } from "../apps/api/src/server.ts";

const request =
  "修复金额计算。只修改 sample.mjs 里的运算符，保留排版。验收命令是 node --test sample.test.mjs 。";
const linked =
  "阅读 policy.mjs、service.mjs 和 sample.test.mjs。修复这两个源码文件，每个文件只替换一个错误的运算符或函数名，保留其余字符和排版。不得修改测试。验收命令是 node --test sample.test.mjs 。";
const work = {
  type: "work",
  text: "修复计算",
  at: "",
  target: "",
  cadence: "once",
  notify: "always",
} as const;

async function fixture(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ct-pinned-")));
  const path = mkdtempSync(join(home, "project-"));
  const env = process.env;
  process.env = { ...env, PATH: home };
  const { app, db, conversation } = await createServer({
    home,
    seed: false,
    worker: false,
  });
  t.after(async () => {
    process.env = env;
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const add = (name: string, writable: boolean) =>
    saveBot(db, {
      name,
      role: name,
      provider: writable ? "codex" : "claude",
      automatic: true,
      folders: [{ path, writable }],
      access: { readOnly: !writable },
    });
  const writer = add("开发", true);
  const reader = add("复核", false);
  const workspaceId = db.workspace(path).id;
  const { id } = setProjectCheck(db, workspaceId, {
    argv: ["node", "--test", "sample.test.mjs"],
    once: true,
  });
  const team = [
    { botId: writer, task: "修复", development: true, parallel: false },
    { botId: reader, task: "审查", readOnly: true, parallel: false },
  ];
  const send = (text = request) =>
    conversation.send({ key: uid(), workspaceId, text });
  return { db, conversation, team, send, workspaceId, id };
}

async function verifySoloCorrection(t: TestContext, text: string) {
  const { db, conversation, send, team, id } = await fixture(t);
  let calls = 0;
  conversation.route = async (input) => {
    assert.equal(input.requireProjectReview, true);
    assert.equal(input.text, text);
    assert.equal(db.one("SELECT 1 FROM goals"), undefined);
    if (++calls === 1) {
      assert.ok(!input.repairTeam);
      return [text === linked ? { ...work, botId: team[0].botId } : work];
    }
    assert.equal(input.repairTeam, true);
    return [{ ...work, text: "改成别的任务", team }];
  };
  await send(text);
  assert.equal(calls, 2);
  const gate = db.must(
    "SELECT * FROM team_verifications JOIN team_checks USING(root) JOIN bot_team_briefs USING(root)",
  );
  assert.equal(gate.request, text);
  assert.equal(gate.check_id, id);
  assert.deepEqual(
    botTasks(db, gate.root).map((r) => [
      r.task_key,
      r.name,
      r.stage,
      r.readOnly,
      r.reportOnly,
    ]),
    [
      [gate.developer, "开发", 0, 0, 0],
      [gate.reviewer, "复核", 1, 1, 0],
    ],
  );
}

test("a pinned fix repairs a solo plan once and preserves the exact request and check", (t) =>
  verifySoloCorrection(t, request));

test("a linked source repair keeps the selected developer and adds a real reviewer", (t) =>
  verifySoloCorrection(t, linked));

test("a linked source repair never starts after two solo plans", async (t) => {
  const { db, conversation, send, team } = await fixture(t);
  const corrections: boolean[] = [];
  conversation.route = async (input) => {
    assert.equal(input.text, linked);
    corrections.push(!!input.repairTeam);
    return [{ ...work, botId: team[0].botId }];
  };
  await assert.rejects(send(linked), { statusCode: 409 });
  assert.deepEqual(corrections, [false, true]);
  assert.equal(db.one("SELECT 1 FROM goals"), undefined);
  assert.equal(db.one("SELECT 1 FROM team_checks"), undefined);
});

for (const mode of ["report only", "revoked check"]) {
  test("a pinned fix queues nothing after " + mode, async (t) => {
    const { db, conversation, send, team, workspaceId, id } = await fixture(t);
    let calls = 0;
    conversation.route = async () => {
      calls++;
      if (mode === "revoked check") revokeProjectCheck(db, workspaceId, id);
      return [
        {
          ...work,
          team: [team[0], { ...team[1], reportOnly: mode === "report only" }],
        },
      ];
    };
    await assert.rejects(send(), Problem);
    assert.ok(calls > 0 && calls <= 2);
    assert.equal(db.one("SELECT 1 FROM goals"), undefined);
    assert.equal(db.one("SELECT 1 FROM team_checks"), undefined);
  });
}

for (const text of [
  "不要组队，" + request,
  "只读咨询，不要修改。如何修复 sample.mjs 的金额计算？验收命令是 node --test sample.test.mjs 。",
]) {
  test("a pinned check respects " + text, async (t) => {
    const { db, conversation, send } = await fixture(t);
    let calls = 0;
    conversation.route = async (input) => {
      calls++;
      assert.ok(!input.requireProjectReview);
      return [{ ...work, type: text.startsWith("只读") ? "talk" : "work" }];
    };
    await send(text);
    assert.equal(calls, 1);
    assert.equal(db.one("SELECT 1 FROM team_checks"), undefined);
    assert.equal(db.one("SELECT 1 FROM bot_tasks"), undefined);
  });
}

test("only a matching sandbox command with an actionable source change requests a review", async (t) => {
  const { db, workspaceId, id } = await fixture(t);
  const { pinnedReview } = await import("../apps/api/src/pinned-review.ts");
  const read = (text: string) => pinnedReview(db, workspaceId, text);
  assert.equal(
    read(
      "请修复 src/calculation.ts 中的计算错误。测试命令：node --test sample.test.mjs",
    ),
    id,
  );
  assert.equal(
    read(
      "Fix src/retry.ts to respect limits.\nTest command: node --test sample.test.mjs",
    ),
    id,
  );
  for (const text of [
    linked.replace("node --test sample.test.mjs", "node --test other.test.mjs"),
    "只读咨询，下述要求如何实现？" + linked,
    "以下是示例：\n" + linked,
    "请由开发单人完成。" + linked,
    "等我确认。" + linked,
    "仅讨论。" + linked,
    "“" + linked + "”",
    linked.replace("service.mjs", "policy.mjs"),
    linked.replace("service.mjs", "other.test.mjs"),
    linked.replace("service.mjs", "../service.mjs"),
    linked.replace("service.mjs", "secrets.mjs"),
    linked.replace("service.mjs", "service.csv"),
    linked.replace("sample.test.mjs", "wrong.test.mjs"),
    linked.replace("不得修改测试", "同步修改测试"),
    linked.replace("service.mjs", "service.mjs、helper.mjs"),
    linked.replace("这两个源码文件", "这三个源码文件"),
    request.replace("sample.mjs", "table.csv"),
    request.replace("sample.test.mjs", "other.test.mjs"),
    request.replace("sample.test.mjs", "sample.test.mjs && echo 1"),
    "先等我确认。" + request,
    "以下是示例：\n" + request,
    "只修改 sample.mjs 的说明。\n> 验收命令是 node --test sample.test.mjs",
    "先不要开始。" + request,
    "验收命令是 node --test sample.test.mjs。",
    "如果有时间再修改 sample.ts。验收命令是 node --test sample.test.mjs。",
  ])
    assert.equal(read(text), undefined, text);
});

test("a pinned edit does not reuse a consumed grant", async (t) => {
  const { db, conversation, team, send } = await fixture(t);
  let repair = false;
  conversation.route = async (input) => {
    if (!repair) return [{ ...work, team }];
    assert.equal(input.requireProjectReview, undefined);
    return [work];
  };
  await send();
  repair = true;
  await send();
  assert.equal(db.all("SELECT * FROM team_checks").length, 1);
});

for (const sourceEdit of [false, true]) {
  test(
    "ordinary work rules go directly to planning with project checks intact " +
      sourceEdit,
    async (t) => {
      const { db, conversation, send, team, id } = await fixture(t);
      const instruction = sourceEdit
        ? "每次会话先减去免费秒数，再按分钟计费。" +
          request.replace("只修改", "只替换")
        : "根据 jobs.csv 分派工单。只能依次往后排，不回填空档。提交 roster.json。";
      let memoryCalls = 0,
        plans = 0;
      conversation.parseMemory = async () => {
        memoryCalls++;
        return {
          op: "ordinary",
          kind: "project",
          subject: "",
          cue: "",
          value: "",
        };
      };
      conversation.route = async (input) => {
        plans++;
        assert.equal(input.text, instruction);
        assert.equal(!!input.requireProjectReview, sourceEdit);
        return sourceEdit
          ? [{ ...work, team }]
          : [{ ...work, text: instruction, botId: team[0].botId }];
      };
      await send(instruction);
      assert.equal(memoryCalls, 0);
      assert.equal(plans, 1);
      assert.equal(
        db.one("SELECT check_id FROM team_checks")?.check_id,
        sourceEdit ? id : undefined,
      );
      assert.equal(db.all("SELECT * FROM chat_memory_requests").length, 0);
    },
  );
}

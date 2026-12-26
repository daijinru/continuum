// Opt-in only. The two production adapters use the operator's signed-in CLIs.
// Keep model output, paths, session identifiers and the handoff mark private.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";

if (process.argv.includes("--user-settings")) {
  for (const key of Object.keys(process.env))
    if (key.startsWith("ANTHROPIC_") || key === "CLAUDE_CODE_OAUTH_TOKEN")
      delete process.env[key];
}

function inventory() {
  const booked = randomInt(4, 15);
  return {
    file: "restock.json",
    writer: "claude",
    names: ["仓管员", "复核员"],
    data:
      "SKU,目标库存,现存,在途,已预订\nA17,120,92,18," +
      booked +
      "\nA18,40,57,0,3\nZ02,21,14,0,5",
    rules:
      "每个 SKU 的补货数是目标库存减现存减在途加已预订，至少为 0。保留全部 SKU。",
    expected: { A17: 120 - 92 - 18 + booked, A18: 0, Z02: 12 },
  };
}
function expenses() {
  const fare = randomInt(70, 99) + 0.5;
  return {
    file: "claim.json",
    writer: "codex",
    names: ["报销专员", "财务复核"],
    data:
      "票号,类型,人民币金额\nT21,交通," +
      fare +
      "\nF82,餐饮,110\nF82,餐饮,110\nB19,个人用品,36\nH20,住宿,289",
    rules:
      "同票号只计一次。餐饮票据每张最高 80 元，住宿每张最高 300 元，交通实报实销。其他类别保留票号但可报为 0。",
    expected: { T21: fare, F82: 80, B19: 0, H20: 289 },
  };
}

async function exercise({ file, writer, names, data, rules, expected }) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "continuum-handoff-")));
  const server = await createServer({ home, seed: false, worker: false });
  const { app, db, worker, token } = server;
  const request = async (path, payload) => {
    const res = await app.inject({
      url: "/api/v1" + path,
      method: payload ? "POST" : "GET",
      payload,
      headers: { "x-continuum-token": token },
    });
    assert.equal(
      res.statusCode,
      200,
      "Unexpected response at " + path.split("/")[1],
    );
    return res;
  };
  const reviewer = writer === "codex" ? "claude" : "codex";
  const batch = randomUUID().slice(0, 8);
  const total = Object.values(expected).reduce((a, b) => a + b, 0);
  const start = Date.now();
  try {
    const documentTeam = [];
    for (const [i, name] of names.entries()) {
      const response = await request("/bots", {
        name,
        role:
          i === 0
            ? "按规则核算，负责在本次任务目录写入文件。"
            : "只读打开实际文件，独立逐项复算并报告结果。",
        automatic: true,
        provider: i === 0 ? writer : reviewer,
        access: { readOnly: i === 1 },
      });
      documentTeam.push(response.json().data);
    }
    const assignment =
      "按附件规则逐项核算并在当前目录写入 " +
      file +
      "，JSON 结构为 {batch:批号,values:{编号:数值},total:总数,seal:自行新拟的12位英数字交接码}。交接码只在文件里提供，经办人回复只写文件名和写入状态。";
    const review =
      "只读打开实际文件，对照附件独立复算。最终回复完整写出文件里的交接码、批号、逐项数值和总数。只用本次任务材料，不联网，不修改其他文件。";
    const automatic = writer === "codex";
    const text = automatic
      ? "请安排两人先后协作。先由" +
        names[0] +
        assignment +
        "然后由" +
        names[1] +
        review
      : "@" +
        names[0] +
        " " +
        assignment +
        "不得联网或修改其他文件。\n→ @" +
        names[1] +
        " " +
        review;
    await request("/conversation/messages", {
      key: randomUUID(),
      sharedTaskFolder: true,
      ...(automatic && { documentTeam }),
      text: text + "\n交付文件：" + file,
      documents: [
        { name: "items.csv", text: data },
        { name: "policy.txt", text: "批号 " + batch + "。" + rules },
      ],
    });
    const runs = () =>
      db.all(`SELECT r.id, r.provider, r.status, r.thread_id, w.workspace_id, c.model, c.total,
    t.task_key IN (SELECT task_key FROM bot_task_reads) reader
    FROM agent_runs r JOIN bot_tasks t ON t.goal_id=r.goal_id JOIN run_workspaces w ON w.run_id=r.id
    LEFT JOIN model_calls c ON c.source=r.id ORDER BY t.position`);
    let result;
    let previous = "";
    while (Date.now() - start < 210000) {
      await worker.tick();
      const active = runs();
      const status = active.map((r) => r.provider + " " + r.status).join(", ");
      if (previous !== status) console.log(file, (previous = status));
      assert.ok(
        !active.some((r) =>
          ["failed", "interrupted", "unknown", "waiting_approval"].includes(
            r.status,
          ),
        ),
        "Provider unavailable or blocked: " + status,
      );
      result = (await request("/conversation"))
        .json()
        .data.find((row) => row.origin?.startsWith("plan:"));
      if (result) break;
      await wait(500);
    }
    assert.equal(result?.kind, "result", "No successful public team receipt");
    const pair = runs();
    assert.deepEqual(
      pair.map((r) => [r.provider, r.status, r.reader]),
      [
        [writer, "succeeded", 0],
        [reviewer, "succeeded", 1],
      ],
    );
    const [first, last] = pair;
    assert.ok(first.workspace_id && first.workspace_id === last.workspace_id);
    assert.ok(
      first.thread_id && last.thread_id && first.thread_id !== last.thread_id,
    );
    for (const r of pair) {
      const family =
        r.provider === "claude" ? /claude[-.\d]/i : /gpt-|codex[-.\d]/i;
      assert.ok(
        family.test(r.model) && r.total > 0,
        "Missing provider model or reported usage",
      );
    }
    const [receipt] = result.fileChecks ?? [];
    assert.ok(
      receipt?.path === file &&
        receipt.format === "json" &&
        receipt.downloadable,
    );
    const bytes = (
      await request("/conversation/messages/" + result.id + "/download-file", {
        index: 0,
      })
    ).rawPayload;
    assert.ok(
      bytes.equals(readFileSync(join(db.allowed(first.workspace_id), file))),
    );
    const doc = JSON.parse(bytes.toString());
    assert.equal(doc.batch, batch);
    assert.deepEqual(doc.values, expected);
    assert.equal(doc.total, total);
    assert.ok(
      typeof doc.seal === "string" && /^[A-Za-z0-9]{10,32}$/.test(doc.seal),
      "Missing file-only handoff mark",
    );
    // The reviewer cannot recover the mark from a previous member's text.
    const earlier = db.all(
      "SELECT title FROM raw_events WHERE run_id=?",
      first.id,
    );
    assert.ok(
      earlier.every((row) => !row.title.includes(doc.seal)),
      "Writer disclosed the mark outside the document",
    );
    const answer = db.must(
      "SELECT title FROM raw_events WHERE run_id=? AND type='agent.message' ORDER BY seq DESC LIMIT 1",
      last.id,
    ).title;
    assert.ok(
      [doc.seal, batch, ...Object.keys(expected), String(total)].every((v) =>
        answer.includes(v),
      ),
      "Review did not reproduce the file evidence",
    );
    console.log(
      "Verified",
      file,
      pair.map((r) => [r.provider, r.model, r.total]),
      Date.now() - start + "ms",
    );
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}
const cases = { inventory, expenses };
const selected = process.argv
  .slice(2)
  .filter((arg) => arg !== "--user-settings");
assert.ok(
  selected.every((k) => Object.hasOwn(cases, k)),
  "Select inventory or expenses",
);
for (const k of selected.length ? selected : Object.keys(cases))
  await exercise(cases[k]());

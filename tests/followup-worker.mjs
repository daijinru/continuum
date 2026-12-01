// Opt-in live acceptance. All assignments and materials belong to this temporary profile.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";

for (const withFile of [false, true]) test(
  withFile ? "Live worker keeps the revised evidence and file instructions together after restart"
    : "Live worker delivers from local headings after the user revises the waiting assignment", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-live-revision-")));
  const project = join(root, "project");
  mkdirSync(project);
  const titles = ["潮汐日历", "林间电台"].map(
    (s) => s + "-" + randomUUID().slice(0, 8),
  );
  writeFileSync(join(project, "titles.txt"), titles.join("\n") + "\n");
  const open = () =>
    createServer({ home: join(root, "data"), seed: false, worker: false });
  let server = await open();
  t.after(async () => {
    await server.app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const api = async (path, payload) => {
    const res = await server.app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: { "x-continuum-token": server.token },
      payload,
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json().data;
  };
  const chat = (text, replyTo, key = randomUUID()) =>
    api("/conversation/messages", { key, text, replyTo });
  const last = async () => (await api("/conversation")).at(-1);
  const name = "合成简报项目";
  const projectRef = await api("/workspaces", { path: project, name });
  await chat(
    "请在合成简报项目里整理本地刊物，给两篇文章各写一句基于正文的摘要。titles.txt 是目录，如果只有标题，请先问我要文章正文。",
  );
  const intake = await last();
  if (intake.kind === "project")
    await api("/conversation/projects/" + intake.id, {
      kind: "select",
      workspaceId: projectRef.id,
    });
  const goals = await api("/goals");
  assert.equal(goals.length, 1, intake.body);
  const [goal] = goals;
  assert.equal(goal.workspace_id, projectRef.id);
  const runs = () => api("/goals/" + goal.id + "/runs");
  const complete = async (n) => {
    await server.worker.tick();
    const deadline = Date.now() + 120000;
    do {
      const all = await runs();
      if (all.length === n && all.every((r) => r.finished)) {
        assert.ok(
          all.every((r) => r.status === "succeeded"),
          JSON.stringify(all.map((r) => r.status)),
        );
        return all;
      }
      const pending = await api("/inbox?status=pending");
      assert.equal(
        pending.length,
        0,
        "Reading the authorized project should need no extra permission",
      );
      await delay(250);
    } while (Date.now() < deadline);
    assert.fail("Timed out waiting for " + n + " completed runs");
  };
  const [first] = await complete(1);
  const asked = await last();
  assert.equal(asked.kind, "question", asked.body);
  assert.match(asked.body, /正文/);
  assert.ok(first.thread_id);
  await server.app.close();
  server = await open();
  const footer = "签收-" + randomUUID();
  const revision = withFile
    ? "还是这次刊物推荐：正文不必找了，只按现有标题推荐这两篇。把两个完整标题写进项目内的推荐.txt，最后一行写 " + footer + "。在主会话也完整照录两个标题。"
    : "你看标题也行呀。只用目录里两个标题给我推荐，每个标题完整照录，再说一句从标题看哪里有趣。";
  const key = randomUUID();
  await chat(revision, undefined, key);
  const ack = await last();
  assert.equal(ack.kind, "ack", ack.body);
  await chat(revision, undefined, key);
  const finished = await complete(2);
  const next = finished.find((r) => r.id !== first.id);
  assert.equal(next.thread_id, first.thread_id);
  assert.notEqual(next.turn_id, first.turn_id);
  const delivery = await last();
  assert.equal(delivery.kind, "result", delivery.body);
  for (const title of titles)
    assert.ok(delivery.body.includes(title), delivery.body);
  if (withFile) {
    const written = readFileSync(join(project, "推荐.txt"), "utf8").trim();
    for (const title of titles) assert.ok(written.includes(title), written);
    assert.equal(written.split(/\r?\n/u).at(-1), footer);
    await server.app.close();
    server = await open();
    await server.worker.tick();
    assert.equal((await runs()).length, 2);
  }
  assert.equal((await api("/goals")).length, 1);
  assert.equal(
    (await api("/conversation")).filter(
      (m) => m.kind === "result" && m.origin === "run:" + next.id,
    ).length,
    1,
  );
});

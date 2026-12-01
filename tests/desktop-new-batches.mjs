// Opt-in packaged acceptance using two local projects, a confirmed rule and a real worker.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const binary = realpathSync(
  process.argv[2] ||
    resolve(
      "apps/desktop/dist/Continuum-darwin-" +
        process.arch +
        "/Continuum.app/Contents/MacOS/Continuum",
    ),
);
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-batches-")));
const desktop = liveDesktop(root, binary);
const { api } = desktop;
async function project(name) {
  const path = join(root, name);
  mkdirSync(path);
  const markers = {};
  for (const n of [7, 9]) {
    markers[n] = randomUUID();
    writeFileSync(join(path, "lot-" + n + ".txt"), markers[n] + "\n");
  }
  return { ...(await api("/workspaces", { name, path })), markers };
}
async function setMode(mode) {
  if ((await api("/settings")).memoryMode === mode) return;
  await desktop.page.goto(desktop.origin + "/#settings");
  const saved = desktop.page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      new URL(r.url()).pathname.endsWith("/settings"),
  );
  await desktop.page
    .getByRole("combobox", { name: "主会话如何使用记忆" })
    .selectOption(mode);
  assert.equal((await saved).status(), 200);
  await desktop.page.goto(desktop.origin + "/#chat");
}
const runs = (g) => api("/goals/" + g.id + "/runs");
const result = (marker) =>
  until(
    "读取到该批次对应项目中的随机编号",
    async () =>
      (await api("/conversation")).find(
        (m) => m.kind === "result" && m.body.includes(marker),
      ),
    180000,
  );
try {
  await desktop.launch();
  const usual = await project("星岛资料间");
  const once = await project("鹿湾资料间");
  await api("/memory/" + randomUUID(), {
    version: 0,
    kind: "project",
    subject: "羽梭",
    cue: "交班清单",
    value: usual.id,
  });
  await setMode("off");
  const first = await desktop.commission(
    once,
    "请调查产品「羽梭」的交班清单，从本地工程文件核对第7批。只需读取 lot-7.txt，把文件里唯一一行原样给我。",
  );
  await result(once.markers[7]);
  const [firstRun] = await runs(first);
  assert.ok(firstRun.thread_id);
  await desktop.quit(false);
  await desktop.launch();
  await setMode("automatic");
  const posted = desktop.page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/conversation/messages"),
    { timeout: 120000 },
  );
  await desktop.send(
    process.argv.includes("--next-batch")
      ? "核对羽梭的交班清单，在项目目录内读取下一个批次的记录。读取 lot-9.txt，把文件里唯一一行原样给我。"
      : "新一份交班清单到了。调查产品「羽梭」第9批，从本地工程文件核对差异。只需读取 lot-9.txt，把文件里唯一一行原样给我。",
  );
  const response = await posted;
  assert.equal(response.status(), 200);
  const replay = response.request().postDataJSON();
  const delivery = await result(usual.markers[9]);
  const goals = await api("/goals");
  assert.equal(goals.length, 2);
  const second = goals.find((g) => g.id !== first.id);
  assert.equal(second.workspace_id, usual.id);
  assert.ok(delivery.refs.some((r) => r.id === second.id));
  const [secondRun] = await runs(second);
  assert.ok(secondRun.thread_id);
  assert.notEqual(secondRun.thread_id, firstRun.thread_id);
  await desktop.quit(false);
  await desktop.launch();
  await api("/conversation/messages", replay);
  assert.equal((await runs(first)).length, 1);
  assert.equal((await runs(second)).length, 1);
  assert.equal(
    (await api("/conversation")).filter((m) => m.kind === "result").length,
    2,
  );
  assert.deepEqual(
    (await api("/memory")).map((m) => [m.subject, m.cue, m.value]),
    [["羽梭", "交班清单", usual.id]],
  );
  console.log(
    "Three launches. Memory off used the one-time project; a fresh batch used its confirmed project in a separate thread after restart. Each project delivered its own random value once.",
  );
} finally {
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}

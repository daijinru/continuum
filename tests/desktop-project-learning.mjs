// Opt-in, isolated packaged desktop test using real Codex for routing and work.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const bin = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-learn-project-")));
const desktop = liveDesktop(root, bin);
const { api } = desktop;
const card = id => desktop.page.locator('[data-message-id="' + id + '"]');
const offers = messages => messages.filter(m => m.origin?.startsWith("project-memory-suggestion:"));
const task = (name, kind, index) => `请核对产品「${name}」的${kind}，从本地文件 batch-${index}.txt 读取唯一一行，最终回复给我这行原文。`;
const responseFor = (method, path) => desktop.page.waitForResponse(r =>
  r.request().method() === method && new URL(r.url()).pathname.endsWith(path));

async function nextRequest(text) {
  const previous = new Set((await api("/conversation")).map(m => m.id));
  const sent = responseFor("POST", "/conversation/messages");
  await desktop.send(text);
  assert.equal((await sent).status(), 200);
  return until("主对话收到新的目录选择或接单回执", async () =>
    (await api("/conversation")).find(m => !previous.has(m.id) && (m.kind === "project" || m.kind === "ack")));
}

async function choose(message, project) {
  assert.equal(message.kind, "project");
  const group = card(message.id);
  await group.getByRole("combobox", { name: "这项委托使用的项目" }).selectOption(project.id);
  const response = responseFor("POST", "/conversation/projects/" + message.id);
  await group.getByRole("button", { name: "使用这个项目", exact: true }).click();
  assert.equal((await response).status(), 200);
}

try {
  await desktop.launch();
  const folders = [];
  for (const name of ["松湾货栈", "沙岸货栈"]) {
    const path = join(root, name);
    mkdirSync(path);
    const markers = Array.from({length: 4}, (_, n) => {
      const value = randomUUID();
      writeFileSync(join(path, `batch-${n+1}.txt`), value + "\n");
      return value;
    });
    folders.push({ ...await api("/workspaces", {name, path}), markers });
  }
  const [selected] = folders;
  await desktop.page.goto(desktop.origin + "/#settings");
  const saved = responseFor("PATCH", "/settings");
  await desktop.page.getByRole("combobox", {name:"主会话如何使用记忆"}).selectOption("automatic");
  assert.equal((await saved).status(), 200);
  await desktop.page.goto(desktop.origin + "/#chat");
  for (let n = 1; n <= 4; n++) {
    if (n === 3 || n === 4) {
      await desktop.quit(false);
      await desktop.launch();
    }
    const message = await nextRequest(task("羽梭", "交班清单", n));
    if (n <= 3) await choose(message, selected);
    else assert.equal(message.kind, "ack", "确认记忆后，匹配的第四项工作应直接接单");
    await until("从所选目录读出第 " + n + " 批随机编号", async () =>
      (await api("/conversation")).find(m => m.kind === "result" && m.body.includes(selected.markers[n-1])), 180000);
    const suggestions = offers(await api("/conversation"));
    if (n < 3) assert.deepEqual(suggestions, []);
    if (n === 3) {
      assert.equal(suggestions.length, 1);
      assert.ok(suggestions[0].body.includes("羽梭 · 交班清单"));
      assert.deepEqual(await api("/memory"), []);
      // Worker delivery can scroll the offer above the viewport.
      const group = card(suggestions[0].id);
      const applied = responseFor("POST", "/conversation/memory/" + suggestions[0].id);
      await group.getByRole("button", {name:"记住这个项目", exact:true}).click();
      assert.equal((await applied).status(), 200);
    }
    const history = await api("/conversation");
    assert.equal(history.filter(m => m.kind === "result").length, n);
  }
  const records = await api("/memory");
  assert.deepEqual(records.map(r => [r.subject, r.cue, r.value]), [["羽梭", "交班清单", selected.id]]);
  const other = await nextRequest(task("蕨木", "交班清单", 1));
  assert.equal(other.kind, "project");
  await api("/conversation/projects/" + other.id, {kind:"cancel"});
  const differentWork = await nextRequest(task("羽梭", "退款登记簿", 2));
  assert.equal(differentWork.kind, "project");
  assert.equal((await api("/goals")).length, 4);
  assert.equal(offers(await api("/conversation")).length, 1);
  console.log("Three choices produced one optional scoped memory. A fourth worker used it after restart, and other requests still asked.");
} finally {
  await desktop.quit(true);
  rmSync(root, {recursive:true,force:true});
}

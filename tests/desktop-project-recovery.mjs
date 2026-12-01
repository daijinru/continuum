// Opt in with a packaged executable. An optional second executable reproduces
// the affected release's 422 on the same card before opening the fixed version.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-project-choice-")));
const initial = liveDesktop(root, process.argv[3] ? realpathSync(process.argv[3]) : executable);
const desktop = liveDesktop(root, executable);

async function choose(app, id, workspace) {
  const card = app.page.locator('[data-message-id="' + id + '"]');
  await card.getByRole("combobox", { name: "这项委托使用的项目" }).selectOption(workspace);
  const response = app.page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/projects/" + id));
  await card.getByRole("button", { name: "使用这个项目", exact: true }).click();
  return (await response).status();
}

try {
  await initial.launch();
  const path = join(root, "ledger");
  mkdirSync(path);
  const marker = randomUUID();
  writeFileSync(join(path, "manifest.txt"), marker + "\n");
  const project = await initial.api("/workspaces", { name: "晨间资料库", path });
  const existing = new Set();
  for (const title of ["早班交接", "晚班盘点"]) {
    const goal = await initial.api("/goals", { title, description: title, criteria: ["有交接单"],
      workspaceId: project.id, provider: "codex" });
    existing.add(goal.id);
  }
  await initial.page.reload();
  await initial.send("新建一个独立委托。请在我稍后选择的现有项目里读 manifest.txt 的唯一一行，原样写入 checked.txt，并在最终回复里给我这行内容。需要我来选用哪个项目。");
  const card = await until("主会话等待选择项目", async () =>
    (await initial.api("/conversation")).find(m => m.kind === "project"));
  if (process.argv[3]) assert.equal(await choose(initial, card.id, project.id), 422);
  assert.equal((await initial.api("/goals")).length, existing.size);
  await initial.quit(true);

  await desktop.launch();
  assert.equal(await choose(desktop, card.id, project.id), 200);
  const goal = await until("选择后建立委托", async () =>
    (await desktop.api("/goals")).find(g => !existing.has(g.id)));
  assert.equal(goal.workspace_id, project.id);
  await until("执行器交付所选目录里的实际内容", async () => {
    const messages = (await desktop.api("/conversation")).filter(m => m.refs.some(ref => ref.id === goal.id));
    assert.ok(!messages.some(m => m.kind === "question"), "选择项目后，执行器再次要求补充输入");
    const result = messages.find(m => m.kind === "result");
    if (result) assert.ok(result.body.includes(marker));
    return result;
  }, 180000);
  assert.equal(readFileSync(join(path, "checked.txt"), "utf8").trim(), marker);
  await desktop.quit(false);

  await desktop.launch();
  const url = "/conversation/projects/" + card.id;
  const decision = { kind: "select", workspaceId: project.id };
  const receipt = await desktop.api(url, decision);
  assert.deepEqual(await desktop.api(url, decision), receipt);
  assert.equal((await desktop.request(url, { kind: "cancel" })).status, 409);
  assert.equal((await desktop.api("/goals")).length, existing.size + 1);
  for (const id of existing) assert.equal((await desktop.api("/goals/" + id + "/runs")).length, 0);
  const runs = await desktop.api("/goals/" + goal.id + "/runs");
  assert.deepEqual(runs.map(run => run.status), ["succeeded"]);
  const messages = await desktop.api("/conversation");
  assert.equal(messages.filter(m => m.kind === "result" && m.origin === "run:" + runs[0].id).length, 1);
} finally {
  await initial.quit(true);
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}

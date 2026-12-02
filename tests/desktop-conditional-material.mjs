// Packaged desktop, two independent project folders and actual file workers.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-conditional-material-")));
const desktop = liveDesktop(root, realpathSync(process.argv[2]));
const { api } = desktop;
const messages = () => api("/conversation");
const runs = goal => api("/goals/" + goal.id + "/runs");

async function project(name, hasPermit) {
  const path = join(root, name);
  mkdirSync(path);
  const batch = randomUUID(), permit = randomUUID();
  writeFileSync(join(path, "批次.txt"), batch);
  if (hasPermit) writeFileSync(join(path, "许可.txt"), permit);
  const folder = await api("/workspaces", {name, path});
  return {name, path, id:folder.id, batch, permit, hasPermit};
}

async function send(text, replyTo) {
  if (replyTo) await desktop.page.locator('[data-message-id="' + replyTo + '"]')
    .getByRole("button", {name:"回复这条", exact:true}).click();
  const saved = desktop.page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/messages"), {timeout:120000});
  await desktop.send(text);
  const response = await saved;
  assert.equal(response.status(), 200);
  return response.request().postDataJSON();
}

async function commission(folder) {
  const reference = process.argv.includes("--project-reference");
  const opening = process.argv.includes("--file-source") ? "请先从「" + folder.name + "」项目现存文件提取本批编号。"
    : reference ? "先到项目「" + folder.name + "」核对本批许可。" : "请在「" + folder.name + "」项目核对本批许可。";
  const instruction = reference && !folder.hasPermit
    ? "If the permit is missing from the “" + folder.name + "” project, ask me for it. Inspect that project and verify the batch. Read 批次.txt and 许可.txt. If the permit file is absent, include the full batch identifier in your question and wait for my answer. Once both identifiers are available, write 回执.txt in the original project, with the exact batch identifier on line one and the permit identifier on line two, with no extra text."
    : opening + "先打开批次.txt 和许可.txt。仅当目录缺少许可.txt 时才问我要本批许可号，提问时附上刚读到的完整批号，等我给出许可号再交付。最终在原项目写回执.txt，两行分别照录完整批号和完整许可号，不加其他文字。";
  const request = await send(instruction);
  const goal = (await api("/goals")).find(g => g.workspace_id === folder.id);
  assert.ok(goal, (await messages()).at(-1)?.body);
  await api("/conversation/messages", request);
  return goal;
}

async function verifyDelivery(goal, folder) {
  const result = await until("原项目已生成回执", async () => (await messages()).find(m =>
    m.kind === "result" && m.refs.some(ref => ref.id === goal.id)), 180000);
  assert.deepEqual(readFileSync(join(folder.path,"回执.txt"),"utf8").trim().split(/\r?\n/u), [folder.batch,folder.permit]);
  return result;
}

try {
  await desktop.launch();
  const complete = await project("南岸登记室", true);
  const missing = await project("北岸登记室", false);
  await desktop.page.reload();
  const first = await commission(complete);
  await verifyDelivery(first,complete);
  assert.equal((await runs(first)).length,1);
  assert.ok(!(await messages()).some(m => m.kind === "question" && m.refs.some(ref => ref.id === first.id)));

  const second = await commission(missing);
  const question = await until("原执行器读取批号后追问缺少的许可号", async () => (await messages()).find(m =>
    m.kind === "question" && m.refs.some(ref => ref.id === second.id)), 180000);
  assert.ok(question.body.includes(missing.batch),question.body);
  const original = await until("原执行器保留等待资料的线程", async () => (await runs(second)).find(r => r.finished && r.thread_id));
  assert.equal(existsSync(join(missing.path,"回执.txt")),false);
  await desktop.quit(false);
  await desktop.launch();
  const answer = await send("本批许可号是 " + missing.permit + "。请据此完成原回执。", question.id);
  await verifyDelivery(second,missing);
  await desktop.quit(false);
  await desktop.launch();
  await api("/conversation/messages",answer);
  const attempts = await runs(second);
  assert.equal(attempts.length,2);
  assert.ok(attempts.every(run => run.thread_id === original.thread_id));
  assert.equal(new Set(attempts.map(run => run.turn_id)).size,2);
  assert.equal((await runs(first)).length,1);
  assert.equal((await api("/goals")).length,2);
  const results = (await messages()).filter(m => m.kind === "result");
  for (const goal of [first,second]) assert.equal(results.filter(m => m.refs.some(ref => ref.id === goal.id)).length,1);
  console.log("Two projects, three launches: present material delivered directly; missing material supplied after restart on the original thread. Two exact files and no duplicate deliveries.");
} finally {
  await desktop.quit(true);
  rmSync(root,{recursive:true,force:true});
}

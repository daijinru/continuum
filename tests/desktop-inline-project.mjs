// A new assignment names its project while the quoted worker is waiting.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-inline-project-")));
const desktop = liveDesktop(root, executable);
const { api } = desktop;
const transition = process.argv.includes("--transition");
const separateHeading = process.argv.includes("--separate-heading");

async function register(name) {
  const path = join(root, name);
  mkdirSync(path);
  const marker = randomUUID();
  writeFileSync(join(path, "存根.txt"), marker);
  return { ...await api("/workspaces", { name, path }), marker };
}

async function reply(id, text) {
  const row = desktop.page.locator('[data-message-id="' + id + '"]');
  await row.getByRole("button", { name: "回复这条" }).click();
  const posted = desktop.page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/messages"), { timeout: 120000 });
  await desktop.send(text);
  const response = await posted;
  assert.equal(response.status(), 200);
  return { request:response.request().postDataJSON(), receipt:(await response.json()).data };
}

try {
  await desktop.launch();
  const first = await register("港亭资料库");
  const second = await register("白槐账房");
  writeFileSync(join(first.path, "盘点说明.txt"), "为票根核对确定批次。批次编号需要用户指定，目录中没有这项资料。请先在主会话向用户询问批次编号，等收到后再核对。");
  await desktop.page.reload();
  const original = await desktop.commission(first,
    "请在「港亭资料库」项目读取盘点说明.txt，按其中的要求完成本批票根核对。");
  const question = await until("原委托正在主会话中等待批次编号", async () =>
    (await api("/conversation")).find(m => m.kind === "question" && m.refs.some(ref => ref.id === original.id)));
  const runs = id => api("/goals/" + id + "/runs");
  const originalRun = await until("原执行器已结束等候输入的一轮", async () =>
    (await runs(original.id)).find(r => r.finished && r.thread_id));
  await desktop.quit(false);
  await desktop.launch();
  const newTask = transition
    ? "以前做过的是另一份审计。这次请另起委托，在「白槐账房」项目读取存根.txt，把其中唯一一行原样写入签收.txt，并在最终回复给我这行内容。"
    : separateHeading
    ? "之前的委托在「港亭资料库」项目等资料。我另有一项核对：用「白槐账房」项目里的存根.txt，读取唯一一行并原样写入签收.txt，最终回复给我这行内容。"
    : "把旧事留着。我另有件事，请在「白槐账房」项目从存根.txt 读取唯一一行，原样写入签收.txt，并在最终回复给我这行内容。";
  const {request, receipt} = await reply(question.id, newTask);
  const messages = await api("/conversation");
  assert.ok(!messages.some(m => m.kind === "project" && m.reply_to === request.key));
  const goals = await api("/goals");
  assert.equal(goals.length, 2, messages.at(-1)?.body);
  assert.equal(goals.find(g => g.id === original.id).state, "active");
  const next = goals.find(g => g.id !== original.id);
  assert.equal(next.workspace_id, second.id);
  const result = await until("新委托从指定目录写出文件并交付一次", async () =>
    (await api("/conversation")).find(m => m.kind === "result" && m.refs.some(ref => ref.id === next.id)), 180000);
  assert.ok(result.body.includes(second.marker));
  assert.equal(readFileSync(join(second.path, "签收.txt"), "utf8").trim(), second.marker);
  assert.equal(existsSync(join(first.path, "签收.txt")), false);
  await desktop.quit(false);
  await desktop.launch();
  assert.deepEqual(await api("/conversation/messages", request), receipt);
  assert.deepEqual((await runs(original.id)).map(r => r.id), [originalRun.id]);
  const completed = await runs(next.id);
  assert.equal(completed.length, 1);
  assert.notEqual(completed[0].thread_id, originalRun.thread_id);
  assert.deepEqual((await api("/conversation")).filter(m => m.kind === "result" &&
    m.refs.some(ref => ref.id === next.id)).map(m => m.id), [result.id]);
  const firstFooter = "ORIGINAL-" + randomUUID();
  const secondFooter = "AUDIT-" + randomUUID();
  const changed = transition
    ? `For the original audit, use the single line from 存根.txt instead of the batch ID. Write that line verbatim to 核对.txt in the original project with ${firstFooter} on line two. For a separate deliverable, examine the receipt in the “白槐账房” project. Read 存根.txt and write its only line verbatim to 复核.txt with ${secondFooter} on line two.`
    : separateHeading
    ? `For the original audit, use the single line from 存根.txt instead of the batch ID. Write that line verbatim to 核对.txt in the original project with ${firstFooter} on line two. Separately, in the 白槐账房 project, read 存根.txt and write its single line verbatim to 复核.txt with ${secondFooter} on line two.`
    : "原来的核对取消批次要求，直接从存根.txt 读取唯一一行，把该行原样写入原目录的核对.txt，第二行写 " + firstFooter +
      "。另外新建一项独立委托，在项目「白槐账房」读取存根.txt，把其中唯一一行原样写入复核.txt，第二行写 " + secondFooter + "。";
  const pair = await reply(question.id, changed);
  const after = await api("/goals");
  assert.equal(after.length, 3);
  const separate = after.find(g => g.id !== original.id && g.id !== next.id);
  assert.equal(separate.workspace_id, second.id);
  await until("原委托和新委托各自产生交付", async () => {
    const results = (await api("/conversation")).filter(m => m.kind === "result");
    return [original, separate].every(g => results.some(m => m.refs.some(ref => ref.id === g.id)));
  }, 180000);
  assert.deepEqual(readFileSync(join(first.path, "核对.txt"), "utf8").trim().split(/\r?\n/u), [first.marker, firstFooter]);
  assert.deepEqual(readFileSync(join(second.path, "复核.txt"), "utf8").trim().split(/\r?\n/u), [second.marker, secondFooter]);
  assert.equal(existsSync(join(first.path, "复核.txt")) || existsSync(join(second.path, "核对.txt")), false);
  await desktop.quit(false);
  await desktop.launch();
  assert.deepEqual(await api("/conversation/messages", pair.request), pair.receipt);
  const previous = await runs(original.id);
  assert.equal(previous.length, 2);
  assert.ok(previous.every(r => r.thread_id === originalRun.thread_id));
  const separateRuns = await runs(separate.id);
  assert.equal(separateRuns.length, 1);
  assert.notEqual(separateRuns[0].thread_id, originalRun.thread_id);
  assert.equal((await runs(next.id)).length, 1);
  assert.equal((await api("/goals")).length, 3);
  console.log("Four launches. Held question, then a revised original and an independent order. Both files and original thread verified after replay.");
} finally {
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}

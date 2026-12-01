// Opt-in packaged acceptance with two isolated projects and an image-only random number.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const binary = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-image-replies-")));
const oldFolder = join(root, "old"), newFolder = join(root, "new");
mkdirSync(oldFolder);
mkdirSync(newFolder);
const desktop = liveDesktop(root, binary);
const {api} = desktop;
const runs = id => api("/goals/" + id + "/runs");

async function reply(message, caption, number) {
  const page = desktop.page;
  await page.locator('[data-message-id="' + message.id + '"]').getByRole("button", {name:"回复这条"}).click();
  if (number) {
    await page.locator("textarea").evaluate(async (el, value) => {
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 160;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "black";
      ctx.font = "bold 90px monospace";
      ctx.fillText(value, 35, 115);
      const blob = await new Promise(done => canvas.toBlob(done));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([blob], "label.png", {type:blob.type}));
      el.dispatchEvent(new ClipboardEvent("paste", {bubbles:true, cancelable:true, clipboardData}));
    }, number);
    await page.getByAltText("待发送图片 1").waitFor();
  }
  const received = page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/messages"), {timeout:110000});
  await desktop.send(caption);
  const res = await received;
  assert.equal(res.status(), 200);
  return res.request().postDataJSON();
}

try {
  await desktop.launch();
  const originalProject = await api("/workspaces", {name:"封面库", path:oldFolder});
  const secondProject = await api("/workspaces", {name:"门牌室", path:newFolder});
  await desktop.page.reload();
  const original = await desktop.commission(originalProject,
    "在「封面库」项目写一份封面收据。在 original.txt 写入 COVER，把相同内容作为最终回复。");
  const delivered = await until("原委托完成并交付", async () => (await api("/conversation")).find(
    m => m.kind === "result" && m.refs.some(r => r.id === original.id)));
  const read = await reply(delivered, "附图是我的界面，只告诉我这项委托进度，不用读图。", String(randomInt(10000000, 100000000)));
  const status = await until("带图的进度查询返回原委托状态", async () => (await api("/conversation")).find(
    m => m.kind === "status" && m.reply_to === read.key));
  assert.deepEqual(status.refs.map(r => r.id), [original.id]);
  assert.equal((await runs(original.id)).length, 1);
  await desktop.quit(false);
  await desktop.launch();
  const number = String(randomInt(10000000, 100000000));
  const order = await reply(status, "另有一项独立委托。在「门牌室」项目读取附图上的八位编号，把这八位数字单独写入 label.txt，并在最终回复中照录。", number);
  const completed = await until("新委托在选定目录从图中读出编号并交付", async () => {
    const other = (await api("/goals")).find(g => g.id !== original.id);
    if (!other) return;
    assert.equal(other.workspace_id, secondProject.id);
    const [run] = await runs(other.id);
    if (run?.finished) assert.equal(run.status, "succeeded");
    if (run?.status === "succeeded" && (await api("/conversation")).some(
      m => m.kind === "result" && m.origin === "run:" + run.id && m.body.includes(number))) return other;
  }, 180000);
  assert.equal(readFileSync(join(newFolder, "label.txt"), "utf8").trim(), number);
  assert.equal(existsSync(join(oldFolder, "label.txt")), false);
  assert.equal(readFileSync(join(oldFolder, "original.txt"), "utf8").trim(), "COVER");
  await desktop.quit(false);
  await desktop.launch();
  await api("/conversation/messages", read);
  await api("/conversation/messages", order);
  assert.equal((await api("/goals")).length, 2);
  assert.equal((await runs(original.id)).length, 1);
  assert.equal((await runs(completed.id)).length, 1);
  const history = await api("/conversation");
  assert.equal(history.filter(m => m.kind === "result" && m.refs.some(r => r.id === completed.id)).length, 1);
  assert.ok([read, order].every(sent => history.find(m => m.id === sent.key)?.images.length === 1));
  console.log("Three launches, two separate images, one read-only inquiry, one new worker and one verified file.");
} finally {
  await desktop.quit(true);
  rmSync(root, {recursive:true, force:true});
}

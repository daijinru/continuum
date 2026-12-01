// Opt-in packaged acceptance using an isolated profile and a real worker.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const binary = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-plan-consent-")));
const project = join(root, "archive");
mkdirSync(project);
const titles = ["秋日潮声", "午后铃声"].map(name => name + "-" + randomUUID().slice(0, 10));
writeFileSync(join(project, "标题.txt"), titles.join("\n") + "\n");
const output = join(project, "推荐.txt");
const desktop = liveDesktop(root, binary);
const {api} = desktop;

async function reply(id, text) {
  const item = desktop.page.locator('[data-message-id="' + id + '"]');
  await item.getByRole("button", {name:"回复这条", exact:true}).click();
  const sent = desktop.page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/conversation/messages"));
  await desktop.send(text);
  assert.equal((await sent).status(), 200);
}

try {
  await desktop.launch();
  const folder = await api("/workspaces", {path:project, name:"钟楼录音室"});
  await desktop.page.reload();
  const goal = await desktop.commission(folder, "请在「钟楼录音室」项目挑选两个声音作品，依据采访全文给出推荐。项目里的标题.txt 只有标题，如果缺采访全文请先问我。最终把推荐的两个完整标题各占一行写入推荐.txt，并在主会话给我这两个标题。");
  const runs = () => api("/goals/" + goal.id + "/runs");
  const question = await until("首次执行缺少采访材料，在主会话提出追问", async () =>
    (await api("/conversation")).find(m => m.kind === "question" && m.refs.some(r => r.id === goal.id)), 180000);
  const first = await until("首次执行结束并保留线程", async () => (await runs()).find(r => r.finished && r.thread_id));
  const held = async () => {
    assert.deepEqual((await runs()).map(r => r.id), [first.id]);
    assert.equal(existsSync(output), false);
    assert.equal((await api("/inbox?status=pending")).length, 0);
  };
  await reply(question.id, process.argv.includes("--talk-through")
    ? "Can we talk through how you would choose using titles alone? Wait for me to approve the method before you run it."
    : "如果只有标题，你会怎么挑？先在这里解释一下方法，我确认之后你再做。");
  const proposal = await until("主会话给出了只凭标题的办法", async () =>
    (await api("/conversation")).find(m => m.origin?.startsWith("followup-clarify:plan:")));
  assert.ok(proposal.body.includes("标题") && proposal.body.length > 24, proposal.body);
  await held();
  await desktop.quit(false);
  await desktop.launch();
  await reply(proposal.id, "我看到了说明，还没批准，这项先等着。");
  await until("重启后再次表示等待，仍保留原方案", async () =>
    (await api("/conversation")).some(m => m.origin?.startsWith("followup-clarify:hold:")));
  await held();
  await reply(proposal.id, process.argv.includes("--explicit-consent")
    ? "I approve that method for the existing selection. Do the ranking now using only 标题.txt and write both full titles to the original 推荐.txt, one per line. Also include both titles in the final reply."
    : "同意，按你刚才说的办法实际完成原委托。只从标题.txt 读取两个完整标题，写入原要求的推荐.txt 并照录到最终回复里。");
  const second = await until("收到明确许可后在原线程产生交付", async () =>
    (await runs()).find(r => r.id !== first.id && r.status === "succeeded"), 180000);
  assert.equal(second.thread_id, first.thread_id);
  assert.notEqual(second.turn_id, first.turn_id);
  const file = readFileSync(output, "utf8").trim().split(/\r?\n/u);
  for (const title of titles) assert.ok(file.some(line => line.includes(title)), file.join("\n"));
  await desktop.quit(false);
  await desktop.launch();
  const delivered = (await api("/conversation")).filter(m => m.origin === "run:" + second.id && m.kind === "result");
  assert.equal(delivered.length, 1);
  for (const title of titles) assert.ok(delivered[0].body.includes(title), delivered[0].body);
  assert.equal((await runs()).length, 2);
  assert.equal((await api("/goals")).length, 1);
  console.log("Three launches, one original worker thread, no output before consent and one verified delivery.");
} finally {
  await desktop.quit(true);
  rmSync(root, {recursive:true,force:true});
}

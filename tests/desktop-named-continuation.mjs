// Opt-in packaged desktop test using two temporary projects and the installed Codex.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(process.argv[2] || resolve(
  `apps/desktop/dist/Continuum-darwin-${process.arch}/Continuum.app/Contents/MacOS/Continuum`,
));
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-named-resume-")));
const desktop = liveDesktop(root, executable);
const { api, launch, quit } = desktop;
const runs = goal => api("/goals/" + goal.id + "/runs");
const latest = async (goal, kind) => (await api("/conversation")).findLast(
  message => message.kind === kind && message.refs.some(ref => ref.id === goal.id),
);
const reply = async (message, text) => {
  await desktop.page.locator('[data-message-id="' + message.id + '"]')
    .getByRole("button", { name: "回复这条" }).click();
  const received = desktop.page.waitForResponse(r =>
    r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/conversation/messages"));
  await desktop.send(text);
  const response = await received;
  assert.equal(response.status(), 200);
  return response.request().postDataJSON();
};
const project = async name => {
  const path = join(root, name);
  mkdirSync(path);
  return { path, workspace: await api("/workspaces", { name, path }) };
};
try {
  await launch();
  const north = await project("北汀验收");
  const south = await project("南仓验收");
  const northCode = "NORTH-" + randomUUID();
  const southCode = "SOUTH-" + randomUUID();
  await desktop.page.reload();
  const a = await desktop.commission(north.workspace,
    '新建一项名为「北汀清册核查」的委托。在「北汀验收」项目写 north.txt，唯一内容为 ' + northCode + '。在最终回复中照录此编号。');
  const northResult = await until("北汀已实际交付", () => latest(a, "result"));
  assert.ok(northResult.body.includes(northCode));
  await reply(northResult, "这项委托的进度如何？");
  const oldStatus = await until("北汀的进度消息已保存", () => latest(a, "status"));
  const b = await desktop.commission(south.workspace,
    '新建一项名为「南仓票根复核」的委托。在「南仓验收」项目进行恢复验收。第一次执行时，在沙箱中写 checkpoint.txt，然后等待 120 秒，我会在此期间退出软件。恢复原线程后，若 checkpoint.txt 已存在，就直接写 south.txt，唯一内容为 ' + southCode + '，最终回复中照录此编号。');
  assert.equal(b.title, "南仓票根复核");
  const first = await until("南仓首轮已写入检查点", async () => {
    const [run] = await runs(b);
    if (run?.finished) assert.fail("南仓首轮提前结束");
    return run?.thread_id && existsSync(join(south.path, "checkpoint.txt")) && run;
  });
  await quit(true);
  await launch();
  await until("重启后南仓首轮已中断", async () => (await runs(b))[0]?.status === "interrupted");
  assert.equal((await runs(b)).length, 1);
  await desktop.page.goto(desktop.origin + "/#chat");
  let anchor = oldStatus;
  let instruction = "现在请继续「南仓票根复核」原来的工作。";
  if (process.argv.includes("--selected-description")) {
    await reply(await latest(b, "ack"), "这项委托的进度如何？只看进度。");
    anchor = await until("已找回南仓自己的进度消息", () => latest(b, "status"));
    assert.equal((await runs(b)).length, 1);
    instruction = "现在继续这份票根的原委托。";
  } else if (process.argv.includes("--trailing-now")) {
    instruction = "Leave the quoted assignment alone. Resume 南仓票根复核 now.";
  }
  const originalRequest = await reply(anchor, instruction);
  const response = (await api("/conversation")).findLast(m => m.role === "assistant");
  assert.notEqual(response.kind, "question", response.body);
  const finished = await until("点名的南仓委托继续并完成", async () => {
    const next = (await runs(b)).find(r => r.id !== first.id);
    if (next?.finished) assert.equal(next.status, "succeeded");
    return next?.status === "succeeded" && next;
  });
  assert.equal(finished.thread_id, first.thread_id);
  assert.notEqual(finished.turn_id, first.turn_id);
  await quit(false);
  await launch();
  await api("/conversation/messages", originalRequest);
  assert.equal((await runs(a)).length, 1);
  assert.equal((await runs(b)).length, 2);
  const aMessages = (await api("/goals/" + a.id)).messages;
  const bMessages = (await api("/goals/" + b.id)).messages;
  assert.equal(bMessages.filter(m => m.source_run === first.id).length, 1);
  assert.equal([...aMessages, ...bMessages].some(m => ["queued", "dispatching"].includes(m.status)), false);
  assert.equal(readFileSync(join(north.path, "north.txt"), "utf8").trim(), northCode);
  assert.equal(readFileSync(join(south.path, "south.txt"), "utf8").trim(), southCode);
  assert.equal(existsSync(join(north.path, "south.txt")), false);
  const deliveries = (await api("/conversation")).filter(m => m.kind === "result" && m.origin === "run:" + finished.id);
  assert.equal(deliveries.length, 1);
  assert.deepEqual(deliveries[0].refs.map(ref => ref.id), [b.id]);
  assert.ok(deliveries[0].body.includes(southCode));
  console.log("Named assignment resumed on its original thread and delivered once across three launches.");
} finally {
  await quit(true);
  rmSync(root, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";
const bin = realpathSync(process.argv[2]),
  root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-fresh-material-")));
const desk = liveDesktop(root, bin),
  { api } = desk;
const data = () => api("/conversation");
async function send(text, reply) {
  if (reply)
    await desk.page
      .locator('[data-message-id="' + reply + '"]')
      .getByRole("button", { name: "回复这条", exact: true })
      .click();
  const ready = desk.page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/conversation/messages"),
    { timeout: 120000 },
  );
  await desk.send(text);
  const r = await ready;
  assert.equal(r.status(), 200);
  return { posted: r.request().postDataJSON(), message: (await data()).at(-1) };
}
try {
  await desk.launch();
  const selected = join(root, "服务徽章室"),
    other = join(root, "钥匙屋");
  mkdirSync(selected);
  mkdirSync(other);
  const folder = await api("/workspaces", {
    name: "服务徽章室",
    path: selected,
  });
  await api("/workspaces", { name: "钥匙屋", path: other });
  await desk.page.reload();
  const text =
    "在「服务徽章室」项目写一份操作说明，交付文件名为说明.txt。正文只写我另提供的一整句示例，逐字照录，只保留示例正文。请先问我要示例，收到再落盘。";
  const first = await send(text);
  const quest = await until(
    "收到未给出内容的追问",
    async () => (await data()).findLast((m) => m.kind === "question"),
    110000,
  );
  console.log(
    JSON.stringify({
      first: first.message.kind,
      question: quest.body,
      goalsBefore: (await api("/goals")).length,
      refsBefore: quest.refs.length,
    }),
  );
  assert.equal(quest.refs.length, 0);
  assert.equal((await api("/goals")).length, 0);
  assert.equal(existsSync(join(selected, "说明.txt")), false);
  await desk.quit(false);
  await desk.launch();
  const sample = "示意-" + randomUUID();
  const second = await send(
    "示例原话是：“" + sample + "”。请用这句完成刚才那份说明。",
    quest.id,
  );
  console.log(
    JSON.stringify({
      second: second.message.kind,
      body: second.message.body,
      goals: (await api("/goals")).map((g) => [g.title, g.workspace_id]),
    }),
  );
  if (["project", "question"].includes(second.message.kind))
    throw Error("已经回答唯一缺少的材料，仍在追问：" + second.message.body);
  if (!(await api("/goals")).length) throw Error("没有受理原交付");
  await until(
    "找到被请求的实际说明文件",
    async () => existsSync(join(selected, "说明.txt")),
    140000,
  );
  assert.equal(readFileSync(join(selected, "说明.txt"), "utf8").trim(), sample);
  assert.equal(existsSync(join(other, "说明.txt")), false);
  await until(
    "文件工作确已完成",
    async () => (await data()).findLast((m) => m.kind === "result"),
    80000,
  );
  await desk.quit(false);
  await desk.launch();
  await api("/conversation/messages", second.posted);
  await api("/conversation/messages", { ...second.posted, key: randomUUID() });
  const goals = await api("/goals");
  assert.equal(goals.length, 1);
  assert.equal(goals[0].workspace_id, folder.id);
  const past = (await data()).find((message) => message.id === quest.id);
  assert.equal(past.refs[0].id, goals[0].id);
  assert.equal((await api("/goals/" + goals[0].id + "/runs")).length, 1);
  console.log(
    "Fresh question to supplied material survived restart and delivered in the original folder.",
  );
} catch (error) {
  const messages = await data().catch(() => []);
  console.log(JSON.stringify(messages.slice(-5).map(m => [m.kind, m.body])));
  throw error;
} finally {
  await desk.quit(true);
  rmSync(root, { recursive: true, force: true });
}

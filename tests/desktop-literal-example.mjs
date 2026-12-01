// Opt-in packaged acceptance, using an actual assignment name as the literal sample.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { liveDesktop, until } from "./live-desktop.mjs";

const executable = realpathSync(
  process.argv[2] ||
    resolve(
      "apps/desktop/dist/Continuum-darwin-" +
        process.arch +
        "/Continuum.app/Contents/MacOS/Continuum",
    ),
);
const root = realpathSync(
  mkdtempSync(join(tmpdir(), "continuum-literal-example-")),
);
const desktop = liveDesktop(root, executable);
const { api } = desktop;
const runs = (g) => api("/goals/" + g.id + "/runs");
async function folder(name) {
  const path = join(root, name);
  mkdirSync(path);
  return api("/workspaces", { name, path });
}

try {
  await desktop.launch();
  const original = await folder("用法资料间");
  writeFileSync(join(original.path, "验收说明.txt"),
    "交付文件名为用法.txt。说明栏只写用户另提供的一整句示例，只保留示例正文。先在主会话询问示例；收到后逐字写入文件。");
  const separate = await folder("排班资料间");
  const title = "白桦校对" + randomUUID().slice(0, 7);
  const reference = "PROOF-" + randomUUID();
  writeFileSync(join(separate.path, "值.txt"), reference);
  await desktop.page.reload();
  const named = await desktop.commission(
    separate,
    "新建一项名为「" +
      title +
      "」的委托。在「排班资料间」项目读取值.txt，最终原样给我里面的一行。",
  );
  assert.equal(named.title, title);
  await until("被引用的委托已独立交付", async () =>
    (await api("/conversation")).some(
      (m) => m.kind === "result" && m.body.includes(reference),
    ),
  );
  const state = (await api("/goals")).find((g) => g.id === named.id).state;
  const goal = await desktop.commission(
    original,
    "请在「用法资料间」项目读取验收说明.txt，按其中的要求完成本次操作说明。",
  );
  const question = await until("原委托正在询问示例", async () =>
    (await api("/conversation")).findLast(
      (m) => m.kind === "question" && m.refs.some((r) => r.id === goal.id),
    ),
  );
  const first = await until("首次执行已经结束", async () =>
    (await runs(goal)).find((r) => r.finished && r.thread_id),
  );
  await desktop.quit(false);
  await desktop.launch();
  const item = desktop.page.locator('[data-message-id="' + question.id + '"]');
  await item.getByRole("button", { name: "回复这条", exact: true }).click();
  const posted = desktop.page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/conversation/messages"),
    { timeout: 110000 },
  );
  const literal = "暂停" + title;
  await desktop.send(
    process.argv.includes("--value-first")
      ? "把『" + literal + "』作为例子原样放到这份说明的末尾，供读者辨认按钮。"
      : "请在原交付的说明栏逐字写入：“" + literal + "”。这行是供读者看的示例。",
  );
  const response = await posted;
  assert.equal(response.status(), 200);
  const request = response.request().postDataJSON();
  const done = await until(
    "原执行器将示例写入真实文件",
    async () =>
      (await runs(goal)).find(
        (r) => r.id !== first.id && r.status === "succeeded",
      ),
    180000,
  );
  assert.equal(done.thread_id, first.thread_id);
  assert.equal(
    readFileSync(join(original.path, "用法.txt"), "utf8").trim(),
    literal,
  );
  assert.equal(existsSync(join(separate.path, "用法.txt")), false);
  await desktop.quit(false);
  await desktop.launch();
  await api("/conversation/messages", request);
  assert.equal(
    (await api("/goals")).find((g) => g.id === named.id).state,
    state,
  );
  assert.equal((await runs(named)).length, 1);
  assert.equal((await runs(goal)).length, 2);
  assert.equal(
    (await api("/conversation")).filter(
      (m) => m.kind === "result" && m.origin === "run:" + done.id,
    ).length,
    1,
  );
  console.log(
    "Three launches, exact sample on disk, original thread, referenced assignment unchanged and one final delivery.",
  );
} finally {
  await desktop.quit(true);
  rmSync(root, { recursive: true, force: true });
}

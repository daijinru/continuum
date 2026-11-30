import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron, expect } from "@playwright/test";

// Opt-in live test. Uses the installed Codex and a fresh desktop profile.
const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-resume-")));
const project = join(root, "project");
mkdirSync(project);
const marker = join(root, "approved");
const output = join(project, "result.txt");
const touch = "/usr/bin/touch " + marker;
mkdirSync(join(root, "profile"), { recursive: true });
writeFileSync(join(root, "profile/language"), "zh-CN");
let desktop, page, origin;
const launch = async () => {
  desktop = await _electron.launch({
    args: [
      resolve("apps/desktop/main.mjs"),
      "--user-data-dir=" + join(root, "profile"),
    ],
    env: {
      ...process.env,
      npm_node_execpath: process.execPath,
      CONTINUUM_DATA: join(root, "data"),
      CONTINUUM_SEED: "0",
      PORT: "0",
    },
  });
  page = await desktop.firstWindow();
  await page.locator("textarea").first().waitFor();
  origin = new URL(page.url()).origin;
};
async function quit(expectWarning) {
  // Accept only the active-work confirmation, then let Electron quit normally.
  const closed = desktop.waitForEvent("close", { timeout: 30000 });
  await desktop.evaluate(({ app, dialog }, warning) => {
    dialog.showMessageBox = async (opts) => {
      if (!warning || opts.buttons?.[1] !== "完全退出")
        throw Error("意外的退出确认");
      return { response: 1 };
    };
    setImmediate(() => app.quit());
  }, expectWarning);
  await closed;
  desktop = undefined;
  await assert.rejects(fetch(origin + "/api/v1/health"));
}
async function api(path, body) {
  const headers = body
    ? {
        "content-type": "application/json",
        "x-continuum-token": (await api("/session")).token,
      }
    : {};
  const response = await fetch(origin + "/api/v1" + path, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result.data;
}
async function until(label, check, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) {
      console.log(label);
      return value;
    }
    await delay(400);
  }
  throw Error("等待超时：" + label);
}
try {
  await launch();
  const workspace = await api("/workspaces", {
    path: project,
    name: "续跑验收项目",
  });
  const send = async (text) => {
    await page.locator("textarea").fill(text);
    await page.getByRole("button", { name: "发送", exact: true }).click();
  };
  await send(
    "请在「续跑验收项目」完成一项桌面恢复验收。首次执行时用 exec_command 设置 sandbox_permissions=require_escalated，申请只运行这一条命令以创建沙箱外的临时标记：" +
      touch +
      " 。批准后在项目内写 checkpoint.txt，再在沙箱内等待 90 秒，期间我会退出软件。恢复原线程时，如果 checkpoint.txt 已存在，直接在项目内写 result.txt，唯一内容为 RESUMED，最终回复“恢复验收完成”。不要重复第一轮操作，不访问网络。",
  );
  const goal = await until(
    "主对话已接单",
    async () => (await api("/goals"))[0],
  );
  assert.equal(goal.workspace_id, workspace.id);
  const runs = () => api("/goals/" + goal.id + "/runs");
  const request = await until("1. 已发起委托，收到真实执行器审批", async () => {
    const pending = (await api("/inbox?status=pending")).find(
      (i) => i.goal_id === goal.id,
    );
    if (!pending && (await runs())[0]?.finished)
      throw Error("首轮已结束，未产生有效审批");
    return pending;
  });
  const command = JSON.parse(request.action).command;
  assert.ok(
    [
      touch,
      "/bin/zsh -lc '" + touch + "'",
      "/bin/bash -lc '" + touch + "'",
    ].includes(command),
    "测试只批准约定的临时标记命令",
  );
  await page
    .locator("article.assistant")
    .filter({ hasText: "已接下" })
    .getByRole("button", { name: "回复这条" })
    .click();
  await send("进度怎么样了");
  const status = await until("已保存待审批时的进度消息", async () =>
    (await api("/conversation")).findLast((m) => m.kind === "status"),
  );
  await page.goto(origin + "/#inbox/" + request.id);
  await page.getByRole("button", { name: "仅允许这一次", exact: true }).click();
  await until(
    "2. 单次批准已送达，沙箱外标记及项目检查点均已写入",
    () => existsSync(marker) && existsSync(join(project, "checkpoint.txt")),
  );
  const [first] = await runs();
  assert.equal(first.status, "running");
  await quit(true);
  console.log("3. 已完全退出，原服务端口已关闭");
  await launch();
  await until(
    "4. 重启已确认首轮中断",
    async () => (await runs())[0]?.status === "interrupted",
    90000,
  );
  assert.equal((await runs()).length, 1);
  assert.equal((await api("/inbox/" + request.id)).status, "approved");
  await page.goto(origin + "/#chat");
  const old = page
    .locator("article.assistant")
    .filter({ hasText: status.body });
  await old.getByRole("button", { name: "回复这条" }).click();
  await send("继续任务");
  const next = await until("5. 人工回复旧进度消息后启动了下一轮", async () =>
    (await runs()).find((r) => r.id !== first.id && r.turn_id),
  );
  assert.equal(next.thread_id, first.thread_id);
  assert.notEqual(next.turn_id, first.turn_id);
  await until(
    "6. 同一线程续跑到完成",
    async () =>
      (await runs()).find((r) => r.id === next.id)?.status === "succeeded",
  );
  assert.equal(readFileSync(output, "utf8").trim(), "RESUMED");
  const result = page
    .locator("article.assistant")
    .filter({ hasText: "恢复验收完成" });
  await expect(result.last()).toBeVisible();
  await delay(3500);
  assert.equal((await runs()).length, 2);
  assert.equal(
    (await api("/conversation")).filter(
      (m) => m.origin === "run:" + next.id && m.kind === "result",
    ).length,
    1,
  );
  assert.equal((await api("/inbox?status=pending")).length, 0);
  await quit(false);
  await launch();
  await delay(3500);
  assert.equal((await runs()).length, 2);
  assert.equal((await api("/inbox?status=pending")).length, 0);
  const deliveries = (await api("/conversation")).filter(
    (m) => m.origin === "run:" + next.id && m.kind === "result",
  );
  assert.equal(deliveries.length, 1);
  assert.match(deliveries[0].body, /恢复验收完成/);
  await quit(false);
  console.log("完成后再次重启，交付仍可见，没有重复执行或重新审批。");
} finally {
  if (desktop) await quit(true);
  rmSync(root, { recursive: true, force: true });
}

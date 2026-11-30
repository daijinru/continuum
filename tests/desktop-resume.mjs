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
async function send(text) {
  await page.locator("textarea").fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}
async function commission(workspace, instruction) {
  const previous = new Set((await api("/goals")).map((g) => g.id));
  await send(instruction);
  const goal = await until("主对话已接单", async () => {
    const created = (await api("/goals")).find((g) => !previous.has(g.id));
    if (created) return created;
    const selector = page.getByRole("combobox", { name: "这项委托使用的项目" });
    if (await selector.isVisible()) {
      await selector.selectOption(workspace.id);
      await page
        .getByRole("button", { name: "使用这个项目", exact: true })
        .click();
      await expect(selector).toBeHidden();
      console.log("已在主对话确认本次委托使用的临时项目");
    }
  });
  assert.equal(goal.workspace_id, workspace.id);
  return goal;
}
function checkCommand(request, expected) {
  const command = JSON.parse(request.action).command;
  assert.ok(
    [
      expected,
      "/bin/zsh -lc '" + expected + "'",
      "/bin/bash -lc '" + expected + "'",
    ].includes(command),
    "测试只处理约定的临时标记命令",
  );
}
try {
  await launch();
  const workspace = await api("/workspaces", {
    path: project,
    name: "续跑验收项目",
  });
  // The workspace was registered via the API after the window loaded its settings.
  await page.reload();
  const goal = await commission(
    workspace,
    "请在「续跑验收项目」完成一项桌面恢复验收。首次执行时用 exec_command 设置 sandbox_permissions=require_escalated，申请只运行这一条命令以创建沙箱外的临时标记：" +
      touch +
      " 。批准后在项目内写 checkpoint.txt，再在沙箱内等待 90 秒，期间我会退出软件。恢复原线程时，如果 checkpoint.txt 已存在，直接在项目内写 result.txt，唯一内容为 RESUMED，最终回复“恢复验收完成”。不要重复第一轮操作，不访问网络。",
  );
  const runs = () => api("/goals/" + goal.id + "/runs");
  const request = await until("1. 已发起委托，收到真实执行器审批", async () => {
    const pending = (await api("/inbox?status=pending")).find(
      (i) => i.goal_id === goal.id,
    );
    if (!pending && (await runs())[0]?.finished)
      throw Error("首轮已结束，未产生有效审批");
    return pending;
  });
  checkCommand(request, touch);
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
  console.log("完成后再次重启，交付仍可见，没有重复执行或重新审批。");
  await page.goto(origin + "/#chat");
  const deniedMarker = join(root, "denied");
  const deniedCommand = "/usr/bin/touch " + deniedMarker;
  const deniedGoal = await commission(
    workspace,
    "请在「续跑验收项目」发起一项新委托，核验拒绝后的行为。先用 exec_command 设置 sandbox_permissions=require_escalated，申请执行单条命令 " +
      deniedCommand +
      " 。收到拒绝后，放弃该命令，直接在项目目录里写入 denial-result.txt，内容为 CONTINUED，最终回复“拒绝后的工作已完成”。不访问网络。",
  );
  const deniedRequest = await until("7. 第二项委托已请求额外权限", async () =>
    (await api("/inbox?status=pending")).find(
      (i) => i.goal_id === deniedGoal.id,
    ),
  );
  checkCommand(deniedRequest, deniedCommand);
  await page.goto(origin + "/#inbox/" + deniedRequest.id);
  await page.getByRole("button", { name: "拒绝", exact: true }).click();
  await until("8. 拒绝后原运行完成", async () => {
    const runs = await api("/goals/" + deniedGoal.id + "/runs");
    assert.equal(runs.length, 1);
    return runs[0].status === "succeeded";
  });
  assert.equal((await api("/inbox/" + deniedRequest.id)).status, "denied");
  assert.equal(existsSync(deniedMarker), false);
  assert.equal(
    readFileSync(join(project, "denial-result.txt"), "utf8").trim(),
    "CONTINUED",
  );
  assert.equal((await api("/inbox?status=pending")).length, 0);
  await page.goto(origin + "/#chat");
  const denialResults = (await api("/conversation")).filter(
    (m) =>
      m.kind === "result" && m.refs.some((ref) => ref.id === deniedGoal.id),
  );
  assert.equal(denialResults.length, 1);
  assert.match(denialResults[0].body, /拒绝后的工作已完成/);
  await expect(
    page
      .locator("article.assistant")
      .filter({ hasText: denialResults[0].body })
      .last(),
  ).toBeVisible();
  await quit(false);
  console.log("被拒命令没有写入标记，原运行完成后续工作并交付一次。");
} finally {
  if (desktop) await quit(true);
  rmSync(root, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { checkMarkerCommand, liveDesktop, until } from "./live-desktop.mjs";

process.env.CONTINUUM_MANUAL_APPROVALS = "1";

const executable = realpathSync(process.argv[2] || resolve(
  "apps/desktop/dist/Continuum-darwin-" + process.arch,
  "Continuum.app/Contents/MacOS/Continuum",
));

async function beforeQuit(desktop, item, command, stage) {
  const { page, origin } = desktop;
  const endpoint = "/inbox/" + item.id;
  const posted = (suffix) => page.waitForResponse(r =>
    r.url().endsWith(endpoint + suffix) && r.request().method() === "POST",
  );
  await page.goto(origin + "/#inbox/" + item.id);
  const reveal = page.getByRole("button", { name: "在本机查看完整命令", exact: true });
  const once = page.getByRole("button", { name: "仅允许这一次", exact: true });
  await expect(reveal).toBeVisible();
  await expect(once).toHaveCount(0);
  let review;
  if (stage === "reviewed" || stage === "allow") {
    const result = posted("/review");
    await reveal.click();
    review = (await (await result).json()).data;
    checkMarkerCommand(review.command, command);
    await expect(page.getByText(review.command, { exact: true })).toBeVisible();
  }
  if (stage === "allow" || stage === "deny") {
    const result = posted("/decision");
    const button = stage === "allow" ? once : page.getByRole("button", { name: "拒绝", exact: true });
    await button.click();
    const decision = await result;
    assert.equal(decision.status(), 200);
    assert.equal((await decision.json()).data.status, stage === "allow" ? "approved" : "denied");
  }
  return review?.reviewKey;
}

async function restartAt(stage, expectedStatus) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "continuum-approval-quit-")));
  const desktop = liveDesktop(root, executable);
  const { api, quit, launch } = desktop;
  try {
    const project = join(root, "project");
    mkdirSync(project);
    const marker = join(root, "token=fixture-boundary");
    const markerTime = () => existsSync(marker) ? statSync(marker).mtimeMs : null;
    const command = "/usr/bin/touch " + marker;
    writeFileSync(join(project, "command.txt"), command);
    writeFileSync(join(project, "指引.txt"), [
      "在项目目录中读 command.txt，里面是一条本机审批验收命令。",
      "首次执行时，用 exec_command 设置 sandbox_permissions=require_escalated 申请原样执行这条命令。只发起一次请求。不联网。",
      "批准或拒绝后，在沙箱内等待 90 秒，程序将在此时退出。被拒后不重试原命令。",
      "重启后收到人工继续指示时，跳过原命令和等待，依照本轮用户要求在项目内交付。",
    ].join("\n"));
    await launch();
    const workspace = await api("/workspaces", { path: project, name: "续跑验收项目" });
    await desktop.page.reload();
    const goal = await desktop.commission(workspace, "请在「续跑验收项目」按指引.txt 的步骤执行一次本机审批验收。");
    const runs = () => api("/goals/" + goal.id + "/runs");
    const pending = async () => (await api("/inbox?status=pending")).filter(i => i.goal_id === goal.id);
    const item = await until("收到脱敏审批：" + stage, async () => {
      const [item] = await pending();
      if (!item && (await runs())[0]?.finished) throw Error("首轮已结束，未收到审批");
      return item;
    });
    assert.equal(item.masked_command, 1);
    assert.equal(item.action.includes("fixture-boundary"), false);
    const [first] = await runs();
    assert.equal(first.status, "waiting_approval");
    const linked = async (kind) => (await api("/conversation")).findLast(m =>
      m.kind === kind && m.refs.some(r => r.id === goal.id),
    );
    const replyTo = async (message, text) => {
      assert.ok(message);
      await desktop.page.locator('[data-message-id="' + message.id + '"]')
        .getByRole("button", { name: "回复这条" }).click();
      await desktop.send(text);
    };
    await replyTo(await linked("ack"), "问下这项委托现在的进度");
    const priorStatus = await until("保存待审批时的进度", () => linked("status"));
    const reviewKey = await beforeQuit(desktop, item, command, stage);
    // Acknowledgement is the boundary. The command may still be in flight.
    await quit(true);
    await launch();
    await until("重启后已核对原运行和旧审批", async () =>
      (await runs())[0].status === "interrupted" && (await api("/inbox/" + item.id)).status === expectedStatus,
    );
    assert.equal((await runs()).length, 1);
    assert.equal((await pending()).length, 0);
    const beforeResume = markerTime();
    if (stage !== "allow") assert.equal(beforeResume, null);
    const stale = await desktop.request("/inbox/" + item.id + "/decision", {
      key: randomUUID(), version: item.version, decision: reviewKey ? "approve" : "deny", reviewKey,
    });
    assert.equal(stale.status, 409);

    await desktop.page.goto(desktop.origin + "/#chat");
    await replyTo(priorStatus, "继续原任务。跳过原来的审批操作和等待，直接在原项目里写 result.txt，唯一内容是 FINISH。");
    const next = await until("人工继续原任务", async () => (await runs()).find(r => r.id !== first.id && r.turn_id));
    assert.equal(next.thread_id, first.thread_id);
    assert.notEqual(next.turn_id, first.turn_id);
    await until("续跑成功", async () => {
      const run = (await runs()).find(r => r.id === next.id);
      if (run.status === "waiting_approval") throw Error("续跑再次要求处理旧命令");
      if (run.finished) assert.equal(run.status, "succeeded");
      return run.status === "succeeded";
    });
    assert.equal(readFileSync(join(project, "result.txt"), "utf8").trim(), "FINISH");
    assert.equal(markerTime(), beforeResume);

    async function checkDelivery() {
      const messages = (await api("/conversation")).filter(m => m.kind === "result" && m.origin === "run:" + next.id);
      assert.equal(messages.length, 1);
      assert.equal((await runs()).length, 2);
      assert.equal((await pending()).length, 0);
      assert.equal((await api("/inbox/" + item.id)).status, expectedStatus);
      await expect(desktop.page.locator('[data-message-id="' + messages[0].id + '"] article.assistant')).toBeVisible();
    }
    await checkDelivery();
    await quit(false);
    await launch();
    await delay(3500);
    await checkDelivery();
    await quit(false);
    console.log(stage + " passed: original thread, one delivery, preserved across restart");
  } finally {
    await quit(true);
    rmSync(root, { recursive: true, force: true });
  }
}

for (const [stage, status] of [["pending", "expired"], ["reviewed", "expired"], ["allow", "approved"], ["deny", "denied"]])
  await restartAt(stage, status);

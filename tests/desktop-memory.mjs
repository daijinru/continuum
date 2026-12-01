// Opt-in acceptance test with the installed Electron and Codex. Each run owns its data and projects.
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const root = realpathSync(
  mkdtempSync(join(tmpdir(), "continuum-memory-live-")),
);
const profile = join(root, "profile");
mkdirSync(profile);
writeFileSync(join(profile, "language"), "zh-CN");
let desktop, page, origin;
const binary = process.argv[2] ? realpathSync(process.argv[2]) : undefined;
const splitRequest = process.argv.includes("--split-request");
async function launch() {
  desktop = await _electron.launch({
    executablePath: binary,
    args: [...(binary ? [] : [resolve("apps/desktop/main.mjs")]), "--user-data-dir=" + profile],
    env: {
      ...process.env,
      npm_node_execpath: process.execPath,
      CONTINUUM_DATA: join(root, "data"),
      CONTINUUM_SEED: "0",
      PORT: "0",
    },
  });
  if (binary) assert.equal(await desktop.evaluate(({app}) => app.isPackaged && process.execPath), binary);
  page = await desktop.firstWindow();
  await page.locator("textarea").first().waitFor();
  origin = new URL(page.url()).origin;
}
async function api(path, body, method) {
  const headers = body
    ? {
        "content-type": "application/json",
        "x-continuum-token": (await api("/session")).token,
      }
    : {};
  const res = await fetch(origin + "/api/v1" + path, {
    method: method ?? (body ? "POST" : "GET"),
    headers,
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  return (await res.json()).data;
}
async function send(text) {
  await page.getByRole("textbox", { name: "发到主对话" }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}
async function confirm() {
  await page
    .getByRole("button", { name: "确认更改记忆", exact: true })
    .click({ timeout: 90000 });
}
async function quit() {
  if (desktop) {
    await desktop.close();
    desktop = undefined;
  }
}
try {
  await launch();
  const token = "evidence-" + randomUUID();
  for (const [name, content] of [
    ["蓝库", token],
    ["绿库", "other-" + randomUUID()],
  ]) {
    const path = join(root, name);
    mkdirSync(path);
    writeFileSync(join(path, "usage.log"), content);
    await api("/workspaces", { name, path });
  }
  await api("/settings", { memoryMode: "automatic" }, "PATCH");
  await page.reload();
  if (splitRequest) {
    await send("以后我说查看水仙的日志时，请记得我选过哪个项目。我下一条告诉你项目名。");
    await expect.poll(async () => (await api("/conversation")).at(-1)?.kind, {timeout:90000}).toBe("question");
    assert.equal((await api("/memory")).length, 0);
    assert.equal((await api("/goals")).length, 0);
    await quit();
    await launch();
    await send("项目名称是「蓝库」。");
  } else {
    await send("请记住：水仙的日志在蓝库查。");
  }
  await confirm();
  await expect.poll(async () => (await api("/memory")).length).toBe(1);
  assert.equal((await api("/goals")).length, 0);
  await quit();
  await launch();
  console.log(
    "Confirmed an explicit memory and restarted the isolated desktop.",
  );
  const box = page.getByRole("textbox", { name: "发到主对话" });
  await box.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 40;
    canvas.getContext("2d").fillText("Weekly total 85", 4, 24);
    return new Promise((resolve) =>
      canvas.toBlob((blob) => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([blob], "total.png", { type: "image/png" }),
        );
        element.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: transfer,
          }),
        );
        resolve();
      }),
    );
  });
  await page.getByAltText("待发送图片 1").waitFor();
  await send(
    "调查水仙的日志。请在项目目录内读取 usage.log，只回复里面的用量凭据。附图只有汇总值，调查依据以日志为准。",
  );
  const result = page.locator("article.assistant").filter({ hasText: token });
  await expect(result).toBeVisible({ timeout: 150000 });
  const goals = await api("/goals");
  assert.equal(goals.length, 1);
  assert.equal(goals[0].workspace, "蓝库");
  const runs = await api("/goals/" + goals[0].id + "/runs");
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, "succeeded");
  const history = await api("/conversation");
  assert.equal(
    history.filter((m) => m.kind === "result" && m.body.includes(token)).length,
    1,
  );
  assert.ok(history.some((m) => m.role === "user" && m.images.length === 1));
  console.log(
    "The captioned investigation used the remembered project; one real run delivered evidence present only in its log.",
  );
  if (splitRequest) {
    await send("另开一项委托，调查木棉的日志，在项目目录内读取 usage.log 并整理摘要。");
    const picker = page.getByRole("combobox", {name:"这项委托使用的项目"});
    await picker.waitFor({timeout:90000});
    assert.equal((await api("/goals")).length, 1);
    await picker.selectOption("cancel");
    await page.getByRole("button", {name:"确认取消", exact:true}).click();
    await expect(picker).toBeHidden();
    console.log("An unrelated investigation asked for its own project.");
  }
  const receipt = page
    .locator("article.assistant")
    .filter({ hasText: /已保存「.*」的记忆 · 蓝库/ });
  await receipt.getByRole("button", { name: "回复这条" }).click();
  await send("以后迁到绿库");
  await confirm();
  await expect.poll(async () => (await api("/memory"))[0].version).toBe(2);
  const green = (await api("/settings")).workspaces.find(
    (w) => w.name === "绿库",
  );
  assert.equal((await api("/memory"))[0].value, green.id);
  await page
    .locator("article.assistant")
    .filter({ hasText: /已保存「.*」的记忆 · 绿库/ })
    .getByRole("button", { name: "回复这条" })
    .click();
  await send("忘记这条");
  await confirm();
  await expect.poll(async () => (await api("/memory")).length).toBe(0);
  await quit();
  await launch();
  assert.deepEqual(await api("/memory"), []);
  assert.equal((await api("/goals")).length, 1);
  console.log(
    "A directed correction and forgetting survived another restart without dispatching extra work.",
  );
} finally {
  await quit();
  rmSync(root, { recursive: true, force: true });
}

import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("Three project choices in chat offer a memory and the confirmed project is suggested next time", async ({
  page,
}) => {
  const live = process.env.CONTINUUM_LIVE_PROJECT_CHOICES === "1";
  if (live) test.setTimeout(360000);
  const root = mkdtempSync(join(tmpdir(), "ct-project-choices-"));
  const { app, db, conversation } = await createServer({
    home: join(root, "data"),
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const path = join(root, "blue");
    mkdirSync(path);
    const blue = db.workspace(path, "蓝库");
    const greenPath = join(root, "green");
    mkdirSync(greenPath);
    const green = db.workspace(greenPath, "绿库");
    if (!live)
      conversation.route = async (input) => [
        {
          type: "work",
          text: String(input.text),
          target: "",
          project: "?",
          subject: "水仙",
          activity: input.observeProjectChoice ? "日志" : "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const select = page.getByLabel("这项委托使用的项目");
    const remember = page.getByRole("button", {
      name: "记住这个项目",
      exact: true,
    });
    const send = async (text: string) => {
      await page.getByRole("textbox", { name: "发到主对话" }).fill(text);
      await page.getByRole("button", { name: "发送", exact: true }).click();
      await expect(select).toBeVisible({ timeout: live ? 90000 : 5000 });
    };
    for (const text of [
      "核查水仙今天的日志，请从项目目录读取日志文件。",
      "调查水仙昨天的日志，请在已有项目里核对文件。",
      "统计水仙本周日志中的错误，请读取本地项目文件。",
    ]) {
      await send(text);
      await expect(remember).toHaveCount(0);
      await select.selectOption(blue.id);
      await select.locator("xpath=ancestor::form").getByRole("button").click();
      await expect(select).toHaveCount(0);
    }
    await expect(remember).toBeVisible();
    await expect(
      page.getByRole("button", { name: "这项选择不再提醒" }),
    ).toBeVisible();
    expect(db.all("SELECT id FROM chat_memory")).toHaveLength(0);
    expect(db.all("SELECT id FROM goals")).toHaveLength(3);
    await page.reload();
    await remember.click();
    await expect(remember).toHaveCount(0);
    await send("检查水仙最新的日志，请从本地项目读取文件。");
    await expect(select).toHaveValue(blue.id);
    const reason = page.locator("details.project-memory-reason");
    await expect(reason.locator("summary")).toContainText("蓝库");
    await reason.locator("summary").click();
    await expect(reason.locator("li")).toHaveCount(3);
    await expect(reason.locator("li").first()).toContainText("核查水仙今天的日志");
    await reason.getByRole("button", {name:"纠正这条规则"}).click();
    await reason.getByLabel("本次建议及以后匹配时使用的项目").selectOption(green.id);
    await reason.getByRole("button", {name:"保存纠正"}).click();
    await expect(select).toHaveValue(green.id);
    await expect(reason).toContainText(/当前规则.*绿库/);
    expect(db.all("SELECT id FROM goals")).toHaveLength(3);
    await page.reload();
    await expect(select).toHaveValue(green.id);
    await select.locator("xpath=ancestor::form").getByRole("button").click();
    await expect(select).toHaveCount(0);
    expect(db.must("SELECT workspace_id FROM goals ORDER BY rowid DESC LIMIT 1").workspace_id).toBe(green.id);
  } finally {
    await page.close();
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

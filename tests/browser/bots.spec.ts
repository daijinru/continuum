import { test, expect } from "@playwright/test";

test("create and reopen a Bot with its own CLI and notes", async ({ page }) => {
  await page.goto("/#chat");
  await page.getByRole("button", { name: "新建 Bot" }).click();
  await page.getByLabel("Bot 名称").fill("编辑");
  await page
    .getByRole("textbox", { name: "职责", exact: true })
    .fill("整理报告");
  await page.getByText("高级设置", { exact: true }).click();
  await page.getByLabel("每日运行上限").fill("3");
  await page.getByLabel("每日 token 阈值").fill("5000");
  await page.getByLabel("专属记忆").fill("先给结论");
  await page.getByRole("combobox", { name: "执行方式" }).selectOption("claude");
  await page.getByRole("button", { name: "创建 Bot" }).click();
  await expect(page.getByPlaceholder("发消息给 编辑")).toBeVisible();
  await page.reload();
  await expect(page.getByText("整理报告")).toBeVisible();
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  await expect(page.getByLabel("每日运行上限")).toHaveValue("3");
  await expect(page.getByLabel("每日 token 阈值")).toHaveValue("5000");
  await expect(page.getByLabel("专属记忆")).toHaveValue("先给结论");
  await expect(page.getByRole("combobox", { name: "执行方式" })).toHaveValue(
    "claude",
  );
  await page.keyboard.press("Escape");
  await page.goto("/#chat");
  const editor = page.getByRole("textbox", { name: "发到主对话" });
  await editor.fill("@编");
  await page.getByRole("option", { name: /编辑.*Bot/ }).click();
  await expect(editor).toHaveValue("@编辑 ");
  await editor.fill("@编辑 整理材料");
  await page.getByRole("button", { name: "每天定时" }).click();
  await expect(editor).toHaveValue("@编辑 /daily 09:00 整理材料");
  await editor.fill("@编辑 整理材料");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByRole("option", { name: /编辑.*Bot/ }).click();
  await expect(editor).toHaveValue("@编辑 整理材料\n→ @编辑 ");
  await editor.fill("@编辑 整理材料\n→ @编辑 写出摘要");
  await expect(page.getByRole("button", { name: "并行任务" })).toBeVisible();
});

test("template suggestions are editable and survive reload without starting a job", async ({
  page,
}) => {
  await page.goto("/#chat");
  await page.getByRole("button", { name: "新建 Bot" }).click();
  const template = page.getByLabel("角色模板");
  await page.getByLabel("Bot 名称").fill("草稿");
  await template.selectOption({ label: "代码审查员" });
  await expect(page.getByRole("combobox", { name: "执行方式" })).toHaveValue(
    "claude",
  );
  await expect(
    page.getByRole("textbox", { name: "职责", exact: true }),
  ).toHaveValue(/回归/);
  await template.selectOption("0");
  await expect(page.getByLabel("Bot 名称")).toHaveValue("草稿");
  await template.selectOption({ label: "代码审查员" });
  await page.getByLabel("Bot 头像").selectOption("📚");
  await page.getByRole("button", { name: "创建 Bot" }).click();
  await expect(page.getByPlaceholder("发消息给 代码审查员")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("log")).toContainText("📚");
  await expect(page.getByRole("log").locator("article")).toHaveCount(0);
});

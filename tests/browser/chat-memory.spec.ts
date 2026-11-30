import { test, expect } from "@playwright/test";

test("Manage an explicit reporting preference across a page reload", async ({
  page,
}) => {
  await page.goto("/#settings");
  const section = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "主会话记忆" }) });
  await section.getByRole("button", { name: "添加记忆" }).click();
  await section.getByLabel("记忆类型").selectOption("preference");
  await section.getByLabel("适用对象").fill("Synthetic Iris");
  await section.getByLabel("活动关键词").fill("report");
  await section.getByLabel("记住的内容").fill("Show the total first.");
  await section.getByRole("button", { name: "保存记忆" }).click();
  const record = section
    .locator(".listrow")
    .filter({ hasText: "Synthetic Iris" });
  await expect(record).toContainText("来自设置");
  await page.reload();
  await record.getByRole("button", { name: "编辑记忆" }).click();
  await section.getByLabel("记住的内容").fill("Show two examples.");
  await section.getByRole("button", { name: "保存记忆" }).click();
  await expect(record).toContainText("Show two examples.");
  await record.getByRole("button", { name: "忘记这条" }).click();
  await expect(record).toHaveCount(0);
});

test("The reporting default displays its reach after a settings reload", async ({
  page,
}) => {
  await page.goto("/#settings");
  const section = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "主会话记忆" }) });
  await section.getByRole("button", { name: "添加记忆" }).click();
  await section.getByLabel("记忆类型").selectOption("preference");
  await section.getByLabel("此工作台的所有委托").check();
  await expect(section.getByLabel("适用对象")).toHaveCount(0);
  await section.getByLabel("记住的内容").fill("Lead with the conclusion.");
  await section.getByRole("button", { name: "保存记忆" }).click();
  const row = section
    .locator(".listrow")
    .filter({ hasText: "此工作台的所有委托" });
  await expect(row).toContainText("Lead with the conclusion.");
  await page.reload();
  await row.getByRole("button", { name: "编辑记忆" }).click();
  await expect(section.getByLabel("此工作台的所有委托")).toBeChecked();
  await row.getByRole("button", { name: "忘记这条" }).click();
  await expect(row).toHaveCount(0);
});

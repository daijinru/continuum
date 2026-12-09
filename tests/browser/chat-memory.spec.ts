import { test, expect } from "@playwright/test";

test("Selecting a memory mode saves it across reloads without another click", async ({
  page,
}) => {
  await page.goto("/#settings");
  const mode = page.getByLabel("主会话如何使用记忆");
  const original = await mode.inputValue();
  const alternatives = ["off", "suggest", "automatic"].filter(
    (item) => item !== original,
  );
  for (const choice of [...alternatives, original]) {
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/settings") &&
        r.request().method() === "PATCH",
    );
    await mode.selectOption(choice);
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(mode).toHaveValue(choice);
  }
  await expect(
    page.getByRole("button", { name: "保存使用方式", exact: true }),
  ).toHaveCount(0);
});

test("A failed mode change restores the saved choice and can be retried with a memory draft open", async ({
  page,
}) => {
  await page.goto("/#settings");
  const mode = page.getByLabel("主会话如何使用记忆");
  const original = await mode.inputValue();
  const choice = original === "off" ? "automatic" : "off";
  await page.getByRole("button", { name: "添加记忆" }).click();
  const subject = page.getByLabel("适用对象");
  await subject.fill("Unsaved draft");
  let release!: () => void;
  const pendingWrite = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/settings", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await pendingWrite;
    await route.fulfill({
      status: 503,
      json: { error: "Temporary test failure" },
    });
  });
  await mode.selectOption(choice);
  try {
    await expect(mode).toBeDisabled();
    await expect(mode).toHaveValue(choice);
  } finally {
    release();
  }
  await expect(page.getByRole("alert")).toHaveText("Temporary test failure");
  await expect(mode).toHaveValue(original);
  await expect(mode).toBeEnabled();
  await page.unroute("**/api/v1/settings");
  await mode.selectOption(choice);
  await expect(mode).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(subject).toHaveValue("Unsaved draft");
  await page.reload();
  await expect(mode).toHaveValue(choice);
  await mode.selectOption(original);
  await expect(mode).toBeEnabled();
});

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

test("Memory field help follows the type, scope and language while a draft is open", async ({
  page,
}) => {
  await page.route("**/api/v1/settings", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.data.workspaces = [];
    await route.fulfill({ response, json: payload });
  });
  await page.goto("/#memory");
  await page.getByRole("button", { name: "添加记忆" }).click();
  const kind = page.getByRole("combobox", { name: "记忆类型", exact: true });
  await expect(kind).toHaveAccessibleDescription(
    /常用项目.*项目知识.*汇报偏好/,
  );
  const subject = page.getByRole("textbox", { name: "适用对象", exact: true });
  const cue = page.getByRole("textbox", {
    name: "活动关键词（可选）",
    exact: true,
  });
  await subject.fill("示例组件");
  await expect(subject).toHaveAccessibleDescription(/子代理/);
  await expect(cue).toHaveAccessibleDescription(/中断.*留空/);
  await expect(
    page.getByRole("combobox", { name: "已授权项目", exact: true }),
  ).toHaveAccessibleDescription(/设置.*已授权项目/);
  await kind.selectOption("fact");
  const value = page.getByRole("textbox", { name: "记住的内容", exact: true });
  await expect(value).toHaveAccessibleDescription(/事实.*日志/);
  await kind.selectOption("preference");
  await expect(value).toHaveAccessibleDescription(/结论.*依据/);
  const scope = page.getByRole("checkbox", {
    name: "此工作台的所有委托",
    exact: true,
  });
  await expect(scope).toHaveAccessibleDescription(/默认/);
  await scope.check();
  await expect(subject).toHaveCount(0);
  await expect(page.getByText(/填下次提问时/)).toHaveCount(0);
  await value.fill("Start with the outcome.");
  await page.getByRole("button", { name: "切换到英文" }).click();
  const englishValue = page.getByRole("textbox", {
    name: "Remembered text",
    exact: true,
  });
  await expect(englishValue).toHaveValue("Start with the outcome.");
  await expect(englishValue).toHaveAccessibleDescription(
    /conclusion.*evidence/i,
  );
  await expect(
    page.getByRole("checkbox", {
      name: "All assignments in this profile",
      exact: true,
    }),
  ).toHaveAccessibleDescription(/default/i);
  await page.getByRole("button", { name: "Save memory", exact: true }).click();
  const record = page
    .locator(".listrow")
    .filter({ hasText: "Start with the outcome." });
  await expect(record).toBeVisible();
  await record.getByRole("button", { name: "Forget memory" }).click();
});

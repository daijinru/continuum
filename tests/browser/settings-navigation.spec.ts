import { expect, test } from "@playwright/test";

test.use({ colorScheme: "light" });

const titles = [
  "已授权项目", "连接器",
  "Bot 能力库", "运行与简报", "主会话记忆", "外观", "发送快捷键",
  "Token 用量", "执行连接", "本地服务", "主对话日志",
];

const groups = ["项目与订阅", "工作台偏好", "用量与诊断"];

for (const width of [1280, 390]) {
  test(`settings header stays usable after scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/#settings");
    const log = page.getByRole("region", { name: "主对话日志" });
    await log.scrollIntoViewIfNeeded();
    const header = page.locator(".topbar");
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(720);
    await expect(header).toBeInViewport({ ratio: 1 });
    expect((await header.boundingBox())?.y).toBe(0);
    await header.getByRole("button", { name: "切换到英文" }).click();
    await expect(header).toContainText("Settings");
    await header.getByRole("button", { name: "Toggle light and dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(720);
  });
}

test("desktop directory follows scrolling and jumps to each settings heading", async ({ page }) => {
  await page.goto("/#settings");
  const directory = page.getByRole("navigation", { name: "设置目录" });
  const buttons = directory.getByRole("button");
  const headings = page.getByRole("main").getByRole("heading", { level: 2 });
  await expect(headings).toHaveText(titles);
  await expect(page.locator(".settings-section > .settings-group-label")).toHaveText(groups);
  await expect(directory.locator(".settings-group-label")).toHaveText(groups);
  await expect(buttons).toHaveText(titles);
  const card = await page.getByRole("region", { name: "外观" }).boundingBox();
  expect((await directory.boundingBox())!.x).toBeGreaterThan(card!.x + card!.width);
  for (const title of titles) {
    const button = directory.getByRole("button", { name: title, exact: true });
    await button.click();
    await expect(page.getByRole("group", { name: title, exact: true })).toBeFocused();
    await expect(button).toHaveAttribute("aria-current", "location");
    const heading = page.getByRole("heading", { name: title, exact: true, level: 2 });
    await expect(heading).toBeInViewport({ ratio: 1 });
    const header = (await page.locator(".topbar").boundingBox())!;
    expect((await heading.boundingBox())!.y).toBeGreaterThan(header.y + header.height);
    await expect(directory).toBeInViewport({ ratio: 1 });
  }
  await page.mouse.move(500, 400);
  await page.mouse.wheel(0, -80);
  await expect(directory.getByRole("button", { name: "本地服务" })).toHaveAttribute("aria-current", "location");
  await page.getByRole("button", { name: "切换到英文" }).click();
  await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Main chat memory" })).toBeVisible();
  await expect(page).toHaveURL(/#settings$/);
});

test("narrow settings directory stays available below the header", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto("/#settings");
  const directory = page.getByRole("navigation", { name: "设置目录" });
  const select = directory.getByRole("combobox");
  await expect(select.locator("option")).toHaveText(titles);
  expect(await select.locator("optgroup").evaluateAll(nodes => nodes.map(node => node.getAttribute("label")))).toEqual(groups);
  await expect(select.locator("option:checked")).toHaveText("已授权项目");
  await select.selectOption({ label: "主对话日志" });
  await expect(select).toBeInViewport({ ratio: 1 });
  const header = (await page.locator(".topbar").boundingBox())!;
  const bar = (await directory.boundingBox())!;
  expect(bar.y).toBe(header.height);
  const log = page.getByRole("heading", { name: "主对话日志" });
  await expect(log).toBeInViewport({ ratio: 1 });
  expect((await log.boundingBox())!.y).toBeGreaterThan(bar.y + bar.height);
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, -80);
  await expect(select.locator("option:checked")).toHaveText("本地服务");
  await select.selectOption({ label: "外观" });
  await expect(page.getByRole("heading", { name: "外观" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("settings distinguishes healthy, waiting and actionable states on a narrow dark screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/v1/settings", async route => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.data.connections = [
      { id: "demo", state: "ready", detail: "Demo adapter" },
      { id: "codex", state: "unavailable", detail: "Connection check failed" },
    ];
    payload.data.worker = null;
    await route.fulfill({ response, json: payload });
  });
  await page.goto("/#settings");
  const select = page.getByRole("combobox", { name: "设置目录" });
  await select.selectOption({ label: "执行连接" });
  const section = page.getByRole("group", { name: "执行连接" });
  await expect(section.locator('[data-tone="ready"]')).toHaveText("可用");
  const unavailable = section.locator('[data-tone="attention"]');
  await expect(unavailable).toHaveText("连接不可用");
  await expect(unavailable.locator('svg[aria-hidden="true"]')).toBeVisible();
  await expect(section.getByRole("button", { name: "检查连接" })).toBeInViewport();
  await select.selectOption({ label: "本地服务" });
  await expect(page.getByRole("group", { name: "本地服务" }).locator('[data-tone="neutral"]')).toHaveText("等待首次检查");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

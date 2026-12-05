import { expect, test } from "@playwright/test";

test("设置可以恢复跟随系统，手动外观会保留到下次打开", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("link", { name: "设置", exact: true }).click();
  const system = page.getByRole("radio", { name: "跟随系统" });
  const light = page.getByRole("radio", { name: "浅色" });
  const dark = page.getByRole("radio", { name: "深色" });
  const root = page.locator("html");
  await expect(system).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "dark");

  await light.check();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(light).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "light");

  await system.check();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(system).toBeChecked();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "切换明暗主题" }).click();
  await expect(light).toBeChecked();
  await dark.check();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(dark).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "dark");
});

test("font choices survive reload and reach the workspace, messages, composer and code independently", async ({ page }) => {
  await page.route("**/api/v1/conversation", route => route.fulfill({ json: { data: [{
    id: "20000000-0000-4000-8000-000000000001", seq: 1, role: "assistant", kind: "result",
    body: "Use `git log` here.\n\n```sh\ngit log -3\n```",
    created: "2026-11-25T01:02:00Z", refs: [],
  }] } }));
  await page.goto("/#settings");
  const section = page.getByRole("region", { name: "外观" });
  const preview = section.getByRole("figure");
  await section.getByLabel("界面字体", { exact: true }).selectOption({ label: "衬线体（宋体）" });
  await expect(preview.locator("strong")).toHaveCSS("font-family", /Georgia/);
  await expect(preview.locator("p")).not.toHaveCSS("font-family", /Georgia/);
  await section.getByLabel("聊天字体", { exact: true }).selectOption({ label: "书法体（楷体）" });
  await section.getByLabel("代码字体", { exact: true }).selectOption({ label: "其他本机字体…" });
  await section.getByRole("textbox", { name: "代码字体的本机字体名称" }).fill("Courier New");
  await expect(preview.locator("p")).toHaveCSS("font-family", /Palatino/);
  await expect(preview.locator("code")).toHaveCSS("font-family", /Courier New/);

  await page.reload();
  await expect(section.getByRole("textbox", { name: "代码字体的本机字体名称" })).toHaveValue("Courier New");
  await page.getByRole("link", { name: "主对话", exact: true }).click();
  await expect(page.getByRole("heading", { name: "主对话" })).toHaveCSS("font-family", /Georgia/);
  const message = page.locator("article.assistant").filter({ hasText: "Use" });
  await expect(message.locator("p")).toHaveCSS("font-family", /Palatino/);
  await expect(page.getByRole("textbox", { name: "发到主对话" })).toHaveCSS("font-family", /Palatino/);
  await expect(message.locator("p code")).toHaveCSS("font-family", /Courier New/);
  await expect(message.locator("pre code")).toHaveCSS("font-family", /Courier New/);
});

test("appearance controls fit a narrow window and support keyboard selection", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#settings");
  await page.getByRole("button", { name: "切换到英文" }).click();
  const section = page.getByRole("region", { name: "Appearance" });
  await section.getByRole("radio", { name: "Follow system" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(section.getByRole("radio", { name: "Light mode" })).toBeChecked();
  await section.getByRole("combobox", { name: "Code font" }).selectOption("courier");
  await expect(section.locator("code")).toHaveCSS("font-family", /Courier/);
  await section.getByRole("combobox", { name: "Code font" }).selectOption("mono");
  await expect(section.locator("code")).toHaveCSS("font-family", /ui-monospace/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

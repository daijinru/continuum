import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

test("switch languages without losing the draft or translating stored messages", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Main chat" })).toBeVisible();
  const draft = "给 Lena 的 notes";
  await page.getByRole("textbox", { name: "Message main chat" }).fill(draft);
  await page
    .getByRole("button", { name: "Switch to Simplified Chinese" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("textbox", { name: "发到主对话" })).toHaveValue(
    draft,
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "主对话" })).toBeVisible();
  await expect(page.getByRole("button", { name: "切换到英文" })).toHaveText("中");
  await page.getByRole("button", { name: "切换到英文" }).click();
  await page.getByRole("button", { name: "Check progress" }).click();
  await expect(page.locator("article.user").last()).toContainText(
    "How is everything going?",
  );
  await expect(page.locator("article.assistant").last()).toContainText(
    /Last run|Queued|Awaiting|Next:|No assignments|Waiting|No runs/i,
  );
  await expect(
    page.getByRole("textbox", { name: "Message main chat" }),
  ).toHaveValue(draft);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Workspace settings" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("button", { name: "Switch to Simplified Chinese" })).toHaveText("EN");
});

test("the icon stays next to the theme toggle on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/v1/conversation/work-status", (route) =>
    route.fulfill({
      json: { data: { kind: "decision", count: 12, targetId: null } },
    }),
  );
  await page.goto("/");
  const language = page.getByRole("button", {
    name: "Switch to Simplified Chinese",
  });
  const theme = page.getByRole("button", {
    name: "Toggle light and dark theme",
  });
  await expect(page.locator(".work-status")).toBeVisible();
  await expect(language).toHaveText("EN");
  await expect(
    language.locator("xpath=following-sibling::*[1]"),
  ).toHaveAccessibleName("Toggle light and dark theme");
  await theme.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(language).toBeInViewport({ ratio: 1 });
  await expect(theme).toBeInViewport({ ratio: 1 });
  await language.click();
  await expect(page.getByRole("button", { name: "切换到英文" })).toBeInViewport(
    { ratio: 1 },
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

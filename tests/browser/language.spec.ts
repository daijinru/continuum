import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

for (const { kind, href, en, zh } of [
  {
    kind: "decision",
    href: "#inbox",
    en: "12 awaiting a decision",
    zh: "12 项待你决定",
  },
  { kind: "working", href: "#monitor", en: "12 running", zh: "12 项执行中" },
]) {
  test(`all chat actions fit beside a ${kind} status in both languages`, async ({
    page,
  }) => {
    await page.route("**/api/v1/conversation/work-status", (route) =>
      route.fulfill({ json: { data: { kind, count: 12, targetId: null } } }),
    );
    await page.goto("/#chat");
    const bar = page.getByRole("banner");
    for (const label of [en, zh]) {
      if (label === zh)
        await bar
          .getByRole("button", { name: "Switch to Simplified Chinese" })
          .click();
      const status = bar.getByRole("link", { name: label, exact: true });
      await expect(status).toHaveAttribute("href", href);
      // The sidebar reappears at 681px and reduces the space available for actions.
      for (const width of [
        320, 361, 373, 375, 420, 561, 680, 681, 768, 800, 900, 901,
      ]) {
        await page.setViewportSize({ width, height: 812 });
        const outside = await bar.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll("a, button, h1")]
            .filter((action) => {
              const r = action.getBoundingClientRect();
              if (!r.width) return !action.matches(".mobile");
              return (
                r.left < box.left ||
                r.right > box.right ||
                r.top < box.top ||
                r.bottom > box.bottom
              );
            })
            .map(
              (action) =>
                action.getAttribute("aria-label") || action.textContent,
            );
        });
        expect.soft(outside, label + " at " + width).toEqual([]);
        expect
          .soft(await page.evaluate(() => document.documentElement.scrollWidth))
          .toBe(width);
      }
    }
  });
}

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

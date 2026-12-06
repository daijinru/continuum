import { expect, test } from "@playwright/test";

test.use({ colorScheme: "light" });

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

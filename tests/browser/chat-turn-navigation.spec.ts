import { expect, test } from "@playwright/test";

for (const width of [1280, 375]) {
  test(`browse, preview and jump to an unloaded chat turn at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    const rows = Array.from({ length: 200 }, (_, i) => ({
      id: "msg-" + i, seq: i + 1, role: i % 2 ? "assistant" : "user",
      kind: i % 2 ? "answer" : "message", created: "2026-12-06T08:00:00Z", refs: [],
      body: (i % 2 ? "回复 " : "提问 ") + Math.floor(i / 2),
      reply_to: i % 2 ? "msg-" + (i - 1) : null,
    }));
    let historyReads = 0, outlineReads = 0;
    await page.route(/\/api\/v1\/conversation(?:\?|$)/, route => {
      const before = new URL(route.request().url()).searchParams.get("before");
      if (before) historyReads++;
      return route.fulfill({ headers: { "X-Conversation-Version": "200" },
        json: { data: rows.filter(row => !before || row.seq < Number(before)).slice(-80) } });
    });
    await page.route("**/conversation/changes?*", route =>
      route.fulfill({ json: { data: { version: 200, rows: [], more: false } } }));
    await page.route("**/conversation/turns?*", route => {
      outlineReads++;
      if (width === 1280 && outlineReads === 2) return route.fulfill({ status: 503, json: { error: "offline" } });
      const before = Number(new URL(route.request().url()).searchParams.get("before"));
      const all = rows.filter(r => r.role === "user" && r.seq < before);
      return route.fulfill({ json: { data: { more: all.length > 50, turns: all.slice(-50).map(r => ({
        id: r.id, seq: r.seq, prompt: r.body, reply: rows[r.seq].body,
      })) } } });
    });
    await page.goto("/#chat");
    const nav = page.getByRole("navigation", { name: "对话目录" });
    const toggle = nav.getByRole("button", { name: "对话目录", exact: true });
    const button = (n: number) => nav.getByRole("button", { name: "跳到提问：提问 " + n, exact: true });
    await page.getByRole("textbox", { name: "发到主对话" }).fill("草稿保留");
    await expect(page.locator('[data-message-id="msg-199"]')).toBeInViewport();
    if (width > 680) {
      await expect(button(99)).toHaveAttribute("aria-current", "location");
      await button(98).hover();
      await expect(nav.getByRole("tooltip")).toHaveText("提问 98回复 98");
    }
    await toggle.click();
    await expect(button(98)).toContainText("回复 98");
    await nav.getByRole("button", { name: "更早的提问" }).click();
    await expect(button(10)).toBeVisible();
    expect(outlineReads).toBe(1);
    expect(historyReads).toBe(0);
    if (width === 1280) {
      await nav.getByRole("button", { name: "更早的提问" }).click();
      await nav.getByRole("button", { name: /点击重试/ }).click();
      await expect(button(0)).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(historyReads).toBe(0);
    }
    await button(10).focus();
    await page.keyboard.press("Enter");
    const original = page.locator('[data-message-id="msg-20"]');
    await expect(original).toBeFocused();
    await expect(original).toBeInViewport();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(historyReads).toBe(2);
    await expect(page.getByRole("textbox", { name: "发到主对话" })).toHaveValue("草稿保留");
    if (width <= 680) await toggle.click();
    await expect(button(10)).toHaveAttribute("aria-current", "location");
    if (width <= 680) await page.keyboard.press("Escape");
    const stream = page.locator(".chat-stream");
    await stream.hover();
    await expect(async () => {
      await page.mouse.wheel(0, 30000);
      await expect(page.locator('[data-message-id="msg-199"]')).toBeInViewport({ ratio: 1, timeout: 500 });
    }).toPass({ timeout: 5000 });
    if (width <= 680) await toggle.click();
    await expect(button(99)).toHaveAttribute("aria-current", "location");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

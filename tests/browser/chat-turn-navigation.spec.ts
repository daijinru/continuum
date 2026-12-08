import { expect, test } from "@playwright/test";

for (const width of [1280, 375]) {
  test(`wrapped outline previews fit inside their clickable rows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const topics = [
      ["周报里的「已完成」和「待跟进」应该如何划分？给我一个跨周任务的例子。", "可以按交付结果划分。比如上周完成了初稿，这周还要确认反馈，就把初稿和反馈分别放入对应栏目。"],
      ["How can I find the original discussion after reading several weeks of project updates?", "Open the outline, find the question by its title, and select it to return to the conversation."],
      ["我想比较两个方案，先列出它们对排期和人手的要求，再解释各自适合哪种情况。", "先看交付时间和可用人手。下面把两个方案的前提放在一起，方便逐项核对。"],
    ];
    const rows = Array.from({ length: 48 }, (_, i) => {
      const n = Math.floor(i / 2);
      return {
        id: "msg-" + i, seq: i + 1, role: i % 2 ? "assistant" : "user",
        kind: i % 2 ? "answer" : "message", created: "2026-12-06T08:00:00Z", refs: [],
        body: (i % 2 ? "" : `${n + 1}. `) + topics[n % topics.length][i % 2],
        reply_to: i % 2 ? "msg-" + (i - 1) : null,
      };
    });
    await page.route("**/api/v1/conversation", route => route.fulfill({
      headers: { "X-Conversation-Version": "48" }, json: { data: rows },
    }));
    await page.route("**/conversation/changes?*", route => route.fulfill({
      json: { data: { version: 48, rows: [], more: false } },
    }));
    await page.goto("/#chat");
    const nav = page.getByRole("navigation", { name: "对话目录" });
    const toggle = nav.getByRole("button", { name: "对话目录", exact: true });
    await expect(page.locator('[data-message-id="msg-47"]')).toBeInViewport();
    if (width > 680) {
      const history = await page.locator(".chat-stream").boundingBox();
      const panel = await nav.locator(".turn-nav-panel").boundingBox();
      const above = panel!.y - history!.y;
      const below = history!.y + history!.height - panel!.y - panel!.height;
      expect(above).toBeGreaterThan(0);
      expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    }
    await toggle.click();
    const entries = nav.getByRole("button", { name: /^跳到提问/ });
    await expect(entries).toHaveCount(24);
    const overflow = await entries.evaluateAll(buttons => buttons.flatMap((button, i) => {
      const row = button.getBoundingClientRect();
      const title = button.querySelector("strong")!.getBoundingClientRect();
      const reply = button.querySelector("small")!.getBoundingClientRect();
      const next = buttons[i + 1]?.getBoundingClientRect();
      if (title.top >= row.top - 1 && title.bottom <= reply.top + 1 &&
          reply.bottom <= row.bottom + 1 && (!next || row.bottom <= next.top + 1)) return [];
      return [{ i, rowHeight: row.height, previewHeight: reply.bottom - title.top }];
    }));
    expect(overflow.slice(0, 1), "Title and reply must fit within the same clickable row").toEqual([]);
    const header = await toggle.boundingBox();
    const list = nav.locator(".turn-entries");
    await list.evaluate(el => { el.scrollTop = 0; });
    await entries.last().scrollIntoViewIfNeeded();
    expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await toggle.boundingBox()).toEqual(header);
    await entries.last().click();
    await expect(page.locator('[data-message-id="msg-46"]')).toBeFocused();
  });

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
      await expect(button(99).locator(".turn-dot")).toBeInViewport({ ratio: 1 });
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

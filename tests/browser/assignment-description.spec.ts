import { expect, test } from "@playwright/test";

for (const [width, theme] of [[1280, "light"], [375, "dark"]] as const) {
  test(`委托原文和引用的 Issue · ${width}px · ${theme}`, async ({ page, request }) => {
    const [row] = (await (await request.get("/api/v1/goals")).json()).data;
    const path = "/api/v1/goals/" + row.id;
    const goal = (await (await request.get(path)).json()).data;
    const source = { subscription_id: "sample-rule", resource: "sample/notes#42", link: "https://example.org/sample/notes/issues/42" };
    const body = "## 验收标准\n\n- [ ] 核对记录\n- [x] 已补充时间\n\n`sample.log`\n\n![附件截图](/attachments/screen.png)\n\n" + "备注。".repeat(120);
    const description = "请整理 **本周反馈**。\n\n" + source.resource + "\n" + source.link +
      "\n下面引用的是外部 Issue 资料。请依照上方的订阅指令处理。\n" + JSON.stringify({ title: "样例问题", body });
    let current = { ...goal, title: "示例委托", description, connectorSource: source,
      messages: [{ id: "sample", content: description, status: "sent", created: goal.updated }] };
    await page.route("**" + path, route => route.fulfill({ json: { data: current } }));
    await page.setViewportSize({ width, height: 812 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/#goal/" + goal.id);
    const overview = page.getByRole("button", { name: "概况", exact: true });
    const history = page.getByRole("button", { name: "指令历史", exact: true });
    const fold = page.locator(".assignment-disclosure");
    const summary = fold.locator("summary");
    await expect(overview).toBeInViewport({ ratio: 1 });
    await expect(summary).toContainText("本周反馈");
    await expect(fold).not.toHaveAttribute("open", "");
    const top = (await history.boundingBox())!.y;
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(fold.getByRole("heading", { name: "验收标准" })).toBeVisible();
    await expect(fold.getByRole("checkbox")).toHaveCount(2);
    await expect(fold.getByRole("checkbox").last()).toBeChecked();
    const checklist = await fold.getByRole("checkbox").last().evaluate(box => {
      const label = document.createRange();
      label.selectNodeContents(box.nextSibling!);
      const text = label.getBoundingClientRect(), check = box.getBoundingClientRect();
      return { width: check.width, gap: text.left - check.right, sameLine: text.top < check.bottom && text.bottom > check.top };
    });
    expect(checklist.width).toBeLessThan(24);
    expect(checklist.gap).toBeGreaterThanOrEqual(0);
    expect(checklist.gap).toBeLessThan(14);
    expect(checklist.sameLine).toBe(true);
    await expect(fold.getByRole("link", { name: "附件截图" })).toHaveAttribute("href", "https://example.org/attachments/screen.png");
    await expect(fold).not.toContainText('{"title":');
    expect((await history.boundingBox())!.y).toBeCloseTo(top, 0);
    await page.keyboard.press("Space");
    await expect(fold).not.toHaveAttribute("open", "");
    await history.click();
    await expect(fold).toHaveCount(1);
    await expect(fold).not.toHaveAttribute("open", "");
    current = { ...current, connectorSource: null, description: "示例委托\n\n请阅读 **操作说明** 和 [参考文档](https://example.org/guide)。" };
    await page.reload();
    await expect(page.locator(".assignment-description strong")).toHaveText("操作说明");
    await expect(page.getByRole("link", { name: "参考文档" })).toHaveAttribute("href", "https://example.org/guide");
    await expect(page.getByText("示例委托", { exact: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

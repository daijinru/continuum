import { test, expect } from "@playwright/test";

test("打开设置时按需查看模型目录、执行档位与用量", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/v1/models", (route) => {
    reads++;
    const model = "sample-text";
    return route.fulfill({
      json: {
        data: {
          models: [
            { id: model, name: model, efforts: ["low", "medium", "high"] },
          ],
          choices: {
            light: { model, effort: "low" },
            standard: { model, effort: "medium" },
            deep: { model, effort: "high" },
          },
          recent: [
            {
              kind: "筛选",
              workload: "light",
              model,
              effort: "low",
              fallback: 0,
              started: "2026-11-26T09:00:00Z",
              finished: "2026-11-26T09:00:02Z",
              total: 123,
              outcome: "succeeded",
            },
          ],
        },
      },
    });
  });
  await page.goto("/#settings");
  const toggle = page.getByText("自动选模与用量记录", { exact: true });
  await expect(toggle).toBeVisible();
  expect(reads).toBe(0);
  await toggle.click();
  await expect(page.getByText(/2\.0 秒.*123 tokens/)).toBeVisible();
  await page.getByText("可用文本模型（1）").click();
  await expect(
    page.getByText("sample-text · low / medium / high"),
  ).toBeVisible();
});

test("紧凑列表突出待处理状态，详细视图保留最近一轮的执行数据", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-26T08:59:00Z") });
  await page.clock.pauseAt(new Date("2026-11-26T09:00:05Z"));
  await page.setViewportSize({ width: 390, height: 844 });
  const goal = {
    description: "",
    provider: "codex",
    state: "active",
    updated: "2026-11-26T09:00:00Z",
    latestCreated: "2026-11-26T09:00:00Z",
    latestFinished: null,
    latestTokens: null,
  };
  await page.route("**/api/v1/goals", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            ...goal,
            id: "one",
            title: "核对各项目的本周更新并整理所有需要我决定的事项".repeat(3),
            latest: "running",
            latestModel: "sample-deep",
            latestEffort: "high",
            latestTokens: 0,
          },
          {
            ...goal,
            id: "two",
            title: "旧委托",
            latest: "succeeded",
            latestTokens: 1234,
            latestFinished: "2026-11-26T09:01:13Z",
            latestModel: null,
            latestEffort: null,
          },
          { ...goal, id: "pending", title: "等待决定", latest: "waiting_approval", pending: 2 },
          { ...goal, id: "failed", title: "导出周报", latest: "failed" },
          { ...goal, id: "paused", title: "暂停的委托", state: "paused", latest: null },
          {
            ...goal,
            id: "lost",
            title: "待核对",
            latest: "unknown",
          },
          {
            ...goal,
            latestCreated: null,
            id: "three",
            title: "新委托",
            latest: null,
            latestModel: null,
            latestEffort: null,
          },
        ],
      },
    }),
  );
  await page.goto("/#goals");
  const compact = page.locator('[data-view="compact"]');
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(compact.locator('[href="#goal/pending"]')).toContainText("2 项待你决定");
      await expect(compact.locator('[href="#goal/failed"]')).toContainText("运行失败");
      await expect(compact.locator('[href="#goal/one"]')).toContainText("执行中");
      await expect(compact.locator('[href="#goal/paused"]')).not.toContainText("可启动首轮任务");
      await expect(compact.locator('[href="#goal/three"]')).toContainText("可启动首轮任务");
      await expect(compact.locator("time").first()).toHaveAttribute("datetime", goal.updated);
      await expect(compact).not.toContainText(/最近一轮|sample-deep|tokens|已用时/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  await page.getByRole("button", { name: "详细视图" }).click();
  await expect(page.locator('a[href="#goal/one"]')).toContainText(
    "最近一轮 · sample-deep · 推理强度 high · 0 tokens · 已用时 5.0 秒",
  );
  await expect(page.locator('a[href="#goal/two"]')).toContainText(
    "模型未记录 · 推理强度未记录 · 1,234 tokens · 耗时 1 分 13 秒",
  );
  await expect(page.locator('a[href="#goal/lost"]')).toContainText("用量未报告 · 耗时待确认");
  await expect(page.locator('a[href="#goal/three"]')).not.toContainText(
    "最近一轮",
  );
  await page.clock.fastForward(2000);
  await expect(page.locator('a[href="#goal/one"]')).toContainText("已用时 7.0 秒");
  await expect(page.locator('a[href="#goal/two"]')).toContainText("耗时 1 分 13 秒");
});

test("消息理解和新委托可以分别选择 Claude Code", async ({ page }) => {
  let saved: Record<string, string> = {};
  const settings = await (await page.request.get("/api/v1/settings")).json();
  await page.route("**/api/v1/settings", async (route) => {
    if (route.request().method() === "PATCH") {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { data: saved } });
    }
    await route.fulfill({ json: { data: { ...settings.data, ...saved } } });
  });
  await page.goto("/#settings");
  const section = page.getByRole("group", { name: "执行连接" });
  const chat = section.getByLabel("消息理解与热榜筛选");
  const work = section.getByLabel("新委托执行");
  await expect(chat).toHaveValue("codex");
  await expect(work).toHaveValue("codex");
  await chat.selectOption("claude");
  await section.getByRole("button", { name: "保存执行器设置" }).click();
  await expect
    .poll(() => saved)
    .toEqual({ chatProvider: "claude", workProvider: "codex" });
  await page.reload();
  await expect(chat).toHaveValue("claude");
  await expect(work).toHaveValue("codex");
});

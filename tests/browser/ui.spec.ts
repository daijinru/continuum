import { test, expect } from "@playwright/test";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
test("工作台流程、主题、移动端、七个验收截图与控制台", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const shot = (name: string) =>
    page.screenshot({
      path: join(
        process.env.SCREENSHOT_DIR || "docs/screenshots",
        name + ".png",
      ),
      fullPage: true,
    });
  await page.goto("/#today");
  await expect(page.getByRole("heading", { name: "今日简报" })).toBeVisible();
  await expect(page.getByText("地图渲染通过验证")).toBeVisible();
  await shot("today");
  await page.getByRole("link", { name: "审阅请求" }).click();
  await page.getByText("核对原始请求与范围", { exact: true }).click();
  await expect(
    page.getByText("demo.preview.publish", { exact: false }),
  ).toBeVisible();
  await shot("inbox-pending");
  await page.getByRole("button", { name: "仅允许这一次" }).click();
  await expect(
    page.getByText("本次请求已关闭。", { exact: false }),
  ).toBeVisible();
  await shot("inbox-completed");
  await page
    .getByRole("link", { name: "开发战棋游戏原型", exact: true })
    .click();
  await page.getByText("原始要求与验收记录", { exact: true }).click();
  await expect(page.getByText("can render map", { exact: true })).toBeVisible();
  await shot("goal");
  await page.getByRole("button", { name: "更多工具" }).click();
  await page.getByRole("link", { name: "活动记录", exact: true }).click();
  await page.getByText("演示任务已完成", { exact: true }).click();
  await expect(page.getByRole("link", { name: "打开运行详情" })).toBeVisible();
  await shot("activity");
  await page.getByRole("button", { name: "更多工具" }).click();
  await page.locator("#navigation").getByRole("link", { name: "今日简报" }).click();
  await expect(
    page.getByText("寻路修复通过回归测试", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "标记已读" }).click();
  await expect(
    page.getByRole("heading", { name: "暂无重要变化" }),
  ).toBeVisible();
  await shot("today-quiet");
  await page.getByRole("link", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "检查连接" }).click();
  await expect(page.getByText("连接不可用", { exact: true })).toBeVisible();
  await shot("disconnected");
  const projectPath = mkdtempSync(join(tmpdir(), "continuum-ui-project-"));
  const projects = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "已授权项目" }) });
  await expect(projects).not.toContainText("demo-project");
  await projects.getByLabel("项目名称").fill("界面测试项目");
  await projects.getByLabel("项目目录的绝对路径").fill(projectPath);
  await projects.getByRole("button", { name: "授权项目" }).click();
  await expect(
    projects.getByText("界面测试项目", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "我的委托", exact: true }).click();
  await page.getByRole("button", { name: "高级创建" }).click();
  await page.getByLabel("目标名称").fill("浏览器验收");
  await page.getByLabel("预期结果").fill("验证可交互流程");
  await page.getByLabel("验收条件").fill("通过检查");
  const workspace = page.getByLabel("允许使用的项目目录");
  await workspace.selectOption(
    await workspace
      .getByRole("option", {
        name: new RegExp(projectPath.split("/").at(-1)! + "$"),
      })
      .elementHandle(),
  );
  await page.getByRole("button", { name: "创建目标" }).click();
  await expect(page.getByRole("heading", { name: "浏览器验收" })).toBeVisible();
  await page.getByRole("button", { name: "开始运行" }).click();
  await page.getByRole("button", { name: "管理委托" }).click();
  await expect(page.getByRole("button", { name: "中断本轮" })).toBeVisible();
  await page.getByRole("button", { name: "跟进目标" }).click();
  await page.getByLabel("发到主对话").fill("进度怎么样了？");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.locator(".chat-message.assistant").last()).toContainText(
    "浏览器验收",
  );
  await page.getByRole("button", { name: "切换明暗主题" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "切换导航" }).click();
  await page.getByRole("button", { name: "更多工具" }).click();
  await page.locator("#navigation").getByRole("link", { name: "今日简报" }).click();
  await expect(page.getByRole("heading", { name: "今日简报" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
for (const width of [1440, 390]) {
  test(`侧栏常用入口和更多工具（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/#chat");
    const menu = page.getByRole("button", { name: "切换导航" });
    if (width === 390) await menu.click();
    const sidebar = page.locator("#navigation");
    await expect(sidebar.getByRole("link", { name: "主对话", exact: true })).toBeVisible();
    const bottom = sidebar.locator(".aside-bottom");
    const more = bottom.getByRole("button", { name: "更多工具" });
    const tools = bottom.locator("[popover]");
    await expect(bottom.getByRole("link")).toHaveText(["收件箱", "我的委托", "设置"]);
    await expect(bottom.getByText("本地服务在线")).toBeAttached();
    await expect(bottom.getByText("本地服务在线")).toBeHidden();
    const settings = bottom.getByRole("link", { name: "设置" });
    expect((await more.boundingBox())!.y).toBe((await settings.boundingBox())!.y);
    const inbox = sidebar.getByRole("link", { name: "收件箱" });
    await inbox.click();
    await expect(page).toHaveURL(/#inbox$/);
    if (width === 390) await menu.click();
    await expect(inbox).toHaveAttribute("aria-current", "page");
    await more.click();
    await expect(tools.getByRole("link")).toHaveText([
      "今日简报", "活动记录", "运行监测本地服务在线", "权限中心", "记忆管理",
    ]);
    await expect(tools).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(tools).toBeHidden();
    await expect(more).toBeVisible();
    await more.click();
    const memory = tools.getByRole("link", { name: "记忆管理" });
    await memory.click();
    await expect(page).toHaveURL(/#memory$/);
    await expect(tools).toBeHidden();
    if (width === 390) await menu.click();
    await more.click();
    await expect(memory).toHaveAttribute("aria-current", "page");
  });
}

test("英文侧栏在服务断开时保留连接提示", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.route("**/api/v1/stream?*", route => route.abort());
  await page.goto("/#chat");
  await page.getByRole("button", { name: "切换到英文" }).click();
  const bottom = page.locator(".aside-bottom");
  await expect(bottom.getByRole("status")).toHaveText("Connecting to local service");
  await bottom.getByRole("button", { name: "More tools" }).click();
  await expect(bottom.getByRole("link", { name: "Run monitor", exact: true })).toBeVisible();
  await expect(bottom.locator("[popover]")).toBeInViewport({ ratio: 1 });
});

test("实时流断开后从 Last-Event-ID 重放持久化事件", async ({ request }) => {
  const activity = (
    await (await request.get("/api/v1/activity?cursor=0")).json()
  ).data;
  expect(activity.length).toBeGreaterThan(2);
  async function read(cursor: number, header?: string) {
    const controller = new AbortController();
    const res = await fetch(
      "http://127.0.0.1:4389/api/v1/stream?cursor=" + cursor,
      {
        headers: header ? { "Last-Event-ID": header } : {},
        signal: controller.signal,
      },
    );
    const reader = res.body!.getReader();
    let data = "";
    try {
      while (!data.includes("event: change")) {
        const chunk = await reader.read();
        data += new TextDecoder().decode(chunk.value);
      }
    } finally {
      controller.abort();
    }
    return Number(/id: (\d+)/.exec(data)![1]);
  }
  const first = await read(0);
  const second = await read(0, String(first));
  expect(second).toBe(activity.find((e: { seq: number }) => e.seq > first).seq);
});

test("我的委托默认紧凑，两种视图都能打开详情并记住选择", async ({ page }) => {
  await page.goto("/#goals");
  const compact = page.getByRole("button", { name: "紧凑视图" });
  const detailed = page.getByRole("button", { name: "详细视图" });
  const rows = page.locator(".goalcard");
  const first = rows.first();
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await expect(first).toBeVisible();
  const links = () =>
    rows.evaluateAll((items) => items.map((a) => a.getAttribute("href")));
  const compactLinks = await links();
  const compactHeight = await first.evaluate((row) => row.clientHeight);
  const title = await first.getByRole("heading").innerText();
  await first.click();
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await page.goBack();

  await detailed.click();
  await expect(first.locator(".provider")).toBeVisible();
  expect(await links()).toEqual(compactLinks);
  expect(await first.evaluate((row) => row.clientHeight)).toBeGreaterThan(
    compactHeight,
  );
  await first.click();
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await page.goBack();
  await page.reload();
  await expect(detailed).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await compact.click();
  await expect(first.locator(".provider")).toHaveCount(0);
  await expect(first).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

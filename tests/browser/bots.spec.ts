import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveBot } from "../../apps/api/src/bots.ts";
import { createServer } from "../../apps/api/src/server.ts";
import { test, expect } from "@playwright/test";

test("create and reopen a Bot with its own CLI and notes", async ({ page }) => {
  await page.goto("/#chat");
  await page.getByRole("button", { name: "新建 Bot" }).click();
  await page.getByLabel("Bot 名称").fill("编辑");
  await page
    .getByRole("textbox", { name: "职责", exact: true })
    .fill("整理报告");
  await page.getByText("高级设置", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "允许主会话按职责自动分派新委托" })
    .check();
  await page.getByLabel("每日运行上限").fill("3");
  await page.getByLabel("每日 token 阈值").fill("5000");
  await page.getByLabel("专属记忆").fill("先给结论");
  await page.getByLabel("仅私聊资料").fill("我的个人草稿");
  await page.getByRole("radio", { name: "Claude Code" }).check();
  await page.getByRole("button", { name: "创建 Bot" }).click();
  await expect(page.getByPlaceholder("发消息给 编辑")).toBeVisible();
  await page.reload();
  await expect(page.getByText("整理报告")).toBeVisible();
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "允许主会话按职责自动分派新委托" }),
  ).toBeChecked();
  await expect(page.getByLabel("每日运行上限")).toHaveValue("3");
  await expect(page.getByLabel("每日 token 阈值")).toHaveValue("5000");
  await expect(page.getByLabel("专属记忆")).toHaveValue("先给结论");
  await expect(page.getByLabel("仅私聊资料")).toHaveValue("我的个人草稿");
  await expect(page.getByText(/已有专属记忆用于私聊/)).toBeVisible();
  await expect(page.getByRole("radio", { name: "Claude Code" })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.goto("/#chat");
  const editor = page.getByRole("textbox", { name: "发到主对话" });
  await editor.fill("@编");
  await page.getByRole("option", { name: /编辑.*Bot/ }).click();
  await expect(editor).toHaveValue("@编辑 ");
  await editor.fill("@编辑 整理材料");
  await page.getByRole("button", { name: "每天定时" }).click();
  await expect(editor).toHaveValue("@编辑 /daily 09:00 整理材料");
  await editor.fill("@编辑 整理材料");
  await page.getByRole("button", { name: "下一步" }).click();
  await page.getByRole("option", { name: /编辑.*Bot/ }).click();
  await expect(editor).toHaveValue("@编辑 整理材料\n→ @编辑 ");
  await editor.fill("@编辑 整理材料\n→ @编辑 写出摘要");
  await expect(page.getByRole("button", { name: "并行任务" })).toBeVisible();
});

test("template suggestions are editable and survive reload without starting a job", async ({
  page,
}) => {
  await page.goto("/#chat");
  await page.getByRole("button", { name: "新建 Bot" }).click();
  const template = page.getByLabel("角色模板");
  await page.getByLabel("Bot 名称").fill("草稿");
  await template.selectOption({ label: "代码审查员" });
  await expect(page.getByRole("radio", { name: "Claude Code" })).toBeChecked();
  await expect(
    page.getByRole("textbox", { name: "职责", exact: true }),
  ).toHaveValue(/回归/);
  await template.selectOption("0");
  await expect(page.getByLabel("Bot 名称")).toHaveValue("草稿");
  await template.selectOption({ label: "代码审查员" });
  await page.getByLabel("Bot 头像").selectOption("📚");
  await page.getByRole("button", { name: "创建 Bot" }).click();
  await expect(page.getByPlaceholder("发消息给 代码审查员")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("log")).toContainText("📚");
  await page.getByRole("button", { name: "规划第一项任务" }).click();
  await expect(page.getByPlaceholder("发消息给 代码审查员")).toHaveValue(
    /预期成果/,
  );
  await expect(page.getByRole("log").locator("article")).toHaveCount(0);
});

test("combine a project with a local folder and switch primary without granting global access", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "bot-folder-ui-"));
  const server = await createServer({ home, worker: false, seed: false });
  try {
    const project = server.db.workspace(mkdtempSync(join(home, "app")), "App");
    const path = mkdtempSync(join(home, "notes"));
    const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page.getByRole("button", { name: "新建 Bot" }).click();
    await page.getByLabel("角色模板").selectOption({ label: "研发工程师" });
    await page.getByText("工作目录", { exact: true }).click();
    await page
      .getByRole("combobox", { name: "已授权项目" })
      .selectOption(project.path);
    await page.getByText("添加本地目录", { exact: true }).click();
    await page.getByLabel("项目目录的绝对路径").fill(path);
    await page.getByRole("button", { name: "添加目录", exact: true }).click();
    await page.getByRole("button", { name: "设为主目录" }).click();
    await page
      .getByRole("combobox", { name: /目录权限/ })
      .first()
      .selectOption("rw");
    await page.getByRole("button", { name: "创建 Bot" }).click();
    await expect(page.getByPlaceholder("发消息给 研发工程师")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("log")).toContainText("主目录 · 读写");
    await page.getByRole("button", { name: "了解目录结构" }).click();
    await expect(page.getByPlaceholder("发消息给 研发工程师")).toHaveValue(
      /不要修改文件/,
    );
    expect(server.db.all("SELECT * FROM user_messages")).toHaveLength(0);
    expect(server.db.all("SELECT * FROM agent_runs")).toHaveLength(0);
    await page.getByRole("button", { name: "编辑 Bot" }).click();
    await page.getByText("工作目录", { exact: true }).click();
    const access = page.getByRole("combobox", { name: /目录权限/ });
    await expect(access.first()).toHaveValue("rw");
    await expect(access.first()).toHaveAccessibleName(/notes/);
    await expect(access.last()).toHaveValue("ro");
    const notice = page
      .getByRole("status")
      .filter({ hasText: "新的 CLI 会话" });
    await expect(notice).toHaveCount(0);
    await access.last().selectOption("rw");
    await expect(notice).toBeVisible();
    await access.last().selectOption("ro");
    await expect(notice).toHaveCount(0);
    await page.getByLabel("Bot 名称").fill("应用研发");
    await page.getByRole("button", { name: "保存设置" }).click();
    await expect(page.getByPlaceholder("发消息给 应用研发")).toBeVisible();
    await page.reload();
    await expect(page.getByPlaceholder("发消息给 应用研发")).toBeVisible();
    expect(server.db.projects()).toHaveLength(1);
  } finally {
    const closing = server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home, { recursive: true, force: true });
  }
});

test("Main Bot settings persist in main chat with no custom Bot", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "main-bot-ui-"));
  const server = await createServer({ home, worker: false, seed: false });
  try {
    const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const project = server.db.workspace(
      mkdtempSync(join(home, "project")),
      "MainApp",
    );
    const open = page.getByRole("button", { name: "主 Bot 设置" });
    await open.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "职责" }).fill("项目助手");
    await expect(
      dialog.getByRole("button", { name: "保存设置" }),
    ).toBeInViewport({ ratio: 1 });
    const executor = dialog.getByRole("combobox", { name: "默认执行器" });
    await expect(executor).toHaveValue("codex");
    await expect(
      dialog.getByLabel(/对话模型|执行模型|新委托执行|消息理解与热榜筛选/),
    ).toHaveCount(0);
    await executor.selectOption("claude");
    await dialog.getByLabel("每日运行上限").fill("10");
    await dialog.getByLabel("每日 token 阈值").fill("3000");
    await dialog
      .getByRole("combobox", { name: "已授权项目" })
      .selectOption(project.path);
    await dialog.getByRole("button", { name: "保存设置" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await open.click();
    await expect(dialog.getByRole("textbox", { name: "职责" })).toHaveValue(
      "项目助手",
    );
    await expect(executor).toHaveValue("claude");
    await expect(dialog.getByLabel("每日运行上限")).toHaveValue("10");
    await expect(dialog.getByLabel("每日 token 阈值")).toHaveValue("3000");
    await expect(dialog.getByText(/对话与筛选 0 次/)).toBeVisible();
    await expect(
      dialog.getByRole("combobox", { name: /目录权限/ }),
    ).toHaveValue("ro");
    expect(server.db.all("SELECT * FROM custom_bots")).toHaveLength(0);
    expect(server.db.all("SELECT * FROM agent_runs")).toHaveLength(0);
  } finally {
    await server.app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

for (const [width, theme] of [
  [1120, "light"],
  [375, "dark"],
] as const) {
  test(`Bot chat and editor keep actions visible at ${width}px in ${theme} mode`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: theme });
    const bot = {
      id: "00000000-0000-4000-8000-000000000042",
      name: "研发工程师",
      avatar: "🧑‍💻",
      role: "实现需求，运行相关测试，说明改动和验证结果。",
      provider: "codex",
      memory: "",
      folders: [{ path: "/Projects/continuum", writable: true }],
      dailyRuns: 20,
      todayRuns: 3,
      dailyTokens: 0,
      todayTokens: 654321,
    };
    const messages: object[] = [];
    const current = {
      id: bot.id,
      title:
        "阅读各工作目录的顶层说明，解释它们之间的关系并列出依据的文件。不要修改文件。",
      tokens: 123456,
      updated: "2026-12-12T02:15:00Z",
      archived: false,
    };
    const chats = [
      current,
      { ...current, id: "two", title: "整理项目的发布计划", tokens: 2138 },
      {
        ...current,
        id: "three",
        title: "接口文档检查",
        tokens: null,
        archived: true,
      },
    ];
    await page.route("**/api/v1/bots/" + bot.id + "/conversations", (r) =>
      r.fulfill({ json: { data: chats } }),
    );
    await page.route("**/api/v1/bots", (r) =>
      r.fulfill({ json: { data: [bot] } }),
    );
    await page.route("**/api/v1/bots/" + bot.id + "*", (r) =>
      r.fulfill({
        json: {
          data: {
            ...bot,
            messages,
            conversation: current,
          },
        },
      }),
    );
    await page.goto("/#bots/" + bot.id);
    const capture = async (view: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(view + ".png") });
    };
    const input = page.getByPlaceholder("发消息给 研发工程师");
    await expect(input).toBeInViewport({ ratio: 1 });
    await capture("home");
    await page.getByRole("button", { name: "了解目录结构" }).click();
    await expect(input).toBeFocused();
    await page.getByRole("button", { name: "编辑 Bot" }).click();
    const dialog = page.getByRole("dialog", { name: "编辑 Bot" });
    const save = dialog.getByRole("button", { name: "保存设置" });
    const folders = dialog.getByText("工作目录", { exact: true });
    await expect(folders).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("continuum · 读写")).toBeVisible();
    await expect(dialog.locator(".bot-fields")).toHaveJSProperty(
      "scrollTop",
      0,
    );
    await expect(dialog.getByText("高级设置", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await capture("editor");
    await expect(save).toBeInViewport({ ratio: 1 });
    await folders.click();
    await expect(dialog.getByText("/Projects/continuum")).toBeInViewport({
      ratio: 1,
    });
    await expect(save).toBeInViewport({ ratio: 1 });
    await capture("folders");
    await folders.click();
    await dialog.getByText("高级设置", { exact: true }).click();
    await dialog.getByLabel("每日 token 阈值").focus();
    await expect(dialog.getByLabel("每日 token 阈值")).toBeInViewport({
      ratio: 1,
    });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "关闭" })).toBeInViewport({
      ratio: 1,
    });
    await capture("limits");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(input).toHaveValue(/不要修改文件/);
    for (let i = 0; i < 8; i++)
      messages.push({
        id: String(i),
        seq: i + 1,
        created: "2026-12-15T02:45:00Z",
        content: "项目的主要模块有哪些？",
        reply:
          "**项目结构**\n\n- `apps/web` 负责工作台界面。\n- `apps/api` 提供本地服务。",
        status: "succeeded",
        provider: "codex",
        run: "run-" + i,
      });
    await page.reload();
    await expect(
      page.getByRole("log").locator('[data-message-id="7"]'),
    ).toBeInViewport();
    await expect(
      page.getByRole("log").locator("article").last(),
    ).toBeInViewport();
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("log").locator('[data-message-id="7"]'),
    ).toBeVisible();
    await capture("chat");
    const header = page.locator(".bot-overview");
    expect(
      await header.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.clientHeight < 90,
      ),
    ).toBe(true);
    const usage = page.getByRole("button", { name: "Bot 用量" });
    await usage.click();
    const totals = page.locator(".bot-usage");
    await expect(totals).toBeInViewport({ ratio: 1 });
    await expect(totals).toContainText("654,321");
    await expect(totals).toContainText("123,456");
    await capture("usage");
    await page.keyboard.press("Escape");
    await expect(totals).not.toBeVisible();
    await page.getByRole("button", { name: "管理会话" }).click();
    const manager = page.getByRole("dialog", { name: "管理会话" });
    await expect(manager.getByText(current.title)).toBeVisible();
    await expect(manager.getByText("已归档")).toBeVisible();
    await expect(manager.getByRole("button", { name: "删除" })).toHaveCount(0);
    expect(
      await manager
        .locator(".bot-conversation-list")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await capture("manager");
    const trigger = manager.getByRole("button", { name: "会话操作" }).last();
    await trigger.press("Enter");
    await expect(manager.getByRole("button", { name: "恢复" })).toBeInViewport({
      ratio: 1,
    });
    await capture("menu");
    await page.keyboard.press("Escape");
    await expect(manager).toBeVisible();
    await expect(manager.getByRole("button", { name: "恢复" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(manager).not.toBeVisible();
    chats.splice(1);
    await page.getByRole("button", { name: "管理会话" }).click();
    await expect(manager.locator(".bot-conversation-entry")).toHaveCount(1);
    await capture("single");
    await page.keyboard.press("Escape");
    await page.goto("/#chat");
    if (width < 640)
      await page.getByRole("button", { name: "切换导航" }).click();
    await page.getByRole("button", { name: "新建 Bot" }).click();
    const create = page.getByRole("dialog", { name: "新建 Bot" });
    await create.getByLabel("角色模板").selectOption({ label: "研发工程师" });
    await expect(create.getByLabel("Bot 名称")).toHaveValue("研发工程师");
    await expect(
      create.getByRole("button", { name: "创建 Bot" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(create.getByText("高级设置", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await create.getByLabel("Bot 名称").focus();
    await capture("create");
    await create.getByRole("radio", { name: "Codex" }).press("ArrowRight");
    await expect(
      create.getByRole("radio", { name: "Claude Code" }),
    ).toBeChecked();
    await expect(
      create.getByText("Claude Code 仅可使用文件工具。"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "主 Bot 设置" }).click();
    const main = page.getByRole("dialog", { name: "主 Bot 设置" });
    await expect(main.getByLabel("默认执行器")).toBeVisible();
    await expect(main.getByRole("button", { name: "保存设置" })).toBeInViewport(
      { ratio: 1 },
    );
    await capture("main");
    await page.keyboard.press("Escape");
    await page.goto("/#settings");
    await expect(
      page.getByRole("heading", { name: "已授权项目", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "连接器", exact: true }),
    ).toBeVisible();
    await capture("workspace");
  });
}

test("Bot keeps the reading position across history pages and live updates in a 10k chat", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 680 });
  let latest = 10000;
  let revision = 0;
  const turn = (seq: number) => ({
    id: String(seq),
    seq,
    created: "2026-12-15T02:45:00Z",
    content: "问题 " + seq,
    reply: revision && seq === latest ? "本轮终稿" : seq % 4 ? "回答 " + seq : "回答 ".repeat(300),
    provider: "claude",
    status: "succeeded",
  });
  await page.route(/\/api\/v1\/bots\/long(?:\?|$)/, (r) => {
    const q = new URL(r.request().url()).searchParams;
    const end = Number(q.get("before") ?? latest + 1) - 1;
    const changed = q.has("since");
    const messages = changed
      ? Number(q.get("since")) < latest + revision
        ? [turn(latest)]
        : []
      : Array.from({ length: 80 }, (_, i) => turn(end - 79 + i));
    return r.fulfill({
      json: {
        data: {
          id: "long",
          conversation: {
            id: "long-chat",
            title: "长对话 " + latest,
            tokens: 123,
          },
          name: "长对话",
          folders: [],
          provider: "claude",
          messages,
          version: latest + revision,
          more: !changed,
        },
      },
    });
  });
  await page.goto("/#bots/long");
  const log = page.getByRole("log");
  await expect(log.locator('[data-message-id="10000"]')).toBeInViewport();
  const anchor = log.locator('[data-message-id="9921"]');
  await expect(async () => {
    await page
      .getByRole("button", { name: "查看更早的消息" })
      .scrollIntoViewIfNeeded();
    await expect(anchor).toBeInViewport({ timeout: 500 });
  }).toPass({ timeout: 5000 });
  const top = () => anchor.evaluate((el) => el.getBoundingClientRect().top);
  const y = await top();
  await page.getByRole("button", { name: "查看更早的消息" }).click();
  await expect
    .poll(() => log.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(1000);
  await expect.poll(async () => Math.abs((await top()) - y)).toBeLessThan(5);
  await page.getByRole("button",{name:"会话详情"}).click();
  await expect(page.getByRole("dialog").getByText("问题 10000")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => Math.abs((await top()) - y)).toBeLessThan(5);
  await expect(page.getByRole("button", { name: "回到最新" })).toBeInViewport();
  latest++;
  const watchScroll = await log.evaluateHandle((el) => {
    let nearEnd = false;
    const check = () => {
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (gap < el.clientHeight) nearEnd = true;
    };
    el.addEventListener("scroll", check);
    document.dispatchEvent(new Event("visibilitychange"));
    return () => {
      el.removeEventListener("scroll", check);
      return nearEnd;
    };
  });
  // Wait for the update to render and the list to measure it. A jump that
  // corrects itself on the next frame still interrupts reading.
  await expect(page.getByText("长对话 10001", { exact: true })).toBeVisible();
  const jumped = await watchScroll.evaluate(async (finish) => {
    for (let i = 0; i < 4; i++) await new Promise<number>(requestAnimationFrame);
    return finish();
  });
  expect(jumped).toBe(false);
  await expect(page.getByRole("button", { name: "下方有新消息" })).toBeInViewport();
  await expect(anchor).toBeInViewport();
  expect(Math.abs((await top()) - y)).toBeLessThan(5);
  expect(await log.locator("article").count()).toBeLessThan(40);
  await log.hover();
  await expect(async () => {
    await page.mouse.wheel(0, 100000);
    await expect(log.getByText("问题 10001", { exact: true })).toBeInViewport({
      timeout: 500,
    });
    const gap = await log.evaluate(
      (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
    );
    expect(gap).toBeLessThan(2);
  }).toPass({ timeout: 5000 });
  // Position the pointer before the update. Hovering after the append can
  // wait out the virtual list's measurement retry, hiding a snap back.
  await log.hover();
  latest++;
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(log.locator('[data-message-id="10002"]')).toBeInViewport();
  await expect(page.locator(".jump-latest")).toHaveCount(0);
  // Immediately scrolling up must take priority over following new output.
  await page.mouse.wheel(0, -3000);
  await expect(page.getByRole("button", { name: "回到最新" })).toBeInViewport();
  // A final reply can replace the text of the last turn in place.
  revision++;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const jump = page.getByRole("button", { name: "下方有新消息" });
  await expect(jump).toBeInViewport();
  await jump.click();
  await expect(log.getByText("本轮终稿")).toBeInViewport();
  await expect(page.locator(".jump-latest")).toHaveCount(0);
});

test("one Bot switches conversations, drafts and read-only archives at phone width", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "bot-many-"));
  const server = await createServer({ home, worker: false, seed: false });
  try {
    const id = saveBot(server.db, {
      name: "Editor",
      provider: "claude",
      role: "edit",
    });
    server.s.adapters.claude.start = async (c) => {
      c.reference(c.id, c.id);
      c.emit({ key: "start", type: "run.started", title: "start" });
      c.emit({ key: "reply", type: "agent.message", title: "Only A" });
      c.emit({ key: "done", type: "run.completed", title: "done" });
    };
    const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto(url + "/#bots/" + id);
    const input = page.getByPlaceholder("发消息给 Editor");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const manage = button("管理会话");
    const dialog = page.getByRole("dialog");
    await input.fill("Project A");
    await input.press("Enter");
    await expect(manage).toContainText("Project A");
    await server.worker.tick();
    await expect(page.getByText("Only A")).toBeVisible();
    await page.setViewportSize({width:1440,height:850});
    await button("会话详情").click();
    const side=page.getByRole("region",{name:"会话详情"});
    await expect(side.getByText("已交付")).toBeVisible();
    await expect(side.getByRole("link",{name:/运行详情/})).toHaveAttribute("href",/^#run\//);
    await side.getByRole("button",{name:"资料库"}).click();
    await expect(side.getByText("Only A")).toBeVisible();
    await expect(side.getByText("当前会话还没有文件记录。")).toBeVisible();
    await side.getByRole("button",{name:"Bot 设置"}).click();
    await expect(side.getByText("edit",{exact:true})).toBeVisible();
    await side.getByRole("button",{name:"关闭"}).click();
    await page.setViewportSize({width:375,height:740});
    await input.fill("draft A");
    await button("新建会话").click();
    await expect(input).toHaveValue("");
    await expect(page.getByText("Only A")).toHaveCount(0);
    await input.fill("draft B");
    await manage.click();
    await dialog
      .locator(".bot-conversation-entry")
      .filter({ hasText: "未命名会话" })
      .getByLabel("会话操作")
      .click();
    await button("重命名").click();
    await dialog.getByLabel("会话标题").fill("Project B");
    await button("保存标题").click();
    await expect(dialog.getByText("Project B")).toBeVisible();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await dialog.getByText("Project A").click();
    await expect(input).toHaveValue("draft A");
    await expect(page.getByText("Only A")).toBeVisible();
    await page.reload();
    await expect(manage).toContainText("Project A");
    await manage.click();
    await dialog
      .locator(".bot-conversation-entry")
      .filter({ hasText: "Project A" })
      .getByLabel("会话操作")
      .click();
    await button("归档").click();
    await expect(input).toHaveValue("draft B");
    await manage.click();
    await dialog.getByText("Project A").click();
    await expect(input).toHaveCount(0);
    await button("恢复").click();
    await expect(input).toHaveValue("draft A");
    await manage.click();
    await dialog
      .locator(".bot-conversation-entry")
      .filter({ hasText: "Project A" })
      .getByLabel("会话操作")
      .click();
    await button("删除").click();
    await button("确认删除").click();
    await expect(manage).toContainText("Project B");
    await manage.click();
    await expect(dialog.getByText("Project B")).toBeVisible();
    await expect(dialog.getByText("Project A")).toHaveCount(0);
  } finally {
    // The reload can leave a second connection to the isolated test server.
    const closing = server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home, { recursive: true, force: true });
  }
});

for (const paused of [false, true])
test("a plain main chat request shows team roles, progress and one combined delivery" + (paused ? " after a peer question" : ""), async ({
  page,
}, info) => {
  const home = mkdtempSync(join(tmpdir(), "bot-team-"));
  const server = await createServer({ home, worker: false, seed: false });
  try {
    const project = server.db.workspace(mkdtempSync(join(home, "review-")), "ReviewFolder");
    let deliver: (() => void) | undefined;
    const team = ["分析员", "编辑"].map((name, i) => ({
      botId: saveBot(server.db, {
        name,
        role: name,
        automatic: true,
        provider: "claude",
      }),
      task: i ? "整理分析结果" : "提取关键数据",
      parallel: false,
    }));
    server.conversation.route = async () => [
      {
        type: "work",
        team,
        text: "整理反馈",
        target: "",
        at: "",
        cadence: "once",
        notify: "always",
      },
    ];
    server.s.adapters.claude.start = async (c) => {
      if (!paused) expect(c.folders).toEqual([{ path: project.path, writable: false }]);
      c.selection?.({});
      const reportUsage = () => c.threadUsage?.(c.id, { input: 1200, output: 150, total: 1350, cachedInput: 900 });
      if (!paused) reportUsage();
      c.reference(c.id, c.id);
      c.emit({ key: "start", type: "run.started", title: "start" });
      if (!c.instruction.includes("分析完成")) {
        if (paused) c.emit({ key: "partial", type: "team.activity", title: "正在查阅项目文件",
          data: { input: 800, output: 50, total: 850, cachedInput: 450 } });
        c.emit({ key: "progress", type: "agent.message", title: "正在交叉核对数据", data: {phase:"commentary"} });
        c.emit({ key: "compact", type: "context.compacted", title: "上下文已压缩" });
      }
      const done = () => {
        if (paused && !c.instruction.includes("分析完成")) reportUsage();
        c.emit({
          key: "reply",
          type: "agent.message",
          title: c.instruction.includes("分析完成")
            ? "汇总完成，首要问题是缺少进度反馈。"
            : "分析完成，以下是详细证据。".repeat(85),
          data: paused && !c.instruction.includes("分析完成") ? { followup: "请编辑核实数量" } : {},
        });
        c.emit({ key: "done", type: "run.completed", title: "done" });
      };
      if (c.instruction.includes("分析完成")) done();
      else deliver = done;
    };
    const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const input = page.getByRole("textbox", { name: "发到主对话" });
    await input.fill("请分工分析这批反馈并汇总成一份报告");
    if (!paused) {
      await input.fill("请分工分析这批反馈并汇总成一份报告 @ReviewFolder");
      await page.getByRole("option", { name: /ReviewFolder/ }).click();
      const grant = page.getByRole("checkbox", { name: /仅本次指派团队/ });
      await expect(grant).not.toBeChecked();
      await grant.check();
    }
    await input.press("Meta+Enter");
    const activity = page.getByRole("region", { name: "团队协作" });
    await expect(activity).toContainText("已完成 0/2");
    await expect(activity.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByText(/提取关键数据/)).toBeVisible();
    if (paused) await page.setViewportSize({ width: 390, height: 844 });
    await server.worker.tick();
    await expect(activity).toContainText("正在交叉核对数据");
    await expect(activity).toContainText(paused ? "暂计 850 token" : "目前已上报 1,350 token");
    await expect(activity).toContainText("上下文已压缩 1 次");
    expect(await activity.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    deliver!();
    await server.worker.tick();
    await expect(activity).not.toContainText("正在交叉核对数据");
    await expect(activity).not.toContainText("暂计");
    if (paused) {
      const problem = page.locator('.chat-message[data-kind="problem"]');
      await problem.getByRole("button", { name: "关联记录" }).click();
      await problem.locator('a[href^="#goal/"]').click();
      await expect(page.getByText("请编辑核实数量", { exact: true })).toBeVisible();
      const resume = page.getByRole("button", { name: "保留报告并继续协作" });
      await resume.click();
      await expect(resume).toHaveCount(0);
      await server.worker.tick();
      await page.goto(url + "/#chat");
    }
    await server.worker.tick();
    await expect(page.getByText("汇总完成", { exact: false })).toBeVisible();
    const result = page.locator('.chat-message[data-kind="result"]');
    await expect(activity).toContainText("已完成 2/2");
    await expect(activity.locator('a[href^="#run/"]')).toHaveCount(2);
    await page.getByRole("button",{name:"会话详情"}).click();
    const details=page.locator(".details-body");
    await expect(details.locator('a[href^="#run/"]')).toHaveCount(2);
    await page.screenshot({path:info.outputPath("team-details.png")});
    await details.getByRole("button",{name:"资料库"}).click();
    await expect(details.getByText(/汇总完成/)).toBeVisible();
    await details.getByText(/汇总完成/).click();
    await expect(result).toBeInViewport();
    await page.reload();
    await expect(activity).toContainText("已完成 2/2");
    if (paused) await page.setViewportSize({ width: 390, height: 844 });
    const meter = activity.getByRole("button", { name: /用量明细/ });
    await expect(meter).toContainText(paused ? "已上报 1,350 token（1/2）" : "2,700 token");
    await expect(activity).not.toContainText("缓存读取");
    await expect(meter).toContainText("团队预算");
    await meter.click();
    await expect(activity).toContainText("步骤预算");
    await expect(activity).toContainText("输入 1,200其中缓存读取 900输出 150");
    if (paused) await expect(activity).toContainText("未上报");
    expect(await activity.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await activity.getByRole("button", { name: /团队协作/ }).click();
    await expect(activity.getByRole("listitem")).toHaveCount(0);
    await expect(result).not.toContainText("以下是详细证据");
    await result.getByText("查看成员分析").click();
    await expect(result).toContainText("以下是详细证据");
    await expect(result).toContainText("汇总完成");
    await result.getByRole("button", { name: "关联记录" }).click();
    await result.locator('a[href^="#goal/"]').click();
    await expect(page.getByRole("heading", { name: "Bot 分工" })).toBeVisible();
    await expect(page.getByText("1 · @分析员")).toBeVisible();
    await expect(page.getByText("2 · @编辑")).toBeVisible();
  } finally {
    const closing = server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home, { recursive: true, force: true });
  }
});

test("a blocked project check remains visible on a collapsed team card", async ({page})=>{
  const home=mkdtempSync(join(tmpdir(),"team-verify-"));
  const server=await createServer({home,worker:false,seed:false});
  try{
    const path=mkdtempSync(join(home,"project-"));
    const team=["开发","审查"].map((name,i)=>({
      botId:saveBot(server.db,{name,role:name,provider:"claude",automatic:true,folders:[{path,writable:!i}]}),
      task:name,readOnly:!!i,development:!i,parallel:false,
    }));
    server.conversation.route=async()=>[{type:"work",text:"开发",target:"",cadence:"once",at:"",notify:"always",team}];
    let finishCheck!:()=>void;
    server.s.adapters.claude.start=async c=>{
      c.reference(c.id,c.id);
      c.emit({key:"start",type:"run.started",title:"start"});
      const complete=()=>{
      if(c.folders?.[0].writable)c.emit({key:"check",type:"team.activity",title:"检查受阻",
        data:{command:"pnpm test",managedCheck:true,blocked:true,exitCode:1,passed:false}});
      c.emit({key:"reply",type:"agent.message",title:"验收结论：通过"});
      c.emit({key:"end",type:"run.completed",title:"done"});
      };
      if(!c.folders?.[0].writable) return complete();
      finishCheck=complete;
      c.emit({key:"checking",type:"team.activity",title:"desktop",data:{
        checkStarted:new Date(Date.now()-65000).toISOString(),environment:"desktop"}});
    };
    const url=await server.app.listen({host:"127.0.0.1",port:0});
    await server.conversation.send({key:crypto.randomUUID(),text:"请团队修复搜索"});
    await page.setViewportSize({width:390,height:844});
    await page.goto(url+"/#chat");
    const card=page.getByRole("region",{name:"团队协作"});
    await card.getByRole("button",{name:/团队协作/}).click();
    await server.worker.tick();
    await expect(card.getByRole("timer")).toContainText(/正在桌面验收 · 1:/);
    finishCheck();
    for(let i=0;i<3;i++)await server.worker.tick();
    await expect(card.getByRole("timer")).toHaveCount(0);
    await expect(card.getByRole("status")).toContainText("验收受阻");
    await expect(card.getByRole("status")).toContainText("pnpm test");
    await expect(card.getByRole("status")).toContainText("已授权项目");
    await expect(page.locator('.chat-message[data-kind="problem"]')).toContainText("验收受阻");
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.reload();
    await expect(card.getByRole("status")).toContainText("验收受阻");
  }finally{
    const closing=server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home,{recursive:true,force:true});
  }
});

for (const evidence of [false,true]) test((evidence ? "evidence and recheck" : "a correction and recheck") + " share the original team budget on narrow displays", async ({page})=>{
  const home=mkdtempSync(join(tmpdir(),"team-recheck-"));
  const server=await createServer({home,worker:false,seed:false});
  try {
    const path=mkdtempSync(join(home,"project-"));
    const team=["开发","审查"].map((name,i)=>({
      botId:saveBot(server.db,{name,role:name,provider:"claude",automatic:true,folders:[{path,writable:!i}]}),
      task:name,readOnly:!!i,development:!i,parallel:false,
    }));
    server.conversation.route=async()=>[{type:"work",text:"开发",target:"",cadence:"once",at:"",notify:"always",team}];
    let attempt=0;
    server.s.adapters.claude.start=async c=>{
      c.reference(c.id,c.id);
      c.selection?.({});
      c.emit({key:"start",type:"run.started",title:"start"});
      c.threadUsage?.(c.id,{total:10000,input:9000,output:1000});
      if(!evidence && attempt===1 && !c.thread) {
        c.emit({key:"stop",type:"run.interrupted",title:"limit",data:{budgetStop:true}});
        return;
      }
      if(c.folders?.[0].writable)c.emit({key:"check",type:"team.activity",title:"项目检查通过",
        data:{command:"pnpm test",managedCheck:true,checkType:"test",exitCode:0,passed:true}});
      c.emit({key:"reply",type:"agent.message",title:(evidence ? ["报告","补证请求：1｜原始依据\n验收结论：待核实｜原始依据","表格第 4 行","验收结论：通过"] : ["初步实现","验收结论：返修｜空值出错","已修复空值","验收结论：通过"])[attempt++]});
      c.emit({key:"end",type:"run.completed",title:"done"});
    };
    const url=await server.app.listen({host:"127.0.0.1",port:0});
    await server.conversation.send({key:crypto.randomUUID(),text:"请团队修复搜索"});
    await page.setViewportSize({width:390,height:844});
    await page.goto(url+"/#chat");
    const card=page.getByRole("region",{name:"团队协作"});
    await expect(card).toContainText("团队预算 1,440,000");
    for(let i=0;i<6;i++)await server.worker.tick();
    await expect(card.getByRole("status")).toContainText("验收通过");
    await expect(card).toContainText(evidence ? "补充依据" : "自动返修");
    await expect(card).toContainText("独立复验");
    await expect(card).toContainText("团队预算 1,440,000");
    if(!evidence)await expect(card).toContainText("自动补交");
    await expect(card).toContainText(evidence?"40,000 token":"50,000 token");
    await card.getByRole("button",{name:/用量明细/}).click();
    await expect(card).toContainText(evidence ? "沿用剩余额度 96,000" : "沿用剩余额度 220,000");
    await expect(card).toContainText("首轮可用 960,000");
    await expect(card).toContainText("返修预留 240,000");
    await expect(card).toContainText("复验预留 80,000");
    await expect(card).toContainText("本步含验证预留 240,000");
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  }finally{
    const closing=server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home,{recursive:true,force:true});
  }
});

test("blocked delivery can resume and cancel one authorized test from a collapsed narrow card",async ({page})=>{
  const {createHash}=await import("node:crypto");
  const {setProjectCheck}=await import("../../apps/api/src/project-checks.ts");
  const home=mkdtempSync(join(tmpdir(),"team-retry-"));
  const server=await createServer({home,worker:false,seed:false});
  try{
    const path=mkdtempSync(join(home,"project-"));
    const project=server.db.workspace(path);
    const argv=["pnpm","test","suite"];
    const command=JSON.stringify(argv);
    const {id}=setProjectCheck(server.db,project.id,{argv,once:false});
    const team=["开发","审查"].map((name,i)=>({
      botId:saveBot(server.db,{name,role:name,provider:"codex",automatic:true,folders:[{path,writable:!i}]}),
      task:name,readOnly:!!i,development:!i,parallel:false,
    }));
    server.conversation.route=async()=>[{type:"work",text:"开发",target:"",cadence:"once",at:"",notify:"always",team}];
    server.s.adapters.codex.start=async c=>{
      c.reference(c.id,c.id);
      c.emit({key:"start",type:"run.started",title:"start"});
      if(c.folders?.[0].writable)c.emit({key:"check",type:"team.activity",title:"检查受阻",data:{
        command,managedCheck:true,blocked:true,exitCode:1,passed:false,checkType:"test",
        checkId:createHash("sha256").update(command).digest("hex"),requiredId:id}});
      c.emit({key:"reply",type:"agent.message",title:"验收结论：受阻｜权限"});
      c.emit({key:"end",type:"run.completed",title:"done"});
    };
    server.retries.execute=async (_,signal)=>{await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));};
    const url=await server.app.listen({host:"127.0.0.1",port:0});
    await server.conversation.send({key:crypto.randomUUID(),text:"请团队修复搜索"});
    for(let i=0;i<3;i++)await server.worker.tick();
    await page.setViewportSize({width:390,height:844});
    await page.goto(url+"/#chat");
    const card=page.getByRole("region",{name:"团队协作"});
    await card.getByRole("button",{name:/团队协作/}).click();
    await card.getByText(/继续验收/).click();
    await card.getByRole("button",{name:"在沙箱中补测"}).click();
    await card.getByRole("button",{name:"取消补测"}).click();
    await expect(card).toContainText("补测中断");
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.reload();
    await expect(card).toContainText("补测中断");
  } finally {
    const closing=server.app.close();
    server.app.server.closeAllConnections();
    await closing;
    rmSync(home,{recursive:true,force:true});
  }
});

test("a name alone creates an isolated Bot and the sidebar can find it",async({page})=>{
  await page.goto("/#chat");
  await page.getByRole("button",{name:"新建 Bot"}).click();
  await page.getByLabel("Bot 名称").fill("文档助手");
  await page.getByRole("button",{name:"创建 Bot"}).click();
  await expect(page.getByPlaceholder("发消息给 文档助手")).toBeVisible();
  await page.getByRole("button",{name:"搜索会话"}).click();
  const search=page.getByRole("searchbox",{name:"搜索会话"});
  await search.fill("没有匹配");
  await expect(page.getByRole("link",{name:"文档助手"})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"主对话",exact:true})).toBeVisible();
  await search.fill("文档");
  await expect(page.getByRole("link",{name:"文档助手"})).toBeVisible();
  await page.getByRole("button",{name:"编辑 Bot"}).click();
  await expect(page.getByRole("textbox",{name:"职责",exact:true})).not.toHaveValue("");
  await page.getByText("高级设置",{exact:true}).click();
  await expect(page.locator("input[name=automatic]")).not.toBeChecked();
});

test("group chat keeps drafts, member choices and mentions separate on mobile",async({page},info)=>{
 const home=mkdtempSync(join(tmpdir(),"ct-group-"));
 const server=await createServer({home,worker:false,seed:false});
 try{
 for(const name of ["设计","测试"])saveBot(server.db,{name,provider:"codex",role:"检查"});
 const url=await server.app.listen({host:"127.0.0.1",port:0});
 await page.goto(url+"/#chat");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 await button("新建群聊").click();
 await page.getByLabel("群名称").fill("产品讨论");
 await page.getByRole("checkbox",{name:/设计/}).check();
 await button("创建群聊").click();
 await button("@设计").click();
 const draft=page.getByPlaceholder("发消息到群聊");
 await expect(draft).toHaveValue("@设计 ");
 await draft.fill("@设计 看看配色");
 await button("发送").click();
 await expect(page.getByRole("log").getByText("@设计 看看配色",{exact:true})).toBeVisible();
 await page.setViewportSize({width:375,height:740});
 await button("群聊设置").click();
 await page.getByRole("checkbox",{name:/测试/}).check();
 await button("保存群聊").click();
 await expect(page.getByText("2 位成员").first()).toBeVisible();
 await draft.fill("上一段草稿");
 const original=page.url();
 await button("新建会话").click();
 await expect(draft).toHaveValue("");
 await page.reload();
 await button("@测试").click();
 await expect(draft).toHaveValue("@测试 ");
 expect(await page.locator(".group-head").evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await button("会话详情").click();
 const drawer=page.getByRole("dialog",{name:"会话详情"});
 await drawer.getByRole("button",{name:"成员",exact:true}).click();
 await expect(drawer.getByRole("link",{name:/测试/})).toHaveAttribute("href",/^#bots\//);
 expect(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 await page.screenshot({path:info.outputPath("group-members.png")});
 await page.keyboard.press("Escape");
 await page.goto(original);
 await expect(draft).toHaveValue("上一段草稿");
 await expect(page.getByRole("log").getByText("@设计 看看配色",{exact:true})).toBeVisible();
 }finally{
 const closing=server.app.close();
 server.app.server.closeAllConnections();
 await closing;
 rmSync(home,{recursive:true,force:true})
 }
});

test("group activity follows two workers and the library leads with the final delivery",async({page},info)=>{
 const home=mkdtempSync(join(tmpdir(),"ct-group-delivery-"));
 const server=await createServer({home,worker:false,seed:false});
 try{
 const team=["调研","编辑"].map((name,i)=>({
 botId:saveBot(server.db,{name,role:name,automatic:true,provider:"claude"}),
 task:i?"汇总交付":"查阅反馈",parallel:false,readOnly:true,
 }));
 server.conversation.route=async()=>[{type:"work",text:"评估反馈",target:"",cadence:"once",at:"",notify:"always",team}];
 let runs=0;
 server.s.adapters.claude.start=async c=>{
 c.reference(c.id,c.id);
 c.emit({key:"start",type:"run.started",title:"start"});
 c.emit({key:"reply",type:"agent.message",title:runs++?"建议在任务列表补充进度提示。":"反馈记录提到看不到当前进度。"});
 c.emit({key:"done",type:"run.completed",title:"done"});
 };
 const url=await server.app.listen({host:"127.0.0.1",port:0});
 await page.goto(url+"/#chat");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 await button("新建群聊").click();
 await page.getByLabel("群名称").fill("产品体验");
 const boxes=page.getByRole("dialog").getByRole("checkbox");
 await expect(boxes).toHaveCount(2);
 for(const box of await boxes.all())await box.check();
 await button("创建群聊").click();
 await page.getByPlaceholder("发消息到群聊").fill("帮我看看最近的用户反馈，给一个改进建议");
 await button("发送").click();
 await expect(page.getByRole("log")).toContainText("等待前序步骤");
 await button("会话详情").click();
 for(let i=0;i<3;i++)await server.worker.tick();
 const log=page.getByRole("log");
 await expect(log).toContainText("建议在任务列表补充进度提示");
 await expect(log).not.toContainText("反馈记录提到");
 const panel=page.locator(".details-body");
 await expect(panel.locator('a[href^="#run/"]')).toHaveCount(2);
 const summary=log.getByText("建议在任务列表补充进度提示。",{exact:true});
 await expect(summary).toBeVisible();
 await expect(summary).toBeInViewport();
 await page.screenshot({path:info.outputPath("group-details.png")});
 await panel.getByRole("button",{name:"资料库"}).click();
 await expect(panel).toContainText("建议在任务列表补充进度提示");
 await log.getByText("查看成员分析").click();
 await expect(log).toContainText("反馈记录提到");
 }finally{
 const closing=server.app.close();
 server.app.server.closeAllConnections();
 await closing;
 rmSync(home,{recursive:true,force:true});
 }
});

test("a Bot skill can be customized, disabled and removed without changing Main Bot",async({page})=>{
 await page.goto("/#chat");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 await button("新建 Bot").click();
 await page.getByLabel("Bot 名称").fill("技能编辑");
 const skills=()=>page.getByText("技能",{exact:true}).click();
 await skills();
 await page.getByLabel("添加技能").selectOption({label:"测试设计"});
 await page.getByLabel("技能说明").fill("优先覆盖失败恢复");
 await button("创建 Bot").click();
 await button("编辑 Bot").click();
 await skills();
 await page.getByLabel("启用技能 测试设计").uncheck();
 await button("保存设置").click();
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await page.reload();
 await button("编辑 Bot").click();
 await skills();
 await expect(page.getByLabel("启用技能 测试设计")).not.toBeChecked();
 await button("测试设计").click();
 await expect(page.getByLabel("技能说明")).toHaveValue("优先覆盖失败恢复");
 await button("移除技能 测试设计").click();
 await button("保存设置").click();
 await page.getByRole("link",{name:"主对话",exact:true}).click();
 await button("主 Bot 设置").click();
 await skills();
 await expect(page.getByLabel("添加技能")).toBeVisible();
 await expect(page.getByLabel("启用技能 测试设计")).toHaveCount(0);
});

test("tool limits persist and settings only show controls for the current CLI",async({page},info)=>{
 await page.goto("/#chat");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 const checkbox=(name:string)=>page.getByRole("checkbox",{name,exact:true});
 await button("新建 Bot").click();
 await page.getByLabel("Bot 名称").fill("只读助手");
 const access=()=>page.getByText("工具与权限",{exact:true}).click();
 await access();
 await checkbox("强制只读").check();
 await expect(checkbox("托管检查")).toBeDisabled();
 await checkbox("批量读取").uncheck();
 await page.getByRole("radio",{name:"Claude Code"}).check();
 await expect(checkbox("托管检查")).toHaveCount(0);
 await expect(checkbox("预设沙箱测试")).toBeDisabled();
 await checkbox("强制只读").uncheck();
 await expect(checkbox("预设沙箱测试")).toBeChecked();
 await checkbox("预设沙箱测试").uncheck();
 await checkbox("Claude 文件工具").uncheck();
 await expect(checkbox("预设沙箱测试")).toBeDisabled();
 await checkbox("强制只读").check();
 await expect(checkbox("文件搜索")).toBeDisabled();
 await button("创建 Bot").click();
 await expect(page.getByPlaceholder("发消息给 只读助手")).toBeVisible();
 await page.reload();
 await button("编辑 Bot").click();
 await access();
 await expect(checkbox("Claude 文件工具")).not.toBeChecked();
 await expect(checkbox("强制只读")).toBeChecked();
 await page.getByRole("radio",{name:"Codex"}).check();
 await expect(checkbox("批量读取")).not.toBeChecked();
 await checkbox("强制只读").uncheck();
 await expect(checkbox("托管检查")).not.toBeChecked();
 await checkbox("托管检查").check();
 await checkbox("已授权的桌面测试").uncheck();
 await page.screenshot({path:info.outputPath("tools.png")});
 await button("保存设置").click();
 await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("shared skills can be linked, refreshed, detached and deleted",async({page},info)=>{
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const settings=async()=>{
    await page.goto("/#settings");
    await click("Bot 能力库");
  };
  const entry=page.locator(".library-entry").filter({hasText:"发布核验"});
  await settings();
  await click("新建共享技能");
  await page.getByLabel("技能名称").fill("发布核验");
  await page.getByLabel("技能说明").fill("先核对版本号");
  await click("保存共享技能");
  await expect(entry).toContainText("0 个 Bot 引用");
  await page.goto("/#chat");
  await click("新建 Bot");
  await page.getByLabel("Bot 名称").fill("发布员");
  const open=()=>page.getByText("技能",{exact:true}).click();
  await open();
  await page.getByLabel("引用共享技能").selectOption({label:"发布核验"});
  await expect(page.locator(".skill-preview")).toHaveText("先核对版本号");
  await click("创建 Bot");
  await expect(page.getByPlaceholder("发消息给 发布员")).toBeVisible();
  const url=page.url();
  await settings();
  await expect(entry).toContainText("1 个 Bot 引用");
  await entry.click();
  await expect(page.locator(".library-editor")).toContainText("发布员");
  await page.getByLabel("技能说明").fill("检查分支和签名");
  await click("保存共享技能");
  await expect(entry).toContainText("检查分支和签名");
  await page.goto(url);
  await click("编辑 Bot");
  await open();
  await page.locator(".skill-row button").first().click();
  await expect(page.locator(".skill-preview")).toHaveText("检查分支和签名");
  await page.screenshot({path:info.outputPath("shared.png")});
  await click("转为私有副本");
  await expect(page.getByLabel("技能说明")).toHaveValue("检查分支和签名");
  await click("保存设置");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await settings();
  await expect(entry).toContainText("0 个 Bot 引用");
  await entry.click();
  await page.locator(".library-editor").getByRole("button",{name:"删除"}).click();
  await click("确认删除");
  await expect(entry).toHaveCount(0);
});

test("registered tools are opt-in per Bot and a command change clears all grants",async({page},info)=>{
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const library=async()=>{
    await page.goto("/#settings");
    await click("Bot 能力库");
  };
  const entry=page.locator(".library-entry").filter({hasText:"suite_tests"});
  await library();
  await click("注册工具");
  await page.getByLabel("工具类型").selectOption("check");
  await page.getByLabel("工具标识").fill("suite_tests");
  await page.getByLabel("使用场景").fill("交付前执行单元测试");
  await page.getByLabel("固定命令").fill("pnpm test");
  await click("保存工具");
  await expect(entry).toContainText("已授权 0 个 Bot");
  await page.goto("/#chat");
  const dialog=page.getByRole("dialog");
  const access=()=>dialog.getByText("工具与权限",{exact:true}).click();
  const grant=dialog.getByLabel("授权 suite_tests");
  await click("主 Bot 设置");
  await access();
  await expect(grant).not.toBeChecked();
  await grant.check();
  await click("保存设置");
  await expect(dialog).toHaveCount(0);
  await click("新建 Bot");
  await page.getByLabel("Bot 名称").fill("扩展助手");
  await access();
  await expect(grant).not.toBeChecked();
  await dialog.getByLabel("强制只读").check();
  await expect(grant).toBeDisabled();
  await dialog.getByLabel("强制只读").uncheck();
  await grant.check();
  await page.screenshot({path:info.outputPath("grant.png")});
  await click("创建 Bot");
  await expect(page.getByPlaceholder("发消息给 扩展助手")).toBeVisible();
  await library();
  await expect(entry).toContainText("已授权 2 个 Bot");
  await entry.click();
  await click("撤销 扩展助手 的授权");
  await expect(page.getByRole("button",{name:"撤销 扩展助手 的授权"})).toHaveCount(0);
  await page.getByLabel("固定命令").fill("pnpm run build");
  await click("保存工具");
  await expect(entry).toContainText("已授权 0 个 Bot");
  await page.setViewportSize({width:375,height:740});
  await entry.click();
  await expect(page.getByLabel("固定命令")).toHaveValue("pnpm run build");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(375);
  await page.locator(".library-editor").getByRole("button",{name:"删除"}).click();
  await click("确认删除");
  await expect(entry).toHaveCount(0);
});

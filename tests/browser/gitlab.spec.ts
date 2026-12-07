import { test, expect } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../apps/api/src/server.ts";
import {
  gitlabFixture,
  freeLoopbackPort,
  firstProject,
  secondProject,
  privateBase,
} from "../fixtures/gitlab.ts";

test("use GitLab's Chinese label term from a chat request through the saved subscription", async ({ page }) => {
  const f = await gitlabFixture();
  const home = mkdtempSync(join(tmpdir(), "gitlab-rule-"));
  const server = await createServer({ home, seed: false, worker: false, connectors: f.connectors });
  try {
    const project = server.db.workspace(home, "Amber");
    const gitlab = server.connectors.gitlab;
    const instance = gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
    const attempt = await gitlab.start(instance, true);
    await gitlab.pkce.submitManual(attempt.id, f.callback(attempt.url).href);
    await server.connectors.watchGitLab(gitlab.pkce.status(attempt.id).account!, [firstProject]);
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    const reply = await page.request.post(base + "/api/v1/conversation/messages", {
      headers: { "x-continuum-token": server.token },
      data: {
        key: crypto.randomUUID(),
        workspaceId: project.id,
        text: `当 ${firstProject} 的 Issue 被加上 triage 标记，在 Amber 调查原因。`,
      },
    });
    expect(reply.ok()).toBeTruthy();
    await page.goto(base + "/#chat");
    await page.getByRole("link", { name: "预览订阅" }).click();
    const panel = page.getByRole("region", { name: "GitLab", exact: true });
    const trigger = panel.getByRole("combobox", { name: "触发条件" }).locator("option:checked");
    const mark = panel.getByLabel("标记", { exact: true });
    await expect(trigger).toHaveText("Issue 被添加指定标记");
    await expect(mark).toHaveValue("triage");
    await panel.getByRole("button", { name: "预览订阅" }).click();
    await expect(panel.getByText(/被加上「triage」标记时/)).toBeVisible();
    await panel.getByRole("button", { name: "启用订阅" }).click();
    await expect(panel.getByText("Issue 被添加指定标记 · triage → Amber", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "编辑订阅" }).click();
    await expect(trigger).toHaveText("Issue 被添加指定标记");
    await expect(mark).toHaveValue("triage");
  } finally {
    await server.app.close();
  }
});

test("register a self-hosted GitLab, approve in the browser and change watched projects after reload", async ({
  page,
  context,
}) => {
  const f = await gitlabFixture();
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "gitlab-browser-")),
    seed: false,
    worker: false,
    connectors: f.connectors,
  });
  try {
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(base + "/#settings/connectors");
    const platform = page.getByRole("region", { name: "GitLab", exact: true });
    const add = platform.getByRole("button", { name: "添加服务", exact: true });
    await expect(platform.getByText(/GitLab.com 或自建服务/)).toBeVisible();
    await add.click();
    await platform.getByLabel("GitLab 服务地址").fill(privateBase);
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await page.getByText("首次登记 OAuth 应用").click();
    await expect(page.getByLabel(/Redirect URI/)).toHaveValue(
      server.connectors.gitlab.pkce.redirect(privateBase),
    );
    await page.getByLabel("Application ID", { exact: true }).fill("test-client");
    await page.getByRole("button", { name: "保存应用配置" }).click();
    await page.getByText("应用配置", { exact: true }).click();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: base,
    });
    const saved = page.locator(".gitlab-instance").first();
    const callback = "http://127.0.0.1:" + (await freeLoopbackPort()) + "/team/return";
    await saved.getByRole("button", { name: "编辑应用配置" }).click();
    await saved.getByLabel(/Redirect URI/).fill(callback);
    await saved.getByRole("button", { name: "取消" }).click();
    await expect(saved.getByLabel(/Redirect URI/)).toHaveValue(
      server.connectors.gitlab.pkce.redirect(privateBase),
    );
    await saved.getByRole("button", { name: "编辑应用配置" }).click();
    await saved.getByLabel(/Redirect URI/).fill(callback);
    await saved.getByLabel("Application ID", { exact: true }).fill("team-client");
    await saved.getByRole("button", { name: "保存应用配置" }).click();
    await expect(saved.getByLabel(/Redirect URI/)).toHaveValue(callback);
    await saved.getByRole("button", { name: "复制回调地址" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(callback);
    await page.getByRole("button", { name: "复制团队配置" }).click();
    const config = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(config)).toEqual({
      base: privateBase,
      client_id: "team-client",
      redirect_uri: callback,
    });
    await add.click();
    await page.getByRole("button", { name: "导入团队配置" }).click();
    await page.getByLabel("团队配置", { exact: true }).fill(config);
    await page.getByRole("button", { name: "保存应用配置" }).click();
    const popup = context.waitForEvent("page");
    await context.route(privateBase + "/oauth/authorize?**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<a href="' + f.callback(route.request().url()).href.replaceAll("&", "&amp;") + '">Approve</a>',
      }),
    );
    await page.getByRole("button", { name: "使用 GitLab 授权" }).click();
    const gitlab = await popup;
    await gitlab.getByRole("link", { name: "Approve" }).click();
    await expect(gitlab.getByText(/已授权/)).toBeVisible();
    expect(gitlab.url().split("?")[0]).toBe(callback);
    const picker = page.getByRole("combobox", { name: "选择要监听的项目" });
    async function toggle(query: string, project: string) {
      await picker.fill(query);
      await page.getByRole("option", { name: project }).click();
    }
    await toggle("subgroup", firstProject);
    await toggle("two", secondProject);
    await page.getByRole("button", { name: "保存监听设置" }).click();
    await expect(page.getByRole("heading", { name: firstProject })).toBeVisible();
    await expect(page.getByRole("heading", { name: secondProject })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "管理监听项目" }).click();
    await toggle("two", secondProject);
    await page.getByRole("button", { name: "保存监听设置" }).click();
    await expect(
      page.locator(".connector-source").filter({ has: page.getByRole("heading", { name: secondProject }) }),
    ).toContainText("已断开");
    await expect(
      page.locator(".connector-source").filter({ has: page.getByRole("heading", { name: firstProject }) }),
    ).toContainText("正在监听");
    expect(f.clocks.exchanges).toBe(1);
  } finally {
    await server.app.close();
  }
});

test("choose manual GitLab authorization, reload, paste the callback and select projects", async ({
  page,
  context,
}) => {
  const f = await gitlabFixture();
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "gitlab-browser-manual-")),
    seed: false,
    worker: false,
    connectors: f.connectors,
  });
  try {
    server.connectors.gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await page.goto(base + "/#settings/connectors");
    const toggle = page.getByRole("checkbox", { name: "手动授权" });
    await expect(toggle).not.toBeChecked();
    const override = page.getByRole("textbox", { name: "本次授权的回调地址（可选）" });
    await expect(override).toHaveCount(0);
    await toggle.check();
    await expect(override).toHaveAttribute(
      "placeholder",
      server.connectors.gitlab.pkce.redirect(privateBase),
    );
    await override.fill("http://signin.example.test/gitlab");
    await page.getByRole("button", { name: "使用 GitLab 授权" }).click();
    await expect(page.getByRole("alert")).toContainText("HTTPS");
    const custom = "https://signin.example.test/team/gitlab?source=desktop";
    await override.fill(custom);
    await page.getByRole("button", { name: "使用 GitLab 授权" }).click();
    await page.getByRole("button", { name: "复制授权链接" }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(link).searchParams.get("redirect_uri")).toBe(custom);
    expect(link).toBe(await page.getByRole("link", { name: "打开 GitLab 授权页" }).getAttribute("href"));
    expect(context.pages()).toHaveLength(1);
    const returned = f.callback(link);
    await page.reload();
    await expect(toggle).toBeChecked();
    const input = page.getByLabel("粘贴完整回调地址");
    await input.fill(returned.origin + "/wrong");
    await page.getByRole("button", { name: "完成授权" }).click();
    await expect(page.getByRole("alert")).toContainText("本次 GitLab 授权");
    await input.fill(returned.href);
    await page.getByRole("button", { name: "完成授权" }).click();
    await expect(page.getByRole("combobox", { name: "选择要监听的项目" })).toBeVisible();
    await expect(input).toHaveCount(0);
    expect(f.clocks.exchanges).toBe(1);
  } finally {
    await server.app.close();
  }
});

test("keep same-named projects in independent groups and manage watches from a narrow drawer", async ({
  page,
}) => {
  const f = await gitlabFixture();
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "gitlab-groups-")),
    seed: false,
    worker: false,
    connectors: f.connectors,
  });
  try {
    const gitlab = server.connectors.gitlab;
    for (const base of [privateBase, "https://gitlab.com"]) {
      const instance = gitlab.saveConfiguration({ base, client_id: "team" });
      const attempt = await gitlab.start(instance, true);
      await gitlab.pkce.submitManual(attempt.id, f.callback(attempt.url).href);
      const account = gitlab.pkce.status(attempt.id).account!;
      const [watch] = await server.connectors.watchGitLab(account, [firstProject]);
      if (watch.id && base === privateBase)
        server.db.run("UPDATE connector_connections SET state='access' WHERE id=?", watch.id);
    }
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(base + "/#settings/connectors");
    const platform = page.getByRole("region", { name: "GitLab", exact: true });
    const company = platform.getByRole("region", { name: /gitlab\.example\.test.*@sam/ });
    const cloud = platform.getByRole("region", { name: /gitlab\.com.*@sam/ });
    const add = platform.getByRole("button", { name: "添加服务", exact: true });
    await expect(page.getByRole("button", { name: "添加服务", exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "刷新全部状态" })).toBeVisible();
    await expect(platform.getByRole("button", { name: "刷新全部状态" })).toHaveCount(0);
    await add.press("Enter");
    await expect(platform.getByLabel("GitLab 服务地址")).toBeVisible();
    await expect(company).toBeVisible();
    await expect(cloud).toBeVisible();
    await platform.getByRole("button", { name: "取消", exact: true }).click();
    await expect(add).toBeFocused();
    await expect(page.getByRole("checkbox", { name: "手动授权" })).toHaveCount(0);
    const companyGear = company.getByRole("button", { name: "服务设置" });
    await companyGear.click();
    await company.getByText("应用配置", { exact: true }).click();
    await expect(company.getByLabel(/Redirect URI/)).toHaveValue(gitlab.pkce.redirect(privateBase));
    await expect(cloud.getByText("应用配置")).toHaveCount(0);
    await companyGear.click();
    const companyToggle = company.getByRole("button", { name: /@sam/ });
    const cloudToggle = cloud.getByRole("button", { name: /@sam/ });
    await expect(companyToggle).toHaveAttribute("aria-expanded", "false");
    await expect(companyToggle).toContainText("1 项需要处理");
    await companyToggle.focus();
    await companyToggle.press("Enter");
    await cloudToggle.click();
    await expect(company.getByRole("heading", { name: /Group\/Subgroup\/One/ })).toBeVisible();
    await expect(cloud.getByRole("heading", { name: /Group\/Subgroup\/One/ })).toBeVisible();
    await companyToggle.click();
    await page.reload();
    await expect(companyToggle).toHaveAttribute("aria-expanded", "false");
    await expect(cloudToggle).toHaveAttribute("aria-expanded", "true");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(add).toBeInViewport();
    expect(await platform.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const manage = company.getByRole("button", { name: "管理监听项目" });
    await manage.click();
    const panel = page.getByRole("dialog", { name: "管理监听项目" });
    await expect(panel).toContainText(privateBase);
    const picker = panel.getByRole("combobox");
    await picker.fill("Two");
    await picker.press("Enter");
    await picker.press("Escape");
    await expect(panel).toBeVisible();
    const save = panel.getByRole("button", { name: "保存监听设置" });
    const cancel = panel.getByRole("button", { name: "取消" });
    const saveRect = (await save.boundingBox())!;
    const cancelRect = (await cancel.boundingBox())!;
    expect(cancelRect.x - (saveRect.x + saveRect.width)).toBeGreaterThanOrEqual(10);
    expect(saveRect.height).toBeGreaterThanOrEqual(44);
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await save.click();
    await expect(panel).toHaveCount(0);
    await expect(manage).toBeFocused();
    await expect(companyToggle).toContainText("监听 2 个项目");
    await expect(cloudToggle).toContainText("监听 1 个项目");
    await manage.click();
    await panel.getByRole("button", { name: "从选择中移除 " + secondProject }).click();
    await expect(save).toBeEnabled();
    await panel.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(manage).toBeFocused();
    await expect(companyToggle).toContainText("监听 2 个项目");
  } finally {
    await server.app.close();
  }
});

test("open shared GitLab settings from the right account and resume its reauthorization after reload", async ({
  page,
}) => {
  const f = await gitlabFixture();
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "gitlab-card-")),
    seed: false,
    worker: false,
    connectors: f.connectors,
  });
  try {
    const gitlab = server.connectors.gitlab;
    const instance = gitlab.saveConfiguration({ base: privateBase, client_id: "team" });
    for (const [id, username] of [
      [25, "sam"],
      [26, "lee"],
    ] as const) {
      Object.assign(f.user, { id, username });
      const attempt = await gitlab.start(instance, true);
      await gitlab.pkce.submitManual(attempt.id, f.callback(attempt.url).href);
      const account = gitlab.pkce.status(attempt.id).account!;
      await server.connectors.watchGitLab(account, [firstProject]);
    }
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(base + "/#settings/connectors");
    const sam = page.getByRole("region", { name: /@sam/ });
    const lee = page.getByRole("region", { name: /@lee/ });
    await expect(page.getByRole("region", { name: /gitlab.example.test/ })).toHaveCount(2);
    await sam.getByRole("button", { name: "服务设置" }).click();
    await lee.getByRole("button", { name: "服务设置" }).click();
    await expect(sam.getByRole("checkbox", { name: "手动授权" })).toHaveCount(0);
    await lee.getByText("应用配置", { exact: true }).click();
    await lee.getByRole("button", { name: "编辑应用配置" }).click();
    await lee.getByLabel("Application ID").fill("updated-team");
    await lee.getByRole("button", { name: "保存应用配置" }).click();
    await sam.getByRole("button", { name: "前往授权设置" }).click();
    await sam.getByRole("checkbox", { name: "手动授权" }).check();
    await sam.getByRole("button", { name: "使用 GitLab 授权" }).click();
    const link = sam.getByRole("link", { name: "打开 GitLab 授权页" });
    await expect(link).toBeVisible();
    await page.reload();
    await expect(link).toBeVisible();
    await expect(lee.getByRole("link", { name: "打开 GitLab 授权页" })).toHaveCount(0);
    Object.assign(f.user, { id: 25, username: "sam" });
    await sam.getByLabel("粘贴完整回调地址").fill(f.callback((await link.getAttribute("href"))!).href);
    await sam.getByRole("button", { name: "完成授权" }).click();
    const panel = page.getByRole("dialog", { name: "管理监听项目" });
    await expect(panel).toContainText("@sam");
    await panel.getByRole("button", { name: "关闭" }).click();
    await expect(sam.getByRole("button", { name: "管理监听项目" })).toBeVisible();
    await expect(lee.getByRole("button", { name: "前往授权设置" })).toBeVisible();
  } finally {
    await server.app.close();
  }
});

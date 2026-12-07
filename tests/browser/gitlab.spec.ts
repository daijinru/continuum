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
    await page.getByRole("button", { name: "添加 GitLab 服务" }).click();
    await page.getByLabel("GitLab 服务地址").fill(privateBase);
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
    await page.getByRole("button", { name: "添加 GitLab 服务" }).click();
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

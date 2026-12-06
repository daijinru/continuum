import { test, expect } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../apps/api/src/server.ts";
import { githubDeviceFixture } from "../fixtures/github-device.ts";

test("authorize in the browser, install on a selected repository and connect it", async ({
  page,
  context,
}) => {
  const env = githubDeviceFixture();
  env.state.decision = "authorization_pending";
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "browser-device-")),
    seed: false,
    worker: false,
    connectors: env.connectors,
  });
  try {
    await context.route("https://github.com/login/device", (route) =>
      route.fulfill({ body: "GitHub verification" }),
    );
    const base = await server.app.listen({ port: 0, host: "127.0.0.1" });
    await page.goto(base + "/#settings/connectors");
    const authorized = page.getByText("已授权", { exact: true });
    const watch = page.getByRole("button", { name: "监听此仓库", exact: true });
    const repository = page.getByRole("combobox", { name: "选择要监听的仓库", exact: true });
    await expect(page.locator("#connector-settings input[type=password]")).toHaveCount(0);
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "使用 GitHub 授权" }).click();
    const popup = await opened;
    await expect(popup).toHaveURL("https://github.com/login/device");
    await expect(page.getByText("ABCD-EFGH")).toBeVisible();
    await expect(authorized).toHaveCount(0);
    await expect(watch).toHaveCount(0);
    env.state.decision = "authorized";
    await expect(authorized).toBeVisible();
    await expect(page.getByRole("link", { name: "管理 GitHub 应用安装" })).toHaveAttribute(
      "href",
      "https://github.com/apps/fixture-app/installations/new",
    );
    await expect(repository).toBeDisabled();
    await expect(watch).toBeDisabled();
    await expect(page.getByText(/目前没有可连接的仓库/)).toBeVisible();
    env.state.installed = true;
    await page.getByRole("button", { name: "刷新已授权的仓库" }).click();
    await expect(repository).toHaveValue("example/sample");
    await watch.click();
    await expect(page.getByRole("heading", { name: "example/sample" })).toBeVisible();
    expect(env.secrets.size).toBe(1);
    await expect(page.getByRole("link", { name: "添加监听仓库" })).toBeVisible();
    await page.getByText("重新授权连接", { exact: true }).click();
    await page.getByRole("link", { name: "使用 GitHub 授权" }).click();
    await expect(authorized).toBeVisible();
    await expect(repository).toHaveValue("example/sample");
    await expect(page.locator("#connector-settings input[type=password]")).toHaveCount(0);
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(authorized).toHaveCount(0);
    expect(env.secrets.size).toBe(1);
  } finally {
    await server.app.close();
  }
});

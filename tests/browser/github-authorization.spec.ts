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
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "使用 GitHub 授权" }).click();
    const popup = await opened;
    await expect(popup).toHaveURL("https://github.com/login/device");
    await expect(page.getByText("ABCD-EFGH")).toBeVisible();
    env.state.decision = "authorized";
    await expect(page.getByRole("link", { name: "管理 GitHub 应用安装" })).toHaveAttribute(
      "href",
      "https://github.com/apps/fixture-app/installations/new",
    );
    const connect = page.getByRole("button", { name: "连接此仓库" });
    await expect(connect).toBeDisabled();
    env.state.installed = true;
    await page.getByRole("button", { name: "刷新已授权的仓库" }).click();
    await expect(page.getByRole("combobox", { name: "已授权的仓库", exact: true })).toHaveValue("example/sample");
    await connect.click();
    await expect(page.getByRole("heading", { name: "example/sample" })).toBeVisible();
    expect(env.secrets.size).toBe(1);
  } finally {
    await server.app.close();
  }
});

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
    const watch = page.getByRole("button", { name: "保存监听设置", exact: true });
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
    await expect(page.getByRole("button", { name: "管理监听仓库" })).toBeVisible();
    await page.getByRole("button", { name: /example\/sample.*正在监听/ }).click();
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

test("search, add, remove and retry repository watches with one saved GitHub approval", async ({ page, context }) => {
  const env = githubDeviceFixture();
  env.state.installed = true;
  env.repositories.push(
    { id: 100, full_name: "sample-org/tools" },
    { id: 101, full_name: "example/handbook" },
  );
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "browser-repo-search-")),
    seed: false, worker: false, connectors: env.connectors,
  });
  try {
    await context.route("https://github.com/login/device", route => route.fulfill({ body: "GitHub" }));
    const base = await server.app.listen({ port: 0, host: "127.0.0.1" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/#settings/connectors");
    await page.getByRole("link", { name: "使用 GitHub 授权" }).click();
    const picker = page.getByRole("combobox", { name: "选择要监听的仓库" });
    const options = page.getByRole("option");
    const watch = page.getByRole("button", { name: "保存监听设置", exact: true });
    const refresh = page.getByRole("button", { name: "刷新已授权的仓库" });

    const manage = page.getByRole("button", { name: "管理监听仓库" });
    const stateOf = (name: string) => server.db.one("SELECT state FROM connector_connections WHERE source=?", name)?.state;
    await picker.click();
    await expect(options).toHaveCount(3);
    await picker.press("ArrowUp");
    await picker.press("Tab");
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await expect(watch).toBeDisabled();
    await picker.fill("SAMPLE");
    await expect(options).toHaveText(["example/sample", "sample-org/tools"]);
    await picker.press("ArrowDown");
    await picker.press("Enter");
    await expect(page.getByRole("option", { selected: true })).toHaveText("sample-org/tools");
    await picker.fill("missing/repository");
    await expect(page.getByText("没有匹配的仓库")).toBeVisible();
    await picker.press("Enter");
    await picker.fill("EXAMPLE/SA");
    await options.click();
    await picker.press("Escape");
    await expect(picker).toHaveValue("已选择 2 个仓库");
    await refresh.click();
    await expect(picker).toHaveValue("已选择 2 个仓库");
    env.state.failSource = "sample-org/tools";
    await watch.click();
    await expect(page.getByRole("alert")).toContainText("sample-org/tools");
    expect(stateOf("example/sample")).toBe("ready");
    env.state.failSource = "";
    const readsBeforeRetry = env.state.repositoryReads;
    await watch.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(manage).toBeVisible();
    expect(env.state.repositoryReads - readsBeforeRetry).toBe(3);
    expect(stateOf("sample-org/tools")).toBe("ready");

    await page.reload();
    await manage.click();
    await picker.click();
    await expect(page.getByRole("option", { selected: true })).toHaveCount(2);
    await page.getByRole("option", { name: "sample-org/tools" }).click();
    await page.getByRole("option", { name: "example/handbook" }).click();
    await watch.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(manage).toBeVisible();
    expect(stateOf("example/sample")).toBe("ready");
    expect(stateOf("sample-org/tools")).toBe("disconnected");
    expect(stateOf("example/handbook")).toBe("ready");

    await manage.click();
    await picker.fill("tools");
    await options.click();
    await picker.press("Escape");
    env.repositories.splice(1, 1);
    await refresh.click();
    await expect(picker).toHaveValue("已选择 2 个仓库");
    await expect(watch).toBeDisabled();
    await picker.fill("EXAMPLE");
    await page.getByRole("option", { name: "example/sample" }).click();
    await page.getByRole("option", { name: "example/handbook" }).click();
    await watch.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(manage).toBeVisible();
    expect(stateOf("example/handbook")).toBe("disconnected");
    expect(stateOf("example/sample")).toBe("disconnected");
    await manage.click();
    await picker.fill("handbook");
    await options.click();
    await watch.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(manage).toBeVisible();
    expect(stateOf("example/handbook")).toBe("ready");
    expect(env.state.exchanges).toBe(1);
    expect(env.secrets.size).toBe(1);
  } finally {
    await server.app.close();
  }
});

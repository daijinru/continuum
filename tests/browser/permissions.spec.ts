import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

test("Review project permissions from the sidebar and switch tabs on a narrow screen", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-permissions-"));
  const api = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  const project = api.db.workspace(
    mkdtempSync(join(home, "long-folder-".repeat(7))),
    "Example-app",
  );
  try {
    const url = await api.app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page.getByRole("button", { name: "更多工具" }).click();
    await page.getByRole("link", { name: "权限中心", exact: true }).click();
    await expect(
      page.getByText("没有待处理的请求或受阻的检查。"),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 760 });
    await page.getByRole("button", { name: /有效授权/ }).click();
    await expect(page.getByRole("region", { name: "有效授权" })).toBeVisible();
    await page.getByRole("button", { name: /项目权限/ }).click();
    await expect(page.getByText(project.path, { exact: true })).toBeVisible();
    expect(
      await page
        .locator(".permissions")
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.locator(".permissions a[href='#settings']").click();
    await expect(page).toHaveURL(/#settings$/);
  } finally {
    const closing = api.app.close();
    api.app.server.closeAllConnections();
    await closing;
    rmSync(home, { recursive: true, force: true });
  }
});

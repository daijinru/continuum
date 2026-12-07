import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../apps/api/src/server.ts";
import { github } from "../../apps/api/src/connectors/github/index.ts";

test("preview a chat rule on an existing connection, inspect the triggering issue and disconnect", async ({ page }) => {
  const sample = JSON.parse(
    readFileSync(new URL("../../apps/api/src/connectors/github/issue-labeled.json", import.meta.url), "utf8"),
  );
  const items = [sample];
  const adapter = github(async (url) =>
    Response.json(String(url).includes("/issues/events?") ? items : { id: 100 }),
  );
  const server = await createServer({
    home: mkdtempSync(join(tmpdir(), "connector-browser-")),
    seed: false,
    worker: false,
    connectors: {
      providers: [adapter],
      credentials: {
        async read() {
          return undefined;
        },
        async save() {},
        async remove() {},
      },
    },
  });
  try {
    const project = server.db.workspace(mkdtempSync(join(tmpdir(), "connector-project-")), "Amber");
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    const existing = await page.request.post(base + "/api/v1/connectors", {
      headers: { "x-continuum-token": server.token },
      data: { provider: "github", source: "example/sample" },
    });
    expect(existing.ok()).toBeTruthy();
    await page.goto(base + "/#settings/connectors");
    await expect(page.getByText("启用订阅后，在监听的仓库或项目中给 Issue 加上指定的 GitHub 标签或 GitLab 标记，即可触发任务。")).toBeVisible();
    await expect(page.getByRole("heading", { name: "example/sample" })).toBeVisible();

    const group = page.getByRole("button", { name: /GitHub.*监听 1 个仓库/ });
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await group.click();
    await expect(page.getByRole("heading", { name: /example\/sample/ })).toHaveCount(0);
    await page.goto(base + "/#chat");
    const key = crypto.randomUUID();
    // Use the ordinary chat submission endpoint and view its durable reply in the rendered conversation.
    const res = await page.request.post(base + "/api/v1/conversation/messages", {
      headers: { "x-continuum-token": server.token },
      data: {
        key,
        workspaceId: project.id,
        text: "当 example/sample 的 Issue 被加上 bug 标签，在 Amber 调查原因。",
      },
    });
    expect(res.ok()).toBeTruthy();
    await page.getByRole("link", { name: "预览订阅" }).click();
    const trigger = page.getByRole("combobox", { name: "触发条件" });
    await expect(trigger.locator("option:checked")).toHaveText("Issue 被添加指定标签");
    await expect(page.getByLabel("标签", { exact: true })).toHaveValue("bug");
    await expect(page.getByLabel("本地项目")).toHaveValue(project.id);
    await page.getByRole("button", { name: "预览订阅" }).click();
    await expect(page.getByText(/当 example\/sample 中的 Issue 被加上「bug」标签时/)).toBeVisible();
    expect(server.db.all("SELECT * FROM connector_subscriptions")).toHaveLength(0);
    await page.getByRole("button", { name: "启用订阅" }).click();
    await expect(page.getByText("Issue 被添加指定标签 · bug → Amber", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "暂停订阅" })).toBeVisible();
    items.unshift({ ...sample, id: 5000 });
    await page.getByRole("button", { name: "立即检查" }).click();
    await page.getByText("最近的源事件").click();
    await page.getByRole("link", { name: "打开委托" }).click();
    await expect(page.getByRole("link", { name: "example/sample#42" })).toHaveAttribute(
      "href",
      "https://github.com/example/sample/issues/42",
    );
    await page.getByRole("link", { name: /来源订阅/ }).click();
    await page.getByRole("button", { name: "编辑订阅" }).click();
    await expect(trigger.locator("option:checked")).toHaveText("Issue 被添加指定标签");
    await expect(page.getByLabel("标签", { exact: true })).toHaveValue("bug");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("button", { name: "暂停订阅" }).click();
    await expect(page.getByRole("button", { name: "恢复订阅" })).toBeVisible();
    await page.getByRole("button", { name: "断开来源" }).click();
    await expect(page.getByRole("button", { name: "恢复订阅" })).toBeDisabled();
  } finally {
    await server.app.close();
  }
});

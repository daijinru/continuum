import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base } from "@playwright/test";
import { newConversation } from "../../apps/api/src/bot-conversations.ts";
import { saveGroup } from "../../apps/api/src/bot-groups.ts";
import { saveBot } from "../../apps/api/src/bots.ts";
import { createServer } from "../../apps/api/src/server.ts";

type Server = Awaited<ReturnType<typeof createServer>>;
const test = base.extend<{
  chats: {
    server: Server;
    url: string;
    editor: string;
    reviewer: string;
    group: string;
  };
}>({
  chats: async ({}, use) => {
    const home = mkdtempSync(join(tmpdir(), "ct-recent-"));
    const server = await createServer({ home, worker: false, seed: false });
    try {
      const add = (name: string) =>
        saveBot(server.db, { name, provider: "codex", role: name });
      const editor = add("编辑");
      const reviewer = add("审查");
      const group = saveGroup(server.db, {
        name: "周报",
        members: [editor, reviewer],
      });
      const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
      await use({ server, url, editor, reviewer, group });
    } finally {
      const closing = server.app.close();
      server.app.server.closeAllConnections();
      await closing;
      rmSync(home, { recursive: true, force: true });
    }
  },
});

test("pinning Bots and groups preserves navigation, drafts and recent order", async ({
  page,
  chats,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const names = page.locator(".bot-links strong");
  await page.goto(chats.url + "/#chat");
  const draft = page.getByRole("textbox", { name: "发到主对话" });
  await draft.fill("继续整理");
  await button("置顶 编辑").focus();
  await page.keyboard.press("Enter");
  await expect(names.first()).toHaveText("编辑");
  await button("置顶 周报").click();
  await expect(draft).toHaveValue("继续整理");
  await expect(page).toHaveURL(/#chat$/);

  newConversation(chats.server.db, chats.reviewer);
  await page.reload();
  await expect(names).toHaveCount(3);
  await expect(names.last()).toHaveText("审查");
  await expect(page.locator("#navigation nav a").first()).toHaveAttribute(
    "href",
    "#chat",
  );
  await button("搜索会话").click();
  const search = page.getByRole("searchbox", { name: "搜索会话" });
  await search.fill("周");
  await expect(names).toHaveText(["周报"]);
  await button("取消置顶 周报").click();
  await expect(search).toHaveValue("周");
  await search.press("Escape");
  await expect(names).toHaveText(["编辑", "审查", "周报"]);

  await page.setViewportSize({ width: 375, height: 740 });
  await button("切换导航").click();
  await button("取消置顶 编辑").click();
  await expect(names.first()).toHaveText("审查");
  await expect(button("置顶 编辑")).toBeInViewport();
  await expect(
    page.getByRole("link", { name: "周报", exact: true }),
  ).toHaveAttribute("href", "#groups/" + chats.group);
});

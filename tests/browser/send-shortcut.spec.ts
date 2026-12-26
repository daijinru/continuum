import { expect, type Locator } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { groupDetail } from "../../apps/api/src/bot-groups.ts";
import { test } from "./chat-fixture.ts";

async function composingEnter(input: Locator) {
  await input.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
    bubbles: true,
  });
  await input.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    keyCode: 229,
    bubbles: true,
  });
}

test("a modified send shortcut syncs between tabs, leaves Enter for writing and keeps buttons usable", async ({
  page,
  chats,
  context,
}, info) => {
  const { server, url, editor, group } = chats;
  const thread = groupDetail(server.db, group).threads[0].id;
  await page.goto(url + "/#bots/" + editor);
  const bot = page.getByRole("textbox", { name: "发消息给 编辑" });
  const send = page.getByRole("button", { name: "发送", exact: true });
  await expect(send).toHaveAttribute("title", "发送（Enter）");
  await bot.fill("第一行");
  const settings = await context.newPage();
  await settings.setViewportSize({ width: 375, height: 780 });
  await settings.goto(url + "/#settings");
  const defaults = settings.getByRole("radio", {
    name: "使用各会话的默认设置",
  });
  await expect(defaults).toBeChecked();
  const modified = settings.getByRole("radio", {
    name: /^(⌘|Ctrl) \+ Enter 发送$/,
  });
  await modified.check();
  await settings.reload();
  await expect(modified).toBeChecked();
  const card = settings.getByRole("group", { name: "发送快捷键", exact: true });
  await card.screenshot({ path: info.outputPath("send-shortcut.png") });
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.bringToFront();
  await expect(send).toHaveAttribute("title", /发送（(⌘|Ctrl) \+ Enter）/);
  await bot.press("Enter");
  await bot.pressSequentially("第二行");
  await expect(bot).toHaveValue("第一行\n第二行");
  const sent = page.waitForRequest((r) =>
    r.url().endsWith("/bots/" + editor + "/messages"),
  );
  await bot.press("Control+Enter");
  expect((await sent).postDataJSON().text).toBe("第一行\n第二行");
  await page.goto(url + "/#groups/" + group + "/" + thread);
  const groupDraft = page.getByPlaceholder("发消息到群聊");
  await groupDraft.fill("@编辑 请复核");
  await groupDraft.press("Enter");
  await expect(groupDraft).toHaveValue("@编辑 请复核\n");
  await groupDraft.press("Shift+Enter");
  await expect(groupDraft).toHaveValue("@编辑 请复核\n\n");
  const posted = page.waitForRequest(
    (r) =>
      r.method() === "POST" &&
      r.url().endsWith("/group-threads/" + thread + "/messages"),
  );
  await send.click();
  expect((await posted).postDataJSON().text).toContain("@编辑 请复核");
  await settings.bringToFront();
  await defaults.check();
  await expect(defaults).toBeChecked();
  await settings.close();
  await page.goto(url + "/#chat");
  const main = page.getByRole("textbox", { name: "发到主对话" });
  await main.fill("保留默认值");
  await main.press("Enter");
  await expect(main).toHaveValue("保留默认值\n");
});

test("Enter sends in Main after a project choice, keeps Shift+Enter for new lines and ignores composition", async ({
  page,
  chats,
}) => {
  const { url, server, editor, group } = chats;
  const project = server.db.workspace(
    mkdtempSync(join(server.db.home, "reports-")),
    "周报项目",
  );
  const posts: Record<string, unknown>[] = [];
  await page.route("**/api/v1/conversation/messages", (r) => {
    posts.push(r.request().postDataJSON());
    return r.fulfill({ json: { data: { id: crypto.randomUUID() } } });
  });
  await page.goto(url + "/#settings");
  await page.getByRole("radio", { name: "Enter 发送", exact: true }).check();
  await page.goto(url + "/#chat");
  const main = page.getByRole("textbox", { name: "发到主对话" });
  await main.fill("@周报项目");
  await expect(page.getByRole("option", { name: /周报项目/ })).toBeVisible();
  await composingEnter(main);
  await expect(main).toHaveValue("@周报项目");
  await main.press("Enter");
  await expect(main).toHaveValue("");
  expect(posts).toHaveLength(0);
  await main.fill("汇总");
  await composingEnter(main);
  await main.press("Shift+Enter");
  await main.pressSequentially("进度");
  await expect(main).toHaveValue("汇总\n进度");
  await main.press("Enter");
  await expect.poll(() => posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    workspaceId: project.id,
    text: "汇总\n进度",
  });
  const thread = groupDetail(server.db, group).threads[0].id;
  for (const path of ["bots/" + editor, "groups/" + group + "/" + thread]) {
    await page.goto(url + "/#" + path);
    const draft = page.locator(".bot-compose textarea");
    await draft.fill("选字中");
    await composingEnter(draft);
    await draft.press("Shift+Enter");
    await expect(draft).toHaveValue("选字中\n");
  }
  expect(server.db.all("SELECT * FROM bot_group_turns")).toHaveLength(0);
  expect(server.db.all("SELECT * FROM bot_chat_rows")).toHaveLength(0);
});

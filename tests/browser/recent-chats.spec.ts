import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base } from "@playwright/test";
import { newConversation } from "../../apps/api/src/bot-conversations.ts";
import {
  groupDetail,
  saveGroup,
  sendGroup,
} from "../../apps/api/src/bot-groups.ts";
import { messageBot, saveBot } from "../../apps/api/src/bots.ts";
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

test("message links use the exact Main row, survive a reload and report clipboard or lookup failures", async ({
  page,
  chats,
}) => {
  const { server, url } = chats;
  const id = crypto.randomUUID();
  const insert = (key: string, body: string) =>
    server.db.run(
      "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'assistant','answer',?,?)",
      key,
      body,
      new Date().toISOString(),
    );
  insert(id, "核对周报原文");
  let copied = "";
  let fail = true;
  await page.exposeFunction("captureLink", (value: string) => {
    if (fail) throw Error("denied");
    copied = value;
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (value: string) => Reflect.get(window, "captureLink")(value),
      },
    }),
  );
  await page.goto(url + "/?private=omit#chat");
  const row = page.locator('[data-message-id="' + id + '"]');
  const copy = row.getByRole("button", { name: "复制消息链接" });
  await copy.press("Enter");
  await expect(row.getByRole("status")).toContainText("复制失败");
  fail = false;
  await copy.click();
  await expect(row.getByRole("status")).toHaveText("已复制");
  expect(copied).toBe(url + "/#chat/message/1/" + id);
  await page.goto(url + "/#today");
  for (let i = 0; i < 170; i++) insert(crypto.randomUUID(), "后续消息 " + i);
  await page.goto(copied);
  await page.reload();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
  const draft = page.getByRole("textbox", { name: "发到主对话" });
  await draft.fill("稍后再写");
  await page.goto(copied.replace(id, crypto.randomUUID()));
  await expect(page.getByText("这条消息已不可用。")).toBeVisible();
  await expect(draft).toHaveValue("稍后再写");
});

test("message links separate a Bot request and reply and page into a narrow group without reading newer replies", async ({
  page,
  chats,
}, info) => {
  const { server, url, editor, group } = chats;
  const links: string[] = [];
  await page.exposeFunction("captureLink", (value: string) => {
    links.push(value);
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (value: string) => Reflect.get(window, "captureLink")(value),
      },
    }),
  );
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({ key: "reply", type: "agent.message", title: "可以在周五交付。" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  messageBot(server.s, editor, {
    key: crypto.randomUUID(),
    text: "交付时间？",
  });
  await server.worker.tick();
  await page.goto(url + "/#bots/" + editor);
  const copy = page.getByRole("button", { name: "复制消息链接" });
  await expect(copy).toHaveCount(2);
  await copy.first().click();
  await copy.last().press("Enter");
  await expect.poll(() => links.length).toBe(2);
  expect(links[0]).toContain("/#bots/" + editor + "/" + editor + "/message/");
  expect(links[1]).toBe(links[0].replace("/question", "/reply"));
  const thread = groupDetail(server.db, group).threads[0].id;
  const first = crypto.randomUUID();
  const insert = (id: string, text: string, answer: string) =>
    server.db.run(
      "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
      id,
      thread,
      text,
      new Date().toISOString(),
      answer,
    );
  insert(first, "谁来复核周报？", "周报由编辑复核，周五上午交付。");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(url + "/#groups/" + group + "/" + thread);
  const draft = page.getByPlaceholder("发消息到群聊");
  await draft.fill("待补充的资料");
  await copy.last().click();
  await expect.poll(() => links.length).toBe(3);
  await expect
    .poll(() =>
      server.db.all("SELECT * FROM unread_replies WHERE group_turn=?", first),
    )
    .toHaveLength(0);
  await page.goto(links[0]);
  await expect(page.locator(".bot-user")).toBeFocused();
  await page.goto(links[1]);
  await expect(page.locator(".bot-reply-head")).toBeFocused();
  const newest = crypto.randomUUID();
  for (let i = 0; i < 88; i++)
    insert(i === 87 ? newest : crypto.randomUUID(), "后续 " + i, "已收到 " + i);
  const count = () =>
    server.db.all("SELECT * FROM unread_replies WHERE group_turn IS NOT NULL");
  await page.goto(links[2].replace(first, crypto.randomUUID()));
  await expect(page.getByText("这条消息已不可用。")).toBeVisible();
  expect(count()).toHaveLength(88);
  await page.goto(links[2]);
  const hit = page.locator('[data-message-id="' + first + '"] .bot-reply-head');
  await expect(hit).toBeFocused();
  await expect(hit).toBeInViewport();
  await expect(draft).toHaveValue("待补充的资料");
  await expect(
    page.getByText("周报由编辑复核，周五上午交付。"),
  ).toBeInViewport();
  expect(count().some((row) => row.group_turn === newest)).toBe(true);
  await page.screenshot({ path: info.outputPath("message-links.png") });
});

test("quote previews let a reader revisit or remove a Main reply without losing the draft", async ({
  page,
  chats,
}) => {
  const { server, url } = chats;
  const id = crypto.randomUUID();
  server.db.run(
    "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'assistant','answer',?,?)",
    id,
    "计划周五提交，先确认验收范围。",
    new Date().toISOString(),
  );
  await page.goto(url + "/#chat");
  const draft = page.getByRole("textbox", { name: "发到主对话" });
  await page.getByRole("button", { name: "回复这条" }).click();
  await draft.fill("附上本周验收单");
  await page.reload();
  const preview = page.locator(".quote-preview");
  await expect(preview).toContainText("计划周五提交");
  await preview.getByRole("button", { name: "定位到原消息" }).press("Enter");
  await expect(page.locator('[data-message-id="' + id + '"]')).toBeFocused();
  await preview.getByRole("button", { name: "取消关联" }).click();
  await expect(preview).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("附上本周验收单");
  await page.getByRole("button", { name: "回复这条" }).click();
  const goal = crypto.randomUUID();
  await page.route("**/goals/" + goal, r => r.fulfill({ json: { data: { id: goal, title: "新的委托" } } }));
  await page.goto(url + "/#chat/" + goal);
  await expect(page.locator(".reply-context")).toContainText("新的委托");
  await expect(draft).toHaveValue("附上本周验收单");
});

test("sent Main links and a group draft reopen the same source on repeated visits", async ({
  page,
  chats,
}) => {
  const { server, url, group } = chats;
  const id = crypto.randomUUID();
  const link = url + "/#chat/message/1/" + id;
  const insert = (key: string, body: string) =>
    server.db.run(
      "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'user','message',?,?)",
      key,
      body,
      new Date().toISOString(),
    );
  insert(id, "回顾周报");
  insert(crypto.randomUUID(), "参考 " + link);
  const thread = groupDetail(server.db, group).threads[0].id;
  await page.goto(url + "/#groups/" + group + "/" + thread);
  await page.getByPlaceholder("发消息到群聊").fill(link);
  const card = page.locator(".quote-preview");
  await expect(card).toContainText("回顾周报");
  await card.getByRole("link").click();
  const row = page.locator('[data-message-id="' + id + '"]');
  await expect(row).toBeFocused();
  const source = page.locator("article.user a.message-source");
  await source.press("Enter");
  await expect(row).toBeFocused();
});

test("quote previews only resolve a local link, keep old group replies unread and send no excerpt", async ({
  page,
  chats,
}, info) => {
  const { server, group, editor, url } = chats;
  const thread = groupDetail(server.db, group).threads[0].id;
  const id = crypto.randomUUID();
  const path =
    "/#groups/" + group + "/" + thread + "/message/1/" + id + "/reply";
  const link = url + path;
  const source = "周报由编辑复核，周五上午交付。";
  for (let i = 0; i < 85; i++)
    server.db.run(
      "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
      i ? crypto.randomUUID() : id,
      thread,
      "周报的进度怎么样了？",
      new Date().toISOString(),
      i ? "更新 " + i : source + "补充说明".repeat(90),
    );
  const previews: object[] = [];
  const remote: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/conversation/preview"))
      previews.push(r.postDataJSON());
    if (r.url().startsWith("https://example.org")) remote.push(r.url());
  });
  await page.setViewportSize({ width: 375, height: 790 });
  await page.goto(url + "/#bots/" + editor);
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  const preview = page.locator(".quote-preview");
  await draft.fill("https://example.org" + path + " " + link);
  await expect(preview).toContainText(source);
  await expect(preview).toContainText("…");
  expect(previews).toEqual([
    { scope: "group", owner: group, thread, seq: 1, id, part: "reply" },
  ]);
  expect(remote).toEqual([]);
  expect(
    server.db.all("SELECT * FROM unread_replies WHERE group_turn=?", id),
  ).toHaveLength(1);
  await draft.fill(
    "请确认 " + link.replace(id, crypto.randomUUID()) + " 的时间",
  );
  await expect(preview).toContainText("这条消息已不可用");
  await preview.getByRole("button", { name: "移除消息链接" }).press("Enter");
  await expect(draft).toHaveValue("请确认  的时间");
  await expect(draft).toBeFocused();
  const text = "请跟进这条消息 " + link;
  await draft.fill(text);
  await expect(preview).toContainText(source);
  await page.screenshot({ path: info.outputPath("quote-previews.png") });
  await preview.getByRole("link", { name: "定位到原消息" }).press("Enter");
  await expect(
    page.locator('[data-message-id="' + id + '"] .bot-reply-head'),
  ).toBeFocused();
  await page.goBack();
  await expect(draft).toHaveValue(text);
  const request = page.waitForRequest((r) =>
    r.url().endsWith("/bots/" + editor + "/messages"),
  );
  await draft.press("Enter");
  expect((await request).postDataJSON().text).toBe(text);
  const sent = page.locator(".bot-request");
  await expect(sent).not.toContainText(source);
  await sent.getByRole("link", { name: "定位到原消息" }).click();
  await expect(
    page.locator('[data-message-id="' + id + '"] .bot-reply-head'),
  ).toBeFocused();
});

test("copy message as Markdown keeps a folded answer intact and separates questions from replies", async ({
  chats,
  page,
}, info) => {
  const { server, url, group, editor } = chats;
  const body =
    [
      "## 本周进度\n\n下周一交付，等待复核。",
      "| 事项 | 进度 |\n| --- | --- |\n| 样稿 | 已完成 |",
      "~~~js\n  report();  \n~~~",
      "补充资料".repeat(205),
    ].join("\n\n") + "\n";
  server.db.run(
    "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'assistant','answer',?,?)",
    crypto.randomUUID(),
    body,
    new Date().toISOString(),
  );
  const copies: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>((ok) => {
    finish = ok;
  });
  let denied = false;
  await page.exposeFunction("captureMarkdown", async (value: string) => {
    if (denied) throw Error("denied");
    copies.push(value);
    await pending;
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (value: string) =>
          Reflect.get(window, "captureMarkdown")(value),
      },
    }),
  );
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(url + "/#chat");
  const draft = page.getByRole("textbox", { name: "发到主对话" });
  await draft.fill("下一步的计划");
  const copy = page.getByRole("button", { name: "将整条消息复制为 Markdown" });
  const status = page.locator(".message-link [role=status]");
  await copy.press("Enter");
  await expect.poll(() => copies).toEqual([body]);
  await expect(status).toHaveCount(0);
  finish();
  await expect(status).toHaveText("已复制");
  await expect(page.locator(".long-message details")).not.toHaveAttribute(
    "open",
    "",
  );
  await expect(draft).toHaveValue("下一步的计划");
  await page.screenshot({ path: info.outputPath("copy-message.png") });
  denied = true;
  await copy.click();
  await expect(status).toContainText("复制失败");
  denied = false;
  const thread = groupDetail(server.db, group).threads[0].id;
  server.db.run(
    "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
    crypto.randomUUID(),
    thread,
    "复核时间？",
    new Date().toISOString(),
    "**周一**上午",
  );
  await page.goto(url + "/#groups/" + group + "/" + thread);
  await expect(copy).toHaveCount(2);
  await copy.first().click();
  await copy.last().click();
  await expect
    .poll(() => copies.slice(1))
    .toEqual(["复核时间？", "**周一**上午"]);
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({ key: "reply", type: "agent.message", title: "**周三**备份" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  messageBot(server.s, editor, {
    key: crypto.randomUUID(),
    text: "备份时间？",
  });
  await server.worker.tick();
  await page.goto(url + "/#bots/" + editor);
  await expect(copy).toHaveCount(2);
  await copy.last().press("Enter");
  await expect.poll(() => copies.at(-1)).toBe("**周三**备份");
});

test("bookmarks follow individual messages across chats, reloads and tabs without reading the saved replies", async ({
  chats,
  page,
  context,
}, info) => {
  const { server, url, group, editor } = chats;
  const main = crypto.randomUUID();
  const insert = (id: string, text: string) =>
    server.db.run(
      "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,'assistant','answer',?,?)",
      id,
      text,
      new Date().toISOString(),
    );
  insert(main, "验收模板在项目文档里。");
  await page.goto(url + "/#chat");
  const save = page.getByRole("button", { name: "收藏消息", exact: true });
  const menu = page.getByRole("button", { name: /消息收藏/ });
  await expect(menu).toHaveCount(0);
  await save.press("Enter");
  await expect(menu).toContainText("1");
  const other = await context.newPage();
  await other.goto(url + "/#chat");
  await expect(other.getByRole("button", { name: "取消收藏" })).toBeVisible();
  await page.bringToFront();
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({
      key: "reply",
      type: "agent.message",
      title: "周五上午发给编辑。",
    });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  messageBot(server.s, editor, {
    key: crypto.randomUUID(),
    text: "什么时候交付？",
  });
  await server.worker.tick();
  await page.goto(url + "/#bots/" + editor);
  await expect(save).toHaveCount(2);
  await save.first().click();
  await save.click();
  const thread = groupDetail(server.db, group).threads[0].id;
  server.db.run(
    "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
    crypto.randomUUID(),
    thread,
    "谁做复核？",
    new Date().toISOString(),
    "请审查和编辑共同复核。",
  );
  await page.goto(url + "/#groups/" + group + "/" + thread);
  await page
    .locator(".bot-reply-head")
    .getByRole("button", { name: "收藏消息" })
    .click();
  await page.getByRole("button", { name: "标为未读" }).click();
  await expect(page.getByRole("button", { name: "标为已读" })).toBeVisible();
  await expect(other.getByRole("button", { name: /消息收藏/ })).toContainText(
    "4",
  );
  const stored = await page.evaluate(() =>
    localStorage.getItem("continuum.message-bookmarks"),
  );
  expect(stored?.split(",")).toHaveLength(4);
  expect(stored).toMatch(/^[#a-z0-9/,\-]+$/);
  for (let i = 0; i < 170; i++) insert(crypto.randomUUID(), "后续 " + i);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(url + "/#today");
  await page.reload();
  await page.getByRole("button", { name: "切换导航" }).click();
  await menu.press("Enter");
  const dialog = page.getByRole("dialog", { name: "消息收藏" });
  const saved = dialog.getByRole("link");
  await expect(saved).toHaveCount(4);
  await expect(saved).toHaveText([
    /请审查和编辑共同复核/,
    /周五上午发给编辑/,
    /什么时候交付/,
    /验收模板/,
  ]);
  await dialog.screenshot({ path: info.outputPath("message-bookmarks.png") });
  expect(
    server.db.all("SELECT * FROM unread_replies WHERE manual=1"),
  ).toHaveLength(1);
  await dialog
    .locator(".saved-message")
    .filter({ hasText: "什么时候交付" })
    .getByRole("button", { name: "取消收藏" })
    .click();
  await expect(saved).toHaveCount(3);
  await expect(other.getByRole("button", { name: /消息收藏/ })).toContainText(
    "3",
  );
  await saved.last().press("Enter");
  const original = page.locator('[data-message-id="' + main + '"]');
  await expect(original).toBeFocused();
  await expect(original).toBeInViewport();
  await original.getByRole("button", { name: "取消收藏" }).click();
  await expect(other.getByRole("button", { name: /消息收藏/ })).toContainText(
    "2",
  );
  await other.close();
});

test("bookmarks load on demand, reject malformed destinations and allow removing a missing source", async ({
  chats,
  page,
}) => {
  const { url, server } = chats;
  const links = Array.from(
    { length: 9 },
    (_, i) => "#chat/message/" + (i + 1) + "/" + crypto.randomUUID(),
  );
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/conversation/preview"))
      requests.push(r.postDataJSON().id);
  });
  await page.addInitScript(
    (value) => localStorage.setItem("continuum.message-bookmarks", value),
    [...links, "https://example.org", links[0]].join(","),
  );
  await page.goto(url + "/#chat");
  const menu = page.getByRole("button", { name: /消息收藏/ });
  await expect(menu).toContainText("9");
  expect(requests).toHaveLength(0);
  await menu.click();
  const modal = page.getByRole("dialog", { name: "消息收藏" });
  await expect(modal.getByText("这条消息已不可用。")).toHaveCount(8);
  expect(requests).toHaveLength(8);
  await modal.getByRole("button", { name: "显示更多收藏" }).click();
  await expect(modal.getByText("这条消息已不可用。")).toHaveCount(9);
  const remove = modal.getByRole("button", { name: "取消收藏" });
  await remove.last().press("Enter");
  await expect(remove.last()).toBeFocused();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "continuum.message-bookmarks") throw new Error("Storage full");
      write.call(this, key, value);
    };
  });
  await remove.last().press("Enter");
  await expect(modal.getByRole("alert")).toHaveText("无法更新本机收藏。");
  await expect(remove).toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(menu).toContainText("8");
  expect(server.db.all("SELECT * FROM main_messages")).toHaveLength(0);
});

test("find in main chat pages through results before loading an old message and keeps the draft", async ({
  page,
  chats,
}) => {
  const { server, url } = chats;
  const original = crypto.randomUUID();
  server.db.tx(() => {
    for (let i = 1; i <= 220; i++)
      server.db.run(
        "INSERT INTO main_messages(id,role,kind,body,created) VALUES(?,?,'message',?,?)",
        i === 1 ? original : crypto.randomUUID(),
        i % 2 ? "user" : "assistant",
        i <= 26 ? "核对验收标准，第 " + i + " 条" : "之后的消息 " + i,
        new Date().toISOString(),
      );
  });
  const history: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/conversation?before")) history.push(r.url());
  });
  await page.goto(url + "/#chat");
  const draft = page.getByRole("textbox", { name: "发到主对话" });
  await draft.fill("接着昨天的讨论");
  await page.keyboard.press("Meta+f");
  const input = page.getByRole("searchbox", { name: "查找本会话消息" });
  await expect(input).toBeFocused();
  await input.fill("验收标准");
  await expect(page.locator(".message-match")).toHaveCount(25);
  await page.getByRole("button", { name: "更早的匹配结果" }).click();
  await expect(page.locator(".message-match")).toHaveCount(26);
  expect(history).toHaveLength(0);
  const hit = page.getByRole("button", { name: /验收标准，第 1 条/ });
  await hit.press("Enter");
  const row = page.locator('[data-message-id="' + original + '"]');
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
  expect(history).toHaveLength(2);
  await expect(draft).toHaveValue("接着昨天的讨论");
  await page.getByRole("button", { name: "回到最新" }).click();
  await expect(page.getByText("之后的消息 220", { exact: true })).toBeInViewport();
  await expect(page.locator(".jump-latest")).toHaveCount(0);
  await expect(draft).toHaveValue("接着昨天的讨论");
  await input.fill("没有这段文字");
  await expect(page.getByText("没有匹配的消息")).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
});

test("a narrow group search keeps an earlier match unread until the user jumps to it", async ({
  page,
  chats,
}, info) => {
  const { server, group, url } = chats;
  const thread = groupDetail(server.db, group).threads[0].id;
  const first = crypto.randomUUID();
  for (let i = 0; i < 88; i++)
    server.db.run(
      "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
      i ? crypto.randomUUID() : first,
      thread,
      i ? "记录 " + i : "谁来复核周报？",
      new Date().toISOString(),
      i ? "已确认 " + i : "周报由编辑复核，周五上午交付。",
    );
  server.db.run("DELETE FROM unread_replies WHERE group_turn<>?", first);
  const unread = () => server.db.all("SELECT * FROM unread_replies");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(url + "/#groups/" + group + "/" + thread);
  const draft = page.getByPlaceholder("发消息到群聊");
  await draft.fill("补充资料");
  await page.getByRole("button", { name: "会话详情" }).click();
  const drawer = page.getByRole("dialog");
  const input = drawer.getByRole("searchbox");
  await input.fill("周报");
  await expect(drawer.locator("mark")).toHaveText(["周报", "周报"]);
  await expect(drawer.getByRole("button", { name: /谁来复核/ })).toBeVisible();
  expect(unread()).toHaveLength(1);
  expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await drawer.screenshot({ path: info.outputPath("find-in-chat.png") });
  await drawer.getByRole("button", { name: /周五上午交付/ }).click();
  await expect(drawer).toHaveCount(0);
  await expect(
    page.getByText("周报由编辑复核，周五上午交付。"),
  ).toBeInViewport();
  await expect.poll(unread).toHaveLength(0);
  await expect(draft).toHaveValue("补充资料");
  await expect(page.getByRole("button", { name: "回到最新" })).toBeInViewport();
  server.db.run(
    "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
    crypto.randomUUID(), thread, "周报定稿", new Date().toISOString(), "周报审核完成",
  );
  await expect(page.getByRole("button", { name: "下方有新消息" })).toBeInViewport();
  await expect(page.getByText("周报由编辑复核，周五上午交付。")).toBeInViewport();
  expect(unread()).toHaveLength(1);
  await page.screenshot({ path: info.outputPath("jump-to-latest.png") });
  await page.getByRole("button", { name: "切换到英文" }).click();
  await page.getByRole("button", { name: "New messages below" }).click();
  await expect(page.getByText("周报审核完成")).toBeInViewport();
  await expect(page.locator(".jump-latest")).toHaveCount(0);
  await expect.poll(unread).toHaveLength(0);
  await expect(page.getByPlaceholder("Message the group")).toHaveValue("补充资料");
  expect(server.db.all("SELECT * FROM agent_runs")).toHaveLength(0);
});

test("direct chat search ignores a late result and resets when changing conversations", async ({
  page,
  chats,
}) => {
  const { server, editor, url } = chats;
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({
      key: "reply",
      type: "agent.message",
      title: "Cedar report is ready",
    });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  messageBot(server.s, editor, {
    key: crypto.randomUUID(),
    text: "Prepare a summary",
  });
  await server.worker.tick();
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/conversation/search", async (route) => {
    if (route.request().postDataJSON().query === "summary") await delayed;
    await route.continue();
  });
  await page.goto(url + "/#bots/" + editor + "/" + editor);
  await page.getByRole("button", { name: "切换到英文" }).click();
  const draft = page.getByPlaceholder("Message 编辑");
  await draft.fill("Keep this draft");
  await page.keyboard.press("Control+f");
  const input = page.getByRole("searchbox", { name: "Find in conversation" });
  await expect(input).toBeFocused();
  const sent = page.waitForRequest("**/api/v1/conversation/search");
  await input.fill("summary");
  await sent;
  await input.fill("cedar");
  const match = page.locator(".message-match");
  await expect(match).toContainText("Cedar report is ready");
  const returned = page.waitForResponse("**/api/v1/conversation/search");
  release();
  await returned;
  await expect(match).toContainText("Cedar report is ready");
  await input.press("Enter");
  await expect(page.locator(".bot-history [data-message-id]")).toBeFocused();
  await expect(draft).toHaveValue("Keep this draft");
  await page
    .getByRole("button", { name: "New conversation", exact: true })
    .click();
  await expect(draft).toHaveValue("");
  await page.keyboard.press("Control+f");
  await expect(input).toHaveValue("");
  await input.fill("cedar");
  await expect(page.getByText("No matching messages")).toBeVisible();
});

test("drafts reopen exact Bot and group threads without taking over unread links", async ({
  page,
  chats,
}, info) => {
  const { server, editor, group, url } = chats;
  const lookups: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/draft-targets")) lookups.push(r.url());
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const draft = page.getByPlaceholder("发消息给 编辑");
  const drafts = (count: number) => button("草稿 " + count);
  const picker = page.getByRole("dialog", { name: "草稿" });
  const first = url + "/#bots/" + editor + "/" + editor;
  await page.goto(first);
  await draft.fill("   ");
  expect(lookups).toHaveLength(0);
  await draft.fill("整理周一的数据");
  await expect(drafts(1)).toBeVisible();
  await draft.fill("整理周一的数据 · Q4");
  await button("新建会话").click();
  await expect(draft).toHaveValue("");
  const second = page.url();
  await draft.fill("周二的资料");
  await expect(drafts(2)).toBeVisible();
  await page.getByRole("link", { name: "周报", exact: true }).click();
  const groupDraft = page.getByPlaceholder("发消息到群聊");
  await groupDraft.fill("@编辑 请检查图表");
  const groupUrl = page.url();
  await button("新建会话").click();
  await expect(groupDraft).toHaveValue("");
  const last = groupDetail(server.db, group).threads[0].id;
  server.db.run(
    "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
    crypto.randomUUID(),
    last,
    "确认时间",
    new Date().toISOString(),
    "已确认",
  );
  await page.goto(url + "/#chat");
  await page.reload();
  await expect(drafts(3)).toBeVisible();
  await expect(page.locator("#navigation")).not.toContainText("Q4");
  const unread = page.getByRole("link", { name: "周报", exact: true });
  await expect(unread).toHaveAttribute("href", new RegExp(last + "/reply-"));
  await drafts(3).press("Enter");
  await expect(picker.getByRole("link")).toHaveCount(3);
  await picker.screenshot({ path: info.outputPath("chat-drafts.png") });
  await picker.getByRole("link", { name: /周二的资料/ }).press("Enter");
  await expect(page).toHaveURL(second);
  await expect(draft).toHaveValue("周二的资料");
  await draft.fill("");
  await drafts(2).click();
  await picker.getByRole("link", { name: /整理周一/ }).click();
  await expect(page).toHaveURL(first);
  await expect(draft).toHaveValue("整理周一的数据 · Q4");
  await expect(unread).toHaveAttribute("href", new RegExp(last + "/reply-"));
  expect(lookups.every((address) => !address.includes("Q4"))).toBe(true);
  expect(server.db.all("SELECT id FROM agent_runs")).toHaveLength(0);
  await button("发送").click();
  await expect(drafts(1)).toBeVisible();
  await page.setViewportSize({ width: 375, height: 750 });
  await button("切换导航").click();
  await drafts(1).click();
  await picker.getByRole("link", { name: /请检查图表/ }).click();
  await expect(page).toHaveURL(groupUrl);
  await expect(groupDraft).toHaveValue("@编辑 请检查图表");
  await groupDraft.fill("");
  await button("切换导航").click();
  await expect(drafts(1)).toHaveCount(0);
  await expect(unread).toHaveAttribute("href", new RegExp(last + "/reply-"));
});

test("manual reminders persist across tabs until the marked reply opens or is cleared", async ({
  page, chats, context,
}, info) => {
  const { server, editor, group, url } = chats;
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({ key: "reply", type: "agent.message", title: "等你核对后再归档。" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  messageBot(server.s, editor, { key: crypto.randomUUID(), text: "检查本周的交付" });
  await server.worker.tick();
  const chat = url + "/#bots/" + editor + "/" + editor;
  await page.goto(chat);
  const other = await context.newPage();
  await other.goto(chat);
  const mark = page.getByRole("button", { name: "标为未读" });
  const clear = page.getByRole("button", { name: "标为已读" });
  const link = page.getByRole("link", { name: "编辑", exact: true });
  await expect.poll(() => server.db.all("SELECT id FROM unread_replies")).toHaveLength(0);
  await page.bringToFront();
  await mark.press("Enter");
  await expect(clear).toBeVisible();
  await other.bringToFront();
  await expect(other.getByRole("button", { name: "标为已读" })).toBeVisible();
  await page.bringToFront();
  await page.reload();
  await expect(clear).toBeInViewport();
  await expect(link).toHaveAttribute("href", /\/mark-\d+$/);
  await page.screenshot({ path: info.outputPath("manual-unread.png") });
  await link.click();
  await expect(mark).toBeVisible();
  await expect(link).not.toHaveAttribute("aria-description", "有未读回复");
  await mark.click();
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(mark).toBeVisible();
  await other.close();

  const thread = groupDetail(server.db, group).threads[0].id;
  server.db.run(
    "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
    crypto.randomUUID(), thread, "校对", new Date().toISOString(), "再看一遍",
  );
  await page.goto(url + "/#groups/" + group + "/" + thread);
  await page.setViewportSize({ width: 375, height: 700 });
  await mark.click();
  await expect(clear).toBeInViewport();
  await page.getByRole("button", { name: "切换到英文" }).click();
  await page.getByRole("button", { name: "Mark reply as read" }).click();
  await expect(page.getByRole("button", { name: "Mark as unread" })).toBeVisible();
  await expect.poll(() => server.db.all("SELECT id FROM unread_replies")).toHaveLength(0);
});

test("unread links open the right conversation and sync only visible replies across tabs", async ({
  page,
  chats,
  context,
}, info) => {
  const { server, editor, group, url } = chats;
  server.s.adapters.codex.start = async (c) => {
    c.reference(c.id, c.id);
    c.emit({ key: "start", type: "run.started", title: "start" });
    c.emit({ key: "reply", type: "agent.message", title: "报告已整理" });
    c.emit({ key: "done", type: "run.completed", title: "done" });
  };
  await page.goto(url + "/#chat");
  const filter = page.getByRole("button", { name: "只看未读" });
  await filter.click();
  await expect(page.getByText("没有未读回复")).toBeVisible();
  messageBot(server.s, editor, { key: crypto.randomUUID(), text: "整理草稿" });
  newConversation(server.db, editor);
  await page.reload();
  const unread = page.locator(".bot-links [aria-description='有未读回复']");
  await expect(page.locator(".bot-links strong")).toHaveCount(3);
  await expect(unread).toHaveCount(0);
  await server.worker.tick();
  await expect(unread).toHaveCount(1);
  const thread = groupDetail(server.db, group).threads[0].id;
  await sendGroup(server.s, server.conversation.route, thread, {
    key: crypto.randomUUID(),
    text: "@编辑 汇总周报",
    revision: 1,
  });
  await server.worker.tick();
  await server.worker.tick();
  await expect(unread).toHaveCount(2);
  await page.reload();
  await page.setViewportSize({ width: 800, height: 760 });
  await filter.click();
  await expect(page.locator(".bot-links strong")).toHaveCount(2);
  expect(
    await page
      .locator(".bot-label")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("unread-sidebar.png") });
  const other = await context.newPage();
  await other.goto(url + "/#chat");
  await other.getByRole("link", { name: "编辑", exact: true }).click();
  await expect(other.getByRole("log")).toContainText("整理草稿");
  await expect(other.getByRole("log")).toContainText("报告已整理");
  await expect(unread).toHaveCount(1);
  await expect(unread).toContainText("周报");
  await other.close();
  await page.bringToFront();
  await unread.click();
  await expect(page.getByRole("log")).toContainText("报告已整理");
  await expect(page.getByText("没有未读回复")).toBeVisible();
  await filter.click();
  await expect(page.locator(".bot-links strong")).toHaveCount(3);
});

test("an unread link reaches an older page without marking offscreen replies as read", async ({
  page,
  chats,
}) => {
  const { server, group, url } = chats;
  const thread = groupDetail(server.db, group).threads[0].id;
  for (let i = 1; i <= 46; i++) {
    server.db.run(
      "INSERT INTO bot_group_turns(id,thread_id,revision,content,created,answer) VALUES(?,?,1,?,?,?)",
      crypto.randomUUID(),
      thread,
      "原文 " + i,
      new Date().toISOString(),
      "回复 " + i,
    );
  }
  server.db.run("DELETE FROM unread_replies WHERE id > 1 AND id < 46");
  await page.goto(url + "/#chat");
  const link = page.getByRole("link", { name: "周报", exact: true });
  await expect(link).toHaveAttribute("href", /reply-1$/);
  await link.click();
  await expect(page.getByText("回复 1", { exact: true })).toBeInViewport();
  await expect(link).toHaveAttribute("href", /reply-46$/);
  await link.click();
  await expect(page.getByText("回复 46", { exact: true })).toBeInViewport();
  await expect(link).not.toHaveAttribute("aria-description", "有未读回复");
});

test("Bot settings list scheduled assignments across threads and link to management", async ({
  page,
  chats,
}, info) => {
  const { server, editor, url } = chats;
  const send = (text: string) =>
    server.conversation.send({ text, key: crypto.randomUUID() });
  await send("@编辑 /daily 09:00 整理昨日进展");
  await send("@编辑 /daily 14:30 汇总评审意见");
  await send("@审查 /daily 17:20 复核本周发布记录");
  const { id } = server.db.must(
    "SELECT id FROM goals WHERE title=?",
    "汇总评审意见",
  );
  server.db.run("UPDATE goals SET state='paused' WHERE id=?", id);
  const thread = newConversation(server.db, editor);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("会话详情").click();
    await page
      .locator(".details-tabs")
      .getByRole("button", { name: "Bot 设置" })
      .click();
  };
  const schedules = page.getByRole("region", { name: "定时委托" });
  const items = schedules.getByRole("link");
  const path = url + "/#bots/" + editor + "/" + thread;
  await page.goto(path);
  await open();
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText("整理昨日进展");
  await expect(items.first()).toContainText("09:00");
  await expect(items.last()).toContainText("已暂停");
  await expect(items.last().locator("time")).toHaveCount(0);
  await expect(schedules).not.toContainText("复核本周发布记录");
  await page.screenshot({ path: info.outputPath("bot-schedules.png") });
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(page.getByRole("dialog", { name: "会话详情" })).toBeVisible();
  await expect(items.last()).toHaveAttribute("href", "#goal/" + id);
  await items.last().scrollIntoViewIfNeeded();
  expect(
    await schedules.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("bot-schedules-mobile.png") });
  await items.last().click();
  await expect(page.locator(".goal-header h1")).toHaveText("汇总评审意见");
  await expect(page.locator(".goal-facts")).not.toContainText("下次");
  await button("管理委托").click();
  await button("恢复目标").click();
  await expect(page.locator(".goal-facts")).toContainText("14:30");
  await page.goto(path);
  await open();
  await expect(schedules.locator("time")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.goto(url + "/#chat");
  await open();
  await expect(schedules).toContainText("这个 Bot 暂时没有定时委托");
  expect(server.db.all("SELECT id FROM agent_runs")).toHaveLength(0);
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

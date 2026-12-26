import { expect } from "@playwright/test";
import { test } from "./chat-fixture.ts";

test("group participation explains a quiet turn and a matched turn", async ({
  chats,
  page,
}) => {
  const { url, editor, group } = chats;
  await page.goto(url + "/#bots/" + editor);
  await page.getByRole("button", { name: "编辑 Bot" }).click();
  await page.getByText("高级设置", { exact: true }).click();
  await page.getByLabel("按关键词主动参与群聊").fill("周报, 会议记录");
  await page.getByRole("checkbox", { name: /允许在同一群话题/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: /保存/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(url + "/#groups/" + group);
  const draft = page.getByRole("textbox", { name: "发消息到群聊" });
  await draft.fill("你好");
  await draft.press("Enter");
  await expect(page.getByText("没有成员匹配 · 未启动")).toBeVisible();
  await draft.fill("整理周报");
  await draft.press("Enter");
  await expect(page.getByText("匹配群聊关键词")).toBeVisible();
  await page.reload();
  await expect(page.getByText("匹配群聊关键词")).toHaveCount(1);
});

test("a task record can be inspected and corrected in conversation details", async ({
  chats,
  page,
}) => {
  const { url, editor } = chats;
  await page.goto(url + "/#bots/" + editor);
  const open = async () => {
    await page.getByRole("button", { name: "会话详情" }).click();
    await page.getByRole("button", { name: "Bot 设置", exact: true }).click();
    await page.locator(".task-record summary").click();
  };
  await open();
  const requirements = page.getByLabel("已确认要求");
  await requirements.fill("只写合并的改动");
  await page.getByRole("button", { name: "保存任务记录" }).click();
  await expect(page.locator(".task-record summary")).toContainText("使用中");
  await page.reload();
  if (!(await page.locator(".task-record").count())) await open();
  await expect(requirements).toHaveValue("只写合并的改动");
  await requirements.fill("");
  await page.getByRole("button", { name: "保存任务记录" }).click();
  await expect(page.locator(".task-record summary")).not.toContainText(
    "使用中",
  );
});

test("a private follow-up can be withdrawn without losing the next draft", async ({
  chats,
  page,
}) => {
  const { url, editor } = chats;
  await page.goto(url + "/#bots/" + editor);
  const draft = page.getByRole("textbox", { name: "发消息给 编辑" });
  for (const text of ["整理周报", "只列合并的改动"]) {
    await draft.fill(text);
    await draft.press("Enter");
    await expect(draft).toHaveValue("");
    await expect(page.locator(".bot-request").last()).toHaveText(text);
  }
  await draft.fill("尚未发送");
  await expect(page.getByText(/将按顺序另起一轮/)).toHaveCount(2);
  await page.getByRole("button", { name: "撤回消息" }).last().click();
  await expect(page.getByText(/已撤回 · 未发送给 Bot/)).toBeVisible();
  await expect(draft).toHaveValue("尚未发送");
  await page.reload();
  await expect(page.getByRole("button", { name: "撤回消息" })).toHaveCount(1);
});

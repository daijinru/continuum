import { expect } from "@playwright/test";
import { test } from "./chat-fixture.ts";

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

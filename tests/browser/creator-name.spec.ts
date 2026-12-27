import { expect } from "@playwright/test";
import { test } from "./chat-fixture.ts";

test("opt in to retaining the latest manual Bot name across revisions and new answers", async ({
  page,
  chats,
}) => {
  const request = "帮我做一个核对助手";
  const question = "想核对什么？";
  const prompts: string[] = [];
  chats.server.creator.generate = async (prompt, _meter, validate) => {
    prompts.push(prompt);
    if (prompts.length === 1)
      return validate({
        reply: question,
        choices: ["票据", "运单"],
        draft: null,
      });
    return validate({
      reply: "draft",
      choices: [],
      draft: {
        name: "建议名" + prompts.length,
        role: "核对职责" + prompts.length,
        avatar: "🔍",
        skill: { name: "去重", instructions: "按编号列出重复项。" },
        firstTask: "核对编号 A1、A1、B2。",
        output: "reply",
      },
    });
  };
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const name = page.getByRole("textbox", { name: "Bot 名称", exact: true });
  const role = page.getByRole("textbox", { name: "职责", exact: true });
  const keep = page.getByRole("checkbox", { name: "改稿和重新回答时保留名称" });
  const input = page.getByLabel("告诉创建助手你的需求");
  async function revise(message: string) {
    await page.getByLabel("补充修改要求").fill(message);
    await button("更新草稿").click();
  }

  await page.goto(chats.url + "/#bot-creator");
  await input.fill(request);
  await button("生成草稿").click();
  await button("票据").click();
  await button("生成草稿").click();
  await expect(name).toHaveValue("建议名2");
  await expect(keep).not.toBeChecked();
  await name.fill("小算盘");
  await keep.check();
  await page.reload();
  await expect(keep).toBeChecked();
  await expect(name).toHaveValue("小算盘");
  expect(prompts).toHaveLength(2);

  await revise("也核对金额差异");
  await expect(role).toHaveValue("核对职责3");
  await expect(name).toHaveValue("小算盘");
  await page.getByText("原始需求与回答").click();
  await button("重新回答").click();
  await button("运单").click();
  await button("按新回答起草").click();
  await expect(role).toHaveValue("核对职责4");
  await expect(name).toHaveValue("小算盘");
  await expect(keep).toBeChecked();
  expect(prompts[3]).not.toContain("小算盘");
  expect(JSON.parse(prompts[3].split("\n").at(-1)!)).toEqual({
    message: "运单",
    context: { request, question },
  });

  await name.fill("小邮差");
  await revise("标出物流状态冲突");
  await expect(role).toHaveValue("核对职责5");
  await expect(name).toHaveValue("小邮差");
  await keep.uncheck();
  await revise("补充交付时间");
  await expect(name).toHaveValue("建议名6");

  await keep.check();
  await button("重新开始").click();
  await expect(input).toHaveValue("");
  await page.reload();
  await input.fill("核对数据表中的重复记录");
  await button("生成草稿").click();
  await expect(name).toHaveValue("建议名7");
  await expect(keep).not.toBeChecked();

  // A preferred name still has to be available when the Bot is saved.
  await name.fill("审查");
  await keep.check();
  await button("创建并打开私聊").click();
  await expect(page.getByRole("alert")).toHaveText("这个 Bot 名称已被使用。");
  await expect(keep).toBeChecked();
  await name.fill("核对专员");
  await button("创建并打开私聊").click();
  await expect(page.getByPlaceholder("发消息给 核对专员")).toBeVisible();
  await page.goto(chats.url + "/#bot-creator");
  await input.fill("帮我检查票据");
  await button("生成草稿").click();
  await expect(name).toHaveValue("建议名8");
  await expect(keep).not.toBeChecked();
});

import { expect } from "@playwright/test";
import { test } from "./chat-fixture.ts";

test("clarification cards keep both previews locally and submit only the edited choice on a phone", async ({
  page,
  chats,
}) => {
  const request = "帮我做一个采购助手";
  const question = "主要处理哪类采购工作？";
  const quotes = {
    label: "比对报价",
    description: "统一币种和含税口径，标明各供应商的报价差异和待确认项。",
  };
  const delivery = {
    label: "核对交期",
    description: "逐单核对承诺日期和实际到货时间，列出延误天数。",
  };
  const prompts: string[] = [];
  chats.server.creator.generate = async (prompt, _meter, validate) => {
    prompts.push(prompt);
    if (prompts.length === 1)
      return validate({
        reply: question,
        choices: [quotes, delivery],
        draft: null,
      });
    return validate({
      reply: "draft",
      choices: [],
      draft: {
        name: "报价员",
        avatar: "🔍",
        role: "比较供应商报价",
        skill: { name: "比价", instructions: "按含税价格排序，标明缺失字段。" },
        firstTask: "比较含税报价 90 元和 100 元。",
        output: "reply",
      },
    });
  };

  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const card = (name: string) => page.getByRole("button", { name });
  const input = page.getByLabel("告诉创建助手你的需求");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(chats.url + "/#bot-creator");
  await input.fill(request);
  await button("生成草稿").click();
  await expect(page.getByText(question)).toBeVisible();
  for (const { label, description } of [quotes, delivery]) {
    await expect(card(label)).toContainText(description);
    expect(
      await card(label).evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await card(quotes.label).click();
  await expect(input).toHaveValue(quotes.label + "\n" + quotes.description);
  expect(
    await input.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  ).toBe(true);
  const edited = quotes.label + "\n只比较含税人民币单价。";
  await input.fill(edited);
  await page.reload();
  await expect(input).toHaveValue(edited);
  await expect(card(delivery.label)).toContainText(delivery.description);
  expect(prompts).toHaveLength(1);
  await button("生成草稿").click();
  await expect(page.getByLabel("Bot 名称")).toHaveValue("报价员");
  expect(JSON.parse(prompts[1].split("\n").at(-1)!)).toEqual({
    message: edited,
    context: { request, question },
  });
  expect(prompts[1]).not.toContain(delivery.description);
  expect(prompts[1]).not.toContain(quotes.description);

  await page.reload();
  await page.getByText("原始需求与回答").click();
  await button("重新回答").click();
  const answer = page.getByLabel("新回答", { exact: true });
  await expect(answer).toHaveValue(edited);
  await expect(card(quotes.label)).toContainText(quotes.description);
  await expect(card(delivery.label)).toContainText(delivery.description);
  await card(delivery.label).click();
  await expect(answer).toHaveValue(
    delivery.label + "\n" + delivery.description,
  );
  expect(prompts).toHaveLength(2);
});

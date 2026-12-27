import { expect } from "@playwright/test";
import { test } from "./chat-fixture.ts";

test("switching creator examples only replaces untouched suggestions and preserves the original brief", async ({
  page,
  chats,
}) => {
  const { server, url } = chats;
  const requests: string[] = [];
  server.creator.generate = async (prompt, _meter, validate) => {
    requests.push(JSON.parse(prompt.split("\n").at(-1)!).message);
    return validate({ reply: "给哪个团队使用？", choices: [], draft: null });
  };
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const cards = page.locator(".creator-examples button");
  const input = page.getByLabel("告诉创建助手你的需求");
  await page.goto(url + "/#bot-creator");
  await button("客户服务").click();
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText("工单分流");
  await cards.first().click();
  const support = await input.inputValue();
  expect(support.length).toBeGreaterThan(0);
  await button("撤回示例").click();
  await expect(input).toHaveValue("");

  const prefix = "  面向内部团队\n只处理中文资料。  ";
  await input.fill(prefix);
  await cards.first().click();
  await expect(input).toHaveValue(prefix + "\n" + support);
  await button("技术研发").click();
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText("复现缺陷");
  await expect(input).toHaveValue(prefix + "\n" + support);
  await cards.first().click();
  const replacement = await input.inputValue();
  expect(replacement.startsWith(prefix + "\n")).toBe(true);
  expect(replacement).not.toContain(support);
  await button("撤回示例").click();
  await expect(input).toHaveValue(prefix);

  await cards.first().click();
  await expect(input).toHaveValue(replacement);
  const edited = replacement + "\n列出待核实的信息。";
  await input.fill(edited);
  await cards.last().click();
  expect((await input.inputValue()).startsWith(edited + "\n")).toBe(true);
  await button("撤回示例").click();
  await page.reload();
  await expect(input).toHaveValue(edited);
  expect(requests).toEqual([]);
  await button("生成草稿").click();
  await expect(page.getByText("给哪个团队使用？")).toBeVisible();
  expect(requests).toEqual([edited.trim()]);
});

test("English examples fit a phone and never truncate a nearly full brief", async ({
  page,
  chats,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(chats.url + "/#bot-creator");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("切换到英文").click();
  const input = page.getByLabel("Message Bot Creator");
  const cards = page.locator(".creator-examples button");
  await button("Customer support").click();
  await expect(cards).toHaveCount(3);
  await cards.first().click();
  await expect(input).toHaveValue(/[a-z]+/i);
  await expect(input).not.toHaveValue(/\p{Script=Han}/u);
  await button("Undo example").click();
  await expect(input).toHaveValue("");
  await button("Engineering").click();
  const brief = "x".repeat(1999);
  await input.fill(brief);
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) await expect(card).toBeDisabled();
  await expect(input).toHaveValue(brief);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await input.fill("");
  await expect(cards.first()).toBeEnabled();
});

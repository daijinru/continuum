import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

test("switch languages without losing the draft or translating stored messages", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Main chat" })).toBeVisible();
  const draft = "给 Lena 的 notes";
  await page.getByRole("textbox", { name: "Message main chat" }).fill(draft);
  await page.getByRole("combobox", { name: "Language" }).selectOption("zh-CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("textbox", { name: "发到主对话" })).toHaveValue(
    draft,
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "主对话" })).toBeVisible();
  await page.getByRole("combobox", { name: "语言" }).selectOption("en");
  await page.getByRole("button", { name: "Check progress" }).click();
  await expect(page.locator("article.user").last()).toContainText(
    "How is everything going?",
  );
  await expect(page.locator("article.assistant").last()).toContainText(
    /Last run|Queued|Awaiting|Next:|No assignments|Waiting|No runs/i,
  );
  await expect(
    page.getByRole("textbox", { name: "Message main chat" }),
  ).toHaveValue(draft);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Workspace settings" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

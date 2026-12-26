import { expect, test } from "@playwright/test";

test("copy code isolates a block, preserves whitespace and waits for the clipboard", async ({
  page,
}, info) => {
  const code = [
    "function summary(items) {",
    "  const count = items.length;",
    "",
    '  return count < 1 ? "空" : "A & B";',
    "}",
  ].join("\n");
  const line = "    title: " + "weekly-report-".repeat(6);
  const body = [
    "在 `summary` 中汇总本周记录。",
    "```js\n" + code + "\n```",
    "再核对这段配置。",
    "~~~\n" + line + "\n\towner: editor\n\n~~~",
  ].join("\n\n");
  const writes: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let deny = false;
  await page.exposeFunction("copySample", async (value: string) => {
    if (deny) throw new Error("No clipboard access");
    writes.push(value);
    await pending;
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (value: string) => Reflect.get(window, "copySample")(value),
      },
    });
  });
  await page.route(/\/api\/v1\/conversation(?:\?|$)/, (r) =>
    r.fulfill({
      json: {
        data: [
          {
            id: "sample",
            role: "assistant",
            seq: 1,
            kind: "result",
            refs: [],
            created: "2026-12-25T09:30:00Z",
            body,
          },
        ],
      },
    }),
  );
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/#chat");
  const blocks = page.locator(".markdown-code");
  await expect(blocks).toHaveCount(2);
  await expect(page.locator(".markdown-body p code")).toHaveText("summary");
  await expect(page.getByRole("button", { name: "复制代码" })).toHaveCount(2);
  const first = blocks.first(),
    second = blocks.last();
  await expect(first.locator("small")).toHaveText("js");
  await first.getByRole("button", { name: "复制代码" }).press("Enter");
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toBe(code);
  await expect(first.getByRole("status")).toBeEmpty();
  release();
  await expect(first.getByRole("status")).toHaveText("已复制");
  await expect(second.getByRole("status")).toBeEmpty();
  expect(
    await second
      .locator("pre")
      .evaluate((el) => el.scrollWidth > el.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath("copy-code.png") });
  await page.getByRole("button", { name: "切换到英文" }).click();
  const other = second.getByRole("button", { name: "Copy code" });
  deny = true;
  await other.click();
  await expect(second.getByRole("status")).toContainText("Copy failed");
  expect(writes).toHaveLength(1);
  deny = false;
  await other.click();
  await expect(second.getByRole("status")).toHaveText("Copied");
  expect(writes[1]).toBe(line + "\n\towner: editor\n");
});

import { test, expect } from "@playwright/test";

test("copying a single table preserves Markdown or spreadsheet columns and recovers from denial", async ({
  page,
}, info) => {
  // No test writes to the system clipboard.
  const writes: string[] = [];
  let denied = false;
  await page.exposeFunction("captureTable", (text: string) => {
    if (denied) throw Error("Clipboard denied");
    writes.push(text);
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (text: string) => Reflect.get(window, "captureTable")(text),
      },
    });
  });
  const first = [
    "| 交付物 | 负责人 | 变化 |",
    "| :--- | :--- | ---: |",
    "| [周报](https://example.com) | **编辑** | -12.5% |",
    "| 图表 \\| 附录 | | `+3` |",
  ].join("\n");
  const second = [
    "记录 | 说明",
    "--- | ---",
    "第 1 项 | =1+2",
    "第 2 项 | @编辑",
  ].join("\n");
  const body = ["本周交付清单", first, "另附原始备注", second, "只供核对"].join(
    "\n\n",
  );
  await page.route(/\/api\/v1\/conversation(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: "delivery",
            seq: 1,
            role: "assistant",
            kind: "result",
            refs: [],
            body,
            created: "2026-12-25T10:00:00Z",
          },
        ],
      },
    }),
  );
  await page.goto("/#chat");
  const tables = page.locator(".markdown-table");
  await expect(tables).toHaveCount(2);
  const top = tables.first(),
    lower = tables.last();
  await expect(top.getByRole("link", { name: "周报" })).toBeVisible();
  await top
    .getByRole("button", { name: "将表格复制为 Markdown" })
    .press("Enter");
  await expect(top.getByRole("status")).toHaveText("已复制");
  expect(writes).toEqual([first]);
  await top.getByRole("button", { name: "复制到电子表格" }).click();
  await expect
    .poll(() => writes.at(-1))
    .toBe("交付物\t负责人\t变化\n周报\t编辑\t-12.5%\n图表 | 附录\t\t+3");
  await expect(lower.getByRole("status")).toBeEmpty();
  await page
    .locator("article")
    .filter({ has: tables.first() })
    .screenshot({ path: info.outputPath("copy-table.png") });
  await page.setViewportSize({ width: 375, height: 710 });
  await page.getByRole("button", { name: "切换到英文" }).click();
  await lower.getByRole("button", { name: "Copy table as Markdown" }).click();
  await expect.poll(() => writes.at(-1)).toBe(second);
  const paste = lower.getByRole("button", {
    name: "Copy table for a spreadsheet",
  });
  denied = true;
  await paste.press("Enter");
  await expect(lower.getByRole("status")).toContainText("Copy failed");
  expect(writes).toHaveLength(3);
  denied = false;
  await paste.click();
  await expect(lower.getByRole("status")).toHaveText("Copied");
  expect(writes[3]).toBe("记录\t说明\n第 1 项\t'=1+2\n第 2 项\t'@编辑");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath("copy-table-mobile.png") });
});

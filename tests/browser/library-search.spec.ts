import { expect, test } from "@playwright/test";

test("library search narrows paths and full delivery text without asking the service again", async ({
  page,
}, info) => {
  // Isolate typing from the normal library refresh on replayed workspace changes.
  await page.route("**/api/v1/stream?*", (route) => route.fulfill({ status: 204 }));
  const results = [
    "进展记录".repeat(100) + " Cedar[1] 发布报告已交付",
    "排期调整",
  ];
  await page.route("**/api/v1/conversation", (route) =>
    route.fulfill({
      json: {
        data: results.map((body, index) => ({
          id: "result-" + index,
          seq: index + 1,
          role: "assistant",
          kind: "result",
          refs: [],
          body,
          created: "2026-12-20T08:30:00Z",
        })),
      },
    }),
  );
  const requests: string[] = [];
  await page.route("**/api/v1/conversation/library?*", (route) => {
    requests.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        data: [
          {
            id: "report",
            run_id: "source",
            path: "项目/归档/Cedar[1] 发布报告.md",
          },
          { id: "plan", run_id: "other", path: "备忘/本周安排.md" },
        ],
      },
    });
  });
  await page.goto("/#chat");
  await page.getByRole("button", { name: "会话详情" }).click();
  const panel = page.locator(".details-body");
  await panel.getByRole("button", { name: "资料库" }).click();
  const search = panel.getByRole("searchbox", { name: "搜索文件和交付内容" });
  const files = panel.getByRole("link");
  await expect(files).toHaveCount(2);
  await search.fill("  cedar[1]  ");
  await expect(files).toHaveCount(1);
  await expect(files).toHaveAttribute("href", "#run/source");
  await expect(panel.locator("mark")).toHaveText(["Cedar[1]", "Cedar[1]"]);
  await expect(panel).not.toContainText("排期调整");
  await panel.screenshot({ path: info.outputPath("library-search.png") });
  await search.fill("不存在的文件");
  await expect(panel.getByText("没有匹配的文件")).toBeVisible();
  await expect(panel.getByText("没有匹配的交付")).toBeVisible();
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(files).toHaveCount(2);
  await expect(panel).toContainText("排期调整");
  expect(requests).toEqual(["?scope=main"]);

  await search.fill("归档");
  await page.getByRole("button", { name: "切换到英文" }).click();
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(page.getByRole("dialog")).toBeVisible();
  const input = panel.getByRole("searchbox", {
    name: "Search files and deliveries",
  });
  await expect(input).toHaveValue("归档");
  await expect(files).toHaveCount(1);
  await expect(panel.getByText("No matching deliveries")).toBeVisible();
  await panel.getByRole("button", { name: "Clear search" }).click();
  await expect(input).toBeFocused();
  await expect(files).toHaveCount(2);
  await input.fill("发布报告");
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await panel.getByRole("button", { name: /发布报告已交付/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-message-id="result-0"]')).toBeInViewport();
});

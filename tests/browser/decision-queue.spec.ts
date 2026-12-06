import { expect, test, type Locator } from "@playwright/test";

const top = (element: Locator) => element.evaluate(node => node.getBoundingClientRect().top);

for (const width of [1280, 390]) {
  test(`selecting decisions preserves the reading position at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 800 });
    const { data: [sample] } = await (await request.get("/api/v1/inbox")).json();
    const rows = Array.from({ length: 100 }, (_, index) => ({
      ...sample, id: String(index), goal: "Decision " + index, status: "approved",
    }));
    await page.route("**/api/v1/inbox", route => route.fulfill({ json: { data: rows } }));
    await page.route("**/api/v1/inbox/*", route => {
      const index = Number(route.request().url().split("/").pop());
      return route.fulfill({ json: { data: { ...rows[index], audit: [] } } });
    });
    await page.goto("/#inbox");
    const history = page.getByRole("button", { name: "处理历史 100" });
    await history.click();
    const title = page.getByRole("heading", { name: "需要你决定" });
    const titleY = await top(title);
    const tabY = await top(history);
    const detail = page.locator(".decision");
    for (const index of [60, 68, 99, 63]) {
      const row = page.locator(`a[href="#inbox/${index}"]`);
      await row.evaluate(node => node.scrollIntoView({ block: "center" }));
      const rowY = await top(row);
      await row.click();
      await expect(detail.getByRole("link", { name: rows[index].goal, exact: true })).toBeVisible();
      expect(Math.abs(await top(row) - rowY)).toBeLessThan(2);
      expect(await top(title)).toBeCloseTo(titleY, 0);
      expect(await top(history)).toBeCloseTo(tabY, 0);
      const box = (await row.boundingBox())!;
      const card = (await detail.boundingBox())!;
      if (width > 900) {
        expect(card.x).toBeGreaterThan(box.x + box.width);
        expect(Math.abs(card.y - box.y)).toBeLessThan(2);
      } else {
        expect(card.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
        expect(card.y).toBeLessThan(box.y + box.height + 20);
      }
      if (index === 99) {
        const lastAction = detail.getByRole("button", { name: "跟进此请求" });
        await lastAction.scrollIntoViewIfNeeded();
        await expect(lastAction).toBeInViewport({ ratio: 1 });
      }
    }
    await page.goBack();
    await expect(detail.getByRole("link", { name: "Decision 99", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('a[href="#inbox/99"]')).toBeInViewport();
  });
}

test("a linked pending decision outside the list opens beside its row", async ({ page, request }) => {
  const { data: [sample] } = await (await request.get("/api/v1/inbox")).json();
  const rows = Array.from({ length: 25 }, (_, i) => ({ ...sample, id: String(i), goal: "Request " + i, status: "pending" }));
  const linked = { ...sample, id: "extra", goal: "Linked request", status: "pending" };
  await page.route("**/api/v1/inbox", route => route.fulfill({ json: { data: rows } }));
  await page.route("**/api/v1/inbox/extra", route => route.fulfill({ json: { data: { ...linked, audit: [] } } }));
  await page.goto("/#inbox/extra");
  const row = page.locator('a[href="#inbox/extra"]');
  await expect(row).toBeInViewport({ ratio: 1 });
  const detail = page.locator(".decision");
  await expect(detail.getByRole("link", { name: "Linked request", exact: true })).toBeInViewport();
  expect(await top(detail)).toBeCloseTo(await top(row), 0);
  await page.getByRole("button", { name: "处理历史 0" }).click();
  await expect(detail).toHaveCount(0);
  await page.goBack();
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "待处理 26" })).toHaveAttribute("aria-pressed", "true");
});

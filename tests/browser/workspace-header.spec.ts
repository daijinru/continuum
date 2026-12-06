import { expect, test } from "@playwright/test";

test("the shared header stays at the top of each scrolling workspace page", async ({ page, request }) => {
  const { data: items } = await (await request.get("/api/v1/inbox")).json();
  const item = items.find((item: { run_id?: string }) => item.run_id);
  const routes = [
    "goals", "goal/" + item.goal_id, "today", "inbox", "inbox/" + item.id,
    "activity", "run/" + item.run_id, "monitor", "settings", "settings/connectors",
  ];
  await page.setViewportSize({ width: 1120, height: 320 });
  const header = page.getByRole("banner");
  for (const route of routes) {
    await test.step(route, async () => {
      await page.goto("/#" + route);
      await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
      // Even routes with little demo data must support a full page of scrolling.
      const inbox = route.split("/")[0] === "inbox";
      const scroller = page.locator(inbox ? ".inbox-scroll" : "html");
      await page.addStyleTag({ content: (inbox ? ".inbox-scroll > div" : "main") + " { min-height: 200vh; }" });
      await scroller.evaluate(node => node.scrollTo(0, 240));
      await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(200);
      expect((await header.boundingBox())!.y).toBe(0);
      await expect(header.getByRole("button", { name: "切换到英文" })).toBeInViewport({ ratio: 1 });
      await expect(header.getByRole("button", { name: "切换明暗主题" })).toBeInViewport({ ratio: 1 });
    });
  }
});

test("My assignments keeps the mobile menu and toolbar controls usable after scrolling", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await page.emulateMedia({ colorScheme: "light" });
  const { data: [sample] } = await (await request.get("/api/v1/goals")).json();
  const goals = Array.from({ length: 20 }, (_, i) => ({ ...sample, id: String(i), title: "委托 " + i }));
  await page.route("**/api/v1/goals", route => route.fulfill({ json: { data: goals } }));
  await page.goto("/#goals");
  await expect(page.getByRole("main").getByRole("link")).toHaveCount(goals.length);
  await page.mouse.move(240, 350);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
  const header = page.getByRole("banner");
  await expect(header).toBeInViewport({ ratio: 1 });
  await expect(header).toContainText("我的委托");
  await header.getByRole("button", { name: "切换到英文" }).click();
  await expect(header).toContainText("My assignments");
  await header.getByRole("button", { name: "Switch to Simplified Chinese" }).click();
  await header.getByRole("button", { name: "切换明暗主题" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await header.getByRole("button", { name: "切换导航" }).click();
  await page.getByRole("link", { name: "主对话", exact: true }).click();
  await expect(page).toHaveURL(/#chat$/);
  await expect(header.getByRole("heading", { name: "主对话" })).toBeInViewport();
});

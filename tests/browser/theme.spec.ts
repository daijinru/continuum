import { expect, test } from "@playwright/test";

test("设置可以恢复跟随系统，手动外观会保留到下次打开", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("link", { name: "设置", exact: true }).click();
  const appearance = page.getByRole("combobox", { name: "外观" });
  const root = page.locator("html");
  await expect(appearance).toHaveValue("system");
  await expect(root).toHaveAttribute("data-theme", "dark");

  await appearance.selectOption({ label: "浅色" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(appearance).toHaveValue("light");
  await expect(root).toHaveAttribute("data-theme", "light");

  await appearance.selectOption({ label: "跟随系统" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(appearance).toHaveValue("system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "切换明暗主题" }).click();
  await expect(appearance).toHaveValue("light");
  await appearance.selectOption({ label: "深色" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(appearance).toHaveValue("dark");
  await expect(root).toHaveAttribute("data-theme", "dark");
});

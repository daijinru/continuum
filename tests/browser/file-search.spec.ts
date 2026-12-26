import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../apps/api/src/server.ts";

test("find in a delivery opens only on demand and stays in the selected file", async ({
  page,
}, info) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-file-text-"));
  const { app, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
  });
  const name = "交付检查.md";
  let path = "";
  const reads: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/conversation/file-text")) reads.push(r.postData()!);
  });
  s.adapters.codex.start = async (ctx) => {
    path = join(ctx.workspace, name);
    writeFileSync(
      path,
      [
        "# 本周交付检查",
        "",
        "周一 · 确认周报的范围",
        "Cedar[1] 已由编辑初审。",
        "",
        "## 交付清单",
        ...Array.from(
          { length: 60 },
          (_, i) => "第 " + (i + 1) + " 项已核对。",
        ),
        "",
        "周五 · 核准终稿",
        "复核 cedar[1] 的图表与结论。",
        "<button>示例</button>",
      ].join("\n"),
    );
    ctx.emit({ type: "run.started", key: "start", title: "开始" });
    ctx.emit({ type: "file.changed", key: "file", title: "汇总", path });
    ctx.emit({
      type: "agent.message",
      key: "reply",
      title: "请核对 [周报](" + name + ")",
    });
    ctx.emit({ type: "run.completed", key: "done", title: "结束" });
  };
  try {
    s.commission("核对交付", crypto.randomUUID());
    await worker.tick();
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const open = page.getByRole("button", {
      name: "在 " + name + " 中查找",
      exact: true,
    });
    await expect(open).toBeVisible();
    expect(reads).toEqual([]);
    const draft = page.getByRole("textbox", { name: "发到主对话" });
    await draft.fill("还有两点要确认");
    await open.click();
    const dialog = page.getByRole("dialog", { name });
    const field = dialog.getByRole("searchbox");
    const mark = dialog.locator("mark");
    await expect(field).toBeFocused();
    await field.fill("cedar[1]");
    await expect(dialog.getByRole("status")).toHaveText("1 / 2");
    await expect(mark).toHaveText("Cedar[1]");
    await dialog.screenshot({ path: info.outputPath("file-search.png") });
    await field.press("Enter");
    await expect(mark).toHaveText("cedar[1]");
    await expect(mark).toBeInViewport();
    await expect(dialog.locator("pre")).toContainText("<button>示例</button>");
    await expect(dialog.locator("pre button")).toHaveCount(0);
    await field.press("Shift+Enter");
    await expect(mark).toHaveText("Cedar[1]");
    await dialog.getByRole("button", { name: "上一个匹配项" }).click();
    await expect(mark).toHaveText("cedar[1]");
    await page.keyboard.press("Meta+f");
    await expect(field).toBeFocused();
    await field.fill("没有这条");
    await expect(dialog.getByRole("status")).toHaveText("无匹配");
    await expect(
      dialog.getByRole("button", { name: "下一个匹配项" }),
    ).toBeDisabled();
    expect(reads).toHaveLength(1);
    expect(JSON.parse(reads[0]).path).toBe(name);
    await field.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(draft).toHaveValue("还有两点要确认");
    await expect(open).toBeFocused();
    await page.setViewportSize({ width: 375, height: 730 });
    await page.getByRole("button", { name: "切换到英文" }).click();
    await page.getByRole("button", { name: "Conversation details" }).click();
    const panel = page.locator(".details-body");
    await panel.getByRole("button", { name: "Library" }).click();
    await panel.getByRole("searchbox").fill("交付检查");
    const button = panel.getByRole("button", { name: /Find in .*交付检查/ });
    await expect(button).toBeVisible();
    expect(reads).toHaveLength(1);
    await button.click();
    await field.fill("周五");
    await expect(mark).toBeInViewport();
    expect(Object.keys(JSON.parse(reads[1]))).toEqual(["artifact"]);
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath("file-search-mobile.png") });
    await field.press("Escape");
    await expect(panel.getByRole("searchbox")).toHaveValue("交付检查");
    writeFileSync(path, "a".repeat(512 * 1024 + 1));
    await button.click();
    await expect(dialog.getByRole("alert")).toContainText("512 KiB");
    await expect(dialog.locator("pre")).toHaveCount(0);
  } finally {
    await page.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

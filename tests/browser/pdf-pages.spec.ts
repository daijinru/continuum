import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

// Print a real, multi-page PDF with independent text layers and one image-only page.
async function packet(page: Page) {
  const source = await page.context().newPage();
  try {
    await source.setContent(`<meta charset="utf-8"><style>article{break-after:page}</style>
 <article>PRIVATE COVER 9021</article><article>Zürich quarterly report<br>Orders 42</article>
 <article>订单 31</article><article><svg width="60" height="60"><rect width="60" height="60"/></svg></article><div>PRIVATE FOOTER 7812</div>`);
    return {
      name: "销售报告.pdf",
      mimeType: "application/pdf",
      buffer: await source.pdf({ format: "A4" }),
    };
  } finally {
    await source.close();
  }
}
for (const width of [1280, 375])
  test(
    "preview and share only a local PDF page range at " + width + "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-pdf-"));
      const { app, db, s, worker } = await createServer({
        home,
        worker: false,
        seed: false,
        webDist: fileURLToPath(
          new URL("../../apps/web/dist/", import.meta.url),
        ),
      });
      let input = "";
      s.adapters.codex.start = async (c) => {
        input = c.instruction;
        c.emit({ type: "run.started", key: "start", title: "开始" });
        c.emit({ type: "agent.message", key: "reply", title: "合计 73" });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        const file = await packet(page);
        await page.setViewportSize({ width, height: 810 });
        await page.goto(url + "/#chat");
        const picker = page.getByLabel("选择任务文件");
        const draft = page.getByRole("textbox", { name: "发到主对话" });
        await draft.fill("按页列出订单数，求合计");
        const dialog = page.getByRole("dialog", { name: "预览任务资料" });
        const attach = dialog.getByRole("button", { name: "添加所选内容" });
        const sent: string[] = [];
        page.on("request", (r) => {
          if (r.method() === "POST") sent.push(r.postData() ?? "");
        });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await picker.setInputFiles(file);
        await expect(dialog).toContainText("PRIVATE COVER");
        await expect(dialog).toContainText("共 5 页");
        const start = dialog.getByLabel("起始页", { exact: true }),
          end = dialog.getByLabel("结束页", { exact: true });
        await start.fill("4");
        await end.fill("4");
        await expect(attach).toBeDisabled();
        await expect(dialog).toContainText("没有可提取的文字");
        await end.fill("8");
        await expect(attach).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("button", { name: "添加文件", exact: true }),
        ).toBeEnabled();
        await expect(page.getByText(file.name, { exact: true })).toHaveCount(0);
        await expect(draft).toHaveValue("按页列出订单数，求合计");
        await picker.setInputFiles(file);
        await expect(dialog).toContainText("PRIVATE COVER");
        await start.fill("2");
        await expect(attach).toBeDisabled();
        await end.fill("3");
        await expect(dialog.locator("pre")).toContainText("Zürich");
        await expect(dialog.locator("pre")).toContainText("31");
        await expect(dialog).not.toContainText("PRIVATE");
        const text = await dialog.locator("pre").innerText();
        expect(text).toMatch(/42.*31/s);
        expect(
          await dialog.evaluate((el) => el.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: info.outputPath("pdf-pages-" + width + ".png"),
        });
        await attach.click();
        await expect(page.getByText(file.name, { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByText(file.name, { exact: true })).toBeVisible();
        expect(sent.join("")).not.toMatch(/PRIVATE|%PDF-|Zürich/);
        const pending = page.waitForRequest(
          (r) =>
            r.url().endsWith("/conversation/messages") && r.method() === "POST",
        );
        await page.getByRole("button", { name: "发送", exact: true }).click();
        const payload = (await pending).postDataJSON();
        expect(payload.documents).toEqual([{ name: file.name, text }]);
        await expect
          .poll(() => db.all("SELECT * FROM assignment_documents").length)
          .toBe(1);
        await worker.tick();
        expect(input).toContain(JSON.stringify({ name: file.name, text }));
        expect(input).not.toMatch(/PRIVATE|%PDF-/);
        for (const bad of [
          { ...file, buffer: Buffer.from("%PDF-1.7\nbad") },
          { ...file, buffer: Buffer.alloc(10 * 1024 * 1024 + 1) },
        ]) {
          await picker.setInputFiles(bad);
          await expect(page.getByRole("alert")).toContainText("PDF");
          await expect(dialog).toHaveCount(0);
        }
        expect(errors).toEqual([]);
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";

for (const width of [1280, 375])
  test(
    "send data files with a task at " + width + "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-docs-"));
      const { app, db, s, worker } = await createServer({
        home,
        worker: false,
        seed: false,
        webDist: fileURLToPath(
          new URL("../../apps/web/dist/", import.meta.url),
        ),
      });
      const inputs: string[] = [];
      s.adapters.codex.start = async (c) => {
        inputs.push(c.instruction);
        c.emit({ type: "run.started", key: "start", title: "开始" });
        c.emit({
          type: "agent.message",
          key: "reply",
          title: "华东 42，华北 31，合计 73。",
        });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        await page.setViewportSize({ width, height: 840 });
        await page.goto(url + "/#chat");
        const picker = page.getByLabel("选择任务文件");
        const input = page.getByRole("textbox", { name: "发到主对话" });
        const send = page.getByRole("button", { name: "发送", exact: true });
        const csv = {
          name: "区域销售.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("地区,数量\n华东,42\n华北,31"),
        };
        const note = {
          name: "报表要求.md",
          mimeType: "text/markdown",
          buffer: Buffer.from("最后一行写合计"),
        };
        await picker.setInputFiles({ ...note, buffer: Buffer.from([255]) });
        await expect(page.getByRole("alert")).toContainText("UTF-8");
        await picker.setInputFiles([csv, note]);
        await page.getByRole("button", { name: /移除.*报表要求/ }).click();
        await expect(send).toBeDisabled();
        await picker.setInputFiles(note);
        await expect(page.getByText(note.name, { exact: true })).toBeVisible();
        await input.fill("按要求汇总两个区域的销售数量");
        await page.reload();
        await expect(input).toHaveValue("按要求汇总两个区域的销售数量");
        await expect(page.getByText(csv.name, { exact: true })).toBeVisible();
        await page.screenshot({
          path: info.outputPath("task-documents-" + width + ".png"),
        });
        await send.click();
        await expect
          .poll(() => db.all("SELECT * FROM assignment_documents").length)
          .toBe(1);
        await worker.tick();
        expect(inputs[0]).toMatch(/华东,42.*最后一行写合计/s);
        await page.reload();
        await expect(page.getByText(csv.name, { exact: true })).toBeVisible();
        await expect(page.getByText(note.name, { exact: true })).toBeVisible();
        await expect(page.getByText(/华东,42/)).toHaveCount(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

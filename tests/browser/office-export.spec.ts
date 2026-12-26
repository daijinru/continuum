import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/api/src/server.ts";
const { ZipReader, Uint8ArrayReader, TextWriter } = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
)("@zip.js/zip.js");

async function exportedXml(path: string, part: string) {
  const zip = new ZipReader(new Uint8ArrayReader(readFileSync(path)), {
    useWebWorkers: false,
  });
  try {
    const entries = await zip.getEntries();
    const file = entries.find((e: { filename: string }) => e.filename === part);
    return (await file.getData(new TextWriter())) as string;
  } finally {
    await zip.close();
  }
}

async function deliver(
  page: Page,
  filename: string,
  text: string,
  run: (file: string) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "ct-export-"));
  const { app, db, s, worker } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  let file = "";
  s.adapters.codex.start = async (c) => {
    file = join(c.workspace, filename);
    writeFileSync(file, text);
    c.emit({ type: "run.started", key: "start", title: "开始" });
    c.emit({ type: "agent.message", key: "reply", title: "已整理" });
    c.emit({ type: "run.completed", key: "done", title: "完成" });
  };
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    await page
      .getByRole("textbox", { name: "发到主对话" })
      .fill("根据资料汇总\n交付文件：" + filename);
    await page
      .getByLabel("选择任务文件")
      .setInputFiles({
        name: "资料.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("区域工作记录"),
      });
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect
      .poll(() => db.all("SELECT * FROM assignment_documents").length)
      .toBe(1);
    await worker.tick();
    await page.reload();
    await run(file);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}

for (const width of [1280, 375])
  test(
    "save and reopen checked Excel data at " + width + "px",
    async ({ page }, info) => {
      const sep = width > 400 ? "," : "\t";
      const name = width > 400 ? "区域订单.csv" : "区域订单.tsv";
      const input = [
        ["订单编号", "地区", "数量", "备注", "原始编号"],
        ["007", "华东", "42", '"客户 A, B\n请复核"', "12345678901234567"],
        ["008", "华北", "31", "=1+1", "@abc"],
        ["009", "西南", "-2.5", "<待核>&", "001"],
      ]
        .map((row) => row.join(sep))
        .join("\r\n");
      await page.setViewportSize({ width, height: 875 });
      await deliver(page, name, input, async (file) => {
        const convert = page.getByRole("button", {
          name: "将 " + name + " 另存为 Excel",
        });
        await convert.click();
        const dialog = page.getByRole("dialog", { name: "另存为 Excel" });
        await expect(dialog).toContainText("华东");
        await expect(dialog.getByRole("checkbox")).toHaveCount(1);
        const choice = dialog.getByLabel(/数量/);
        await expect(choice).not.toBeChecked();
        await choice.check();
        expect(
          await dialog.evaluate((el) => el.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: info.outputPath("excel-" + width + ".png"),
        });
        const save = dialog.getByRole("button", { name: "下载 Excel" });
        const pending = page.waitForEvent("download");
        await save.click();
        const download = await pending;
        expect(download.suggestedFilename()).toBe("区域订单.xlsx");
        const path = info.outputPath("orders-" + width + ".xlsx");
        await download.saveAs(path);
        const sheet = await exportedXml(path, "xl/worksheets/sheet1.xml");
        expect(sheet).toContain('t="n"><v>42</v>');
        expect(sheet).toContain('t="n"><v>-2.5</v>');
        expect(sheet).not.toContain("<f>");
        expect(sheet).toContain("=1+1");
        expect(sheet).toContain("12345678901234567");
        expect(sheet).toContain("&lt;待核&gt;&amp;");
        expect(readFileSync(file, "utf8")).toBe(input);
        await page.getByLabel("选择任务文件").setInputFiles(path);
        const preview = page.getByRole("dialog", { name: "预览任务资料" });
        await expect(preview).toContainText('A2="007"');
        await expect(preview).toContainText('D3="=1+1"');
        await expect(preview).toContainText('C3="31"');
        await page.keyboard.press("Escape");
        await convert.click();
        await expect(dialog).toBeVisible();
        writeFileSync(file, "late change");
        await save.click();
        await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      });
    },
  );

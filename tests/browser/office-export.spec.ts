import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTable } from "../../packages/contracts/src/table-data.ts";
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
    await page.getByLabel("选择任务文件").setInputFiles({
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
    "inspect and reattach only matching rows at " + width + "px",
    async ({ page }) => {
      const sep = width === 375 ? "\t" : ",";
      const ext = width === 375 ? "tsv" : "csv";
      const name = "receipts." + ext;
      const rows = [
        ["ref", "currency", "note"],
        ["011", "EUR", 'A,\t"B"\nline 2'],
        ...Array.from({ length: 13 }, (_, i) => ["US-" + i, "USD", "EUR"]),
        ["015", "eUr", ""],
        ["016", "EURX", "exclude"],
      ];
      const source = writeTable(rows, sep);
      await page.setViewportSize({ width, height: 763 });
      await deliver(page, name, source, async (file) => {
        const open = page.getByRole("button", { name: "查看并筛选 " + name });
        const dialog = page.getByRole("dialog", { name: "查看表格" });
        await open.click();
        await expect(dialog.getByRole("row")).toHaveCount(13);
        await dialog.getByRole("button", { name: "下一页" }).click();
        await expect(dialog).toContainText("US-12");
        await dialog.getByLabel("查找表格内容").fill("eur");
        await expect(dialog.getByRole("status")).toContainText("匹配 16 行");
        await dialog.getByLabel("筛选列").selectOption("1");
        await expect(dialog.getByRole("status")).toContainText("匹配 3 行");
        await dialog.getByLabel("匹配整个单元格").check();
        await expect(dialog.getByRole("row")).toHaveCount(3);
        await expect(dialog).not.toContainText("US-");
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await dialog.getByLabel("查找表格内容").fill("absent");
        await expect(
          dialog.getByRole("button", { name: "将这 0 行加入草稿" }),
        ).toBeDisabled();
        await dialog.getByLabel("查找表格内容").fill("EUR");
        const add = dialog.getByRole("button", { name: "将这 2 行加入草稿" });
        await add.click();
        await expect(dialog).toHaveCount(0);
        const draft = "receipts-filtered." + ext;
        await expect(page.getByText(draft, { exact: true })).toBeVisible();
        expect(
          await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem("main-draft-documents") || "[]"),
          ),
        ).toEqual([
          {
            name: draft,
            text: writeTable([rows[0], rows[1], rows.at(-2)!], sep),
          },
        ]);
        expect(readFileSync(file, "utf8")).toBe(source);
        await open.click();
        writeFileSync(file, source + "changed");
        await dialog.getByRole("button", { name: /加入草稿/ }).click();
        await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      });
    },
  );

for (const width of [375, 1280])
  test(
    "share matching rows with only the chosen columns at " + width + "px",
    async ({ page }) => {
      const separator = width === 375 ? "\t" : ",";
      const ext = separator === "," ? "csv" : "tsv";
      const file = "ledger." + ext;
      const rows = [
        ["ref", "team", "note", "note"],
        ["001", "B", "OMIT", "wrong team"],
        ...Array.from({ length: 14 }, (_, i) => [
          String(i).padStart(3, "0"),
          "A",
          "PRIVATE",
          i ? "ok" : 'A,\t"B"\nnext',
        ]),
      ];
      const source = writeTable(rows, separator);
      await page.setViewportSize({ width, height: 750 });
      await deliver(page, file, source, async (path) => {
        const open = page.getByRole("button", { name: "查看并筛选 " + file });
        await open.click();
        const dialog = page.getByRole("dialog", { name: "查看表格" });
        await dialog.getByLabel("筛选列").selectOption("1");
        await dialog.getByLabel("查找表格内容").fill("A");
        await dialog.getByLabel("匹配整个单元格").check();
        await dialog.getByText("选择交接列 · 已选 4 / 4 列").click();
        const add = dialog.getByRole("button", { name: "将这 14 行加入草稿" });
        await dialog.getByRole("button", { name: "清空选择" }).click();
        await expect(add).toBeDisabled();
        await expect(dialog.getByRole("table")).toHaveCount(0);
        await dialog.getByRole("button", { name: "全选", exact: true }).click();
        await expect(dialog.getByRole("columnheader")).toHaveCount(4);
        await dialog.getByRole("button", { name: "清空选择" }).click();
        await dialog.getByRole("checkbox", { name: "4 · note" }).check();
        await dialog.getByRole("checkbox", { name: "1 · ref" }).check();
        await expect(dialog.getByRole("columnheader")).toHaveText([
          "ref",
          "note",
        ]);
        await expect(dialog.getByRole("table")).not.toContainText("PRIVATE");
        await expect(dialog.getByRole("table")).not.toContainText("wrong team");
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await dialog.getByRole("button", { name: "下一页" }).click();
        await expect(dialog.getByRole("cell", { name: "013" })).toBeVisible();
        await add.click();
        await expect(dialog).toHaveCount(0);
        expect(
          await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem("main-draft-documents") || "[]"),
          ),
        ).toEqual([
          {
            name: "ledger-filtered." + ext,
            text: writeTable(
              [rows[0], ...rows.slice(2)].map((r) => [r[0], r[3]]),
              separator,
            ),
          },
        ]);
        expect(readFileSync(path, "utf8")).toBe(source);
        await open.click();
        await dialog.getByText("选择交接列 · 已选 4 / 4 列").click();
        await dialog.getByRole("checkbox", { name: "3 · note" }).uncheck();
        writeFileSync(path, source + "changed");
        await dialog.getByRole("button", { name: /加入草稿/ }).click();
        await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      });
    },
  );

for (const width of [375, 1280])
  test(
    "chart every filtered row, including negative and zero values at " +
      width +
      "px",
    async ({ page }) => {
      const rows = [
        ["region", "delta", "code", "group"],
        ["East", "10.00", "001", "A"],
        ["West", "-10.00", "002", "A"],
        ["North", "0", "003", "A"],
        ...Array.from({ length: 12 }, (_, i) => [
          "omit " + i,
          "12",
          "004",
          "B",
        ]),
      ];
      await page.setViewportSize({ width, height: 812 });
      await deliver(page, "delta.tsv", writeTable(rows, "\t"), async (file) => {
        await page
          .getByRole("button", { name: "查看并筛选 delta.tsv" })
          .click();
        const dialog = page.getByRole("dialog", { name: "查看表格" });
        await dialog.getByRole("button", { name: "查看图表" }).click();
        const image = dialog.getByRole("img");
        expect(
          await image.evaluate(
            (el) => el.clientWidth <= el.parentElement!.clientWidth,
          ),
        ).toBe(true);
        await expect(image).toHaveAccessibleName(/omit 11/);
        await dialog.getByLabel("筛选列").selectOption("3");
        await dialog.getByLabel("查找表格内容").fill("A");
        await dialog.getByLabel("单位（选填）").fill("件");
        await expect(image).toHaveAccessibleName(
          /delta \(件\).*3 行.*East 10.00.*West -10.00.*North 0/,
        );
        await expect(image).not.toHaveAccessibleName(/omit/);
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        const save = dialog.getByRole("button", { name: "保存图表为 PNG" });
        await dialog.getByLabel("数值列").selectOption("2");
        await expect(save).toBeDisabled();
        await expect(dialog.getByRole("alert")).toContainText("十进制数");
        await dialog.getByLabel("数值列").selectOption("1");
        const [png] = await Promise.all([
          page.waitForEvent("download"),
          save.click(),
        ]);
        expect(png.suggestedFilename()).toEqual("delta-chart.png");
        const binary = readFileSync(await png.path());
        expect(binary.subarray(1, 4).toString()).toEqual("PNG");
        const pixels = await page.evaluate(async (data) => {
          const image = new Image();
          image.src = "data:image/png;base64," + data;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, 0, 0);
          return [128, 176, 224].map((y) =>
            [320, 620].map((x) =>
              [...ctx.getImageData(x * 2, y * 2, 1, 1).data].slice(0, 3),
            ),
          );
        }, binary.toString("base64"));
        expect(pixels[0][1]).toEqual([16, 123, 120]);
        expect(pixels[1][0]).toEqual([182, 71, 49]);
        expect(pixels[2][0]).toEqual(pixels[2][1]);
        await dialog.getByRole("button", { name: "返回表格" }).click();
        await expect(dialog.getByRole("row")).toHaveCount(4);
        await dialog.getByRole("button", { name: "查看图表" }).click();
        writeFileSync(file, "replaced");
        await save.click();
        await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      });
    },
  );

test("a chart must never omit extra rows or turn blanks or formulas into numbers", async ({
  page,
}) => {
  const rows = [
    ["label", "value"],
    ...Array.from({ length: 32 }, (_, i) => ["A" + i, "1"]),
    ["Empty", ""],
    ["Formula", "=2+2"],
  ];
  await deliver(page, "input.csv", writeTable(rows, ","), async () => {
    await page.getByRole("button", { name: "查看并筛选 input.csv" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "查看图表" }).click();
    await expect(dialog.getByRole("alert")).toContainText("32");
    await dialog.getByLabel("数值列").selectOption("1");
    for (const term of ["Empty", "Formula"]) {
      await dialog.getByLabel("查找表格内容").fill(term);
      await expect(dialog.getByRole("alert")).toContainText("十进制数");
      await expect(
        dialog.getByRole("button", { name: "保存图表为 PNG" }),
      ).toBeDisabled();
    }
  });
});

test("move a filtered chart into an unsent image draft and preserve existing text and images", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await deliver(
    page,
    "ledger.csv",
    "month,total\nJuly,123\nAugust,-88\n",
    async (file) => {
      const pending: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/conversation/messages"))
          pending.push(r.url());
      });
      const draft = page.getByRole("textbox", { name: "发到主对话" });
      const dialog = page.getByRole("dialog", { name: "查看表格" });
      async function chart() {
        await page
          .getByRole("button", { name: "查看并筛选 ledger.csv" })
          .click();
        await dialog.getByLabel("查找表格内容").fill("July");
        await dialog.getByRole("button", { name: "查看图表" }).click();
      }
      const attach = dialog.getByRole("button", { name: "把图表加入草稿" });
      for (let i = 1; i <= 2; i++) {
        if (i === 2) await draft.fill("请根据这两张图写一段说明");
        await chart();
        const png = page.waitForRequest(
          (r) =>
            r.url().endsWith("/conversation/images") && r.method() === "POST",
        );
        await attach.click();
        const image = await png;
        expect(image.headers()["content-type"]).toBe("image/png");
        await expect
          .poll(() =>
            page
              .locator(".draft-image img")
              .last()
              .evaluate((el: HTMLImageElement) => el.naturalHeight),
          )
          .toBe((142 + 48) * 2);
        await expect(dialog).toHaveCount(0);
        await expect(page.locator(".draft-image")).toHaveCount(i);
        await expect(draft).toHaveValue(
          i === 1 ? "" : "请根据这两张图写一段说明",
        );
      }
      await page.reload();
      await expect(page.locator(".draft-image")).toHaveCount(2);
      await chart();
      writeFileSync(file, "changed");
      await attach.click();
      await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      await dialog.getByRole("button", { name: "关闭" }).click();
      await expect(page.locator(".draft-image")).toHaveCount(2);
      await expect(draft).toHaveValue("请根据这两张图写一段说明");
      expect(pending).toEqual([]);
    },
  );
});

test("calendar preview and local import file keep the submitted offsets", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const source =
    'title,start,end,location,description\n会前准备,2027-01-01T23:40+08:00,2027-01-02T00:15+08:00,"房间, B",仅供测试';
  await deliver(page, "meet.csv", source, async (file) => {
    const open = page.getByRole("button", { name: "将 meet.csv 另存为日历" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "预览日程" });
    await expect(dialog).toContainText("2027-01-02 00:15 UTC+08:00");
    await expect(dialog).toContainText("房间, B");
    await expect(dialog).toContainText("仅供测试");
    expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    );
    const save = dialog.getByRole("button", { name: "下载 .ics" });
    await dialog.getByRole("button", { name: "取消" }).click();
    await open.click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      save.click(),
    ]);
    expect(download.suggestedFilename()).toBe("meet.ics");
    const text = readFileSync(await download.path(), "utf8");
    expect(text).toContain(
      "DTSTART:20270101T154000Z\r\nDTEND:20270101T161500Z",
    );
    expect(text).toContain("LOCATION:房间\\, B");
    expect(readFileSync(file, "utf8")).toBe(source);
    await open.click();
    writeFileSync(file, source + "changed");
    await save.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
  });
});
test("calendar highlights overlapping events without filtering the saved file", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const source = [
    "title,start,end",
    "主会场,2027-03-17T08:00-07:00,2027-03-17T08:55-07:00",
    "交接,2027-03-18T00:05+08:00,2027-03-18T00:45+08:00",
    "短会,2027-03-17T23:10+08:00,2027-03-17T23:20+08:00",
    "问答,2027-03-17T15:40Z,2027-03-17T16:05Z",
  ].join("\n");
  await deliver(page, "expo.csv", source, async () => {
    await page.getByRole("button", { name: "将 expo.csv 另存为日历" }).click();
    const preview = page.getByRole("dialog", { name: "预览日程" });
    const items = preview.getByRole("listitem");
    await expect(items).toHaveCount(4);
    await expect(items.first()).toContainText("与 #3, #4 时间重叠");
    await expect(items.nth(1)).not.toContainText("时间重叠");
    await preview
      .getByRole("checkbox", { name: "只看时间重叠的 3 项" })
      .check();
    await expect(items).toHaveCount(3);
    await expect(items.nth(1)).toHaveAttribute("value", "3");
    await expect(items.nth(2)).toContainText("与 #1 时间重叠");
    expect(await preview.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
      true,
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      preview.getByRole("button", { name: "下载 .ics" }).click(),
    ]);
    const file = readFileSync(await download.path(), "utf8");
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    expect(file).toContain("SUMMARY:交接");
  });
});

test("calendar preview points to the first row without an offset", async ({
  page,
}) => {
  await deliver(
    page,
    "dates.tsv",
    "标题\t开始\t结束\n例会\t2027-02-12T10:00\t2027-02-12T11:00Z",
    async () => {
      await page
        .getByRole("button", { name: "将 dates.tsv 另存为日历" })
        .click();
      const dialog = page.getByRole("dialog", { name: "预览日程" });
      await expect(dialog.getByRole("alert")).toContainText("第 2 行");
      await expect(
        dialog.getByRole("button", { name: "下载 .ics" }),
      ).toBeDisabled();
    },
  );
});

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

for (const width of [1280, 375])
  test(
    "download and reopen a Word report at " + width + "px",
    async ({ page }, info) => {
      const markdown = width === 1280;
      const name = markdown ? "区域周报.markdown" : "会议记录.txt";
      const input = markdown
        ? [
            "# 区域订单周报",
            "",
            "本周 **净数量 70.5**，已计入西南退货。运营 &amp; 财务请在周五前复核。",
            "",
            "## 各地明细",
            "",
            "| 地区 | 数量 | 处理意见 |",
            "| --- | ---: | --- |",
            "| 华东 | 42 | 核对订单 007 |",
            "| 华北 | 31 | 客户已确认 |",
            "| 西南 | -2.5 | 核对退货凭证 |",
            "",
            "## 下周安排",
            "",
            "1. 核对 [订单清单](https://example.invalid/orders)。",
            "2. 联系 Zürich 团队。",
            "   - 周三回收意见。",
            "   - 周五更新 ![区域汇总图](https://example.invalid/chart.png)。",
          ].join("\n")
        : "# 会议记录\r\n\r\n*按原文保留*\t<本周> & 下一步\n时间 09:00";
      let fetched = false;
      await page.route("https://example.invalid/**", (route) => {
        fetched = true;
        return route.abort();
      });
      await page.setViewportSize({ width, height: 875 });
      await deliver(page, name, input, async (file) => {
        const button = page.getByRole("button", {
          name: "将 " + name + " 另存为 Word",
        });
        await expect(button).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        const pending = page.waitForEvent("download", { timeout: 8000 });
        await button.click();
        const download = await pending;
        expect(download.suggestedFilename()).toBe(
          markdown ? "区域周报.docx" : "会议记录.docx",
        );
        const path = info.outputPath("report-" + width + ".docx");
        await download.saveAs(path);
        const body = await exportedXml(path, "word/document.xml");
        expect(body).toContain("&amp;");
        expect(body).not.toContain("example.invalid");
        expect(
          await exportedXml(path, "word/_rels/document.xml.rels"),
        ).not.toContain("External");
        if (markdown) {
          expect(body).toContain('w:val="Heading1"');
          expect(body).toContain("<w:tbl>");
          expect(body).toContain("区域汇总图");
          expect(body).toContain("运营 &amp; 财务");
          expect(body).toContain("2. ");
          expect(body).toContain("• ");
          expect(body).toContain("Zürich");
        } else {
          expect(body).toContain("# 会议记录");
          expect(body).toContain("*按原文保留*");
          expect(body).toContain("<w:tab/>");
          expect(body).toContain("&lt;本周&gt;");
          expect(body).not.toContain("Heading1");
        }
        expect(fetched).toBe(false);
        expect(readFileSync(file, "utf8")).toBe(input);
        await page.getByLabel("选择任务文件").setInputFiles(path);
        const preview = page.getByRole("dialog", { name: "预览任务资料" });
        await expect(preview).toContainText(
          markdown ? "区域订单周报" : "# 会议记录",
        );
        await expect(preview).toContainText(markdown ? "-2.5" : "时间 09:00");
        await page.screenshot({
          path: info.outputPath("word-" + width + ".png"),
        });
        await page.keyboard.press("Escape");
        writeFileSync(file, "changed after delivery");
        await button.click();
        await expect(page.getByText(/文件已变更/)).toBeVisible();
      });
    },
  );
for (const width of [1280, 375])
  test(
    "export checked briefing slides and reopen the saved PowerPoint at " +
      width +
      "px",
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 800 });
      const filename = width === 375 ? "月度简报.markdown" : "月度简报.md";
      const contents = [
        "# 运营 &amp; 交付",
        "三月报告",
        "",
        "## 本期成果",
        "- 按时 **97** 单",
        "- [状态清单](https://example.invalid/private)",
        "- 已复核 `<A>`",
        "- 剩余 3 单",
        "- 周三跟进",
        "",
        "## 下月计划",
        "2. Zürich 办公室复核",
        "3. 拆分任务",
      ].join("\n");
      let remote = 0;
      await page.route("https://example.invalid/**", (r) => {
        remote++;
        return r.abort();
      });
      await deliver(page, filename, contents, async (original) => {
        const open = page.getByRole("button", {
          name: "将 " + filename + " 另存为 PowerPoint",
        });
        await open.click();
        const dialog = page.getByRole("dialog", { name: "另存为 PowerPoint" });
        const next = dialog.getByRole("button", { name: "下一页" });
        await expect(dialog).toContainText("第 1 页，共 4 页");
        await expect(dialog.getByRole("img")).toHaveAccessibleName(
          /运营 & 交付.*三月报告/,
        );
        await expect(
          dialog.getByRole("button", { name: "上一页" }),
        ).toBeDisabled();
        await next.click();
        await expect(dialog).toContainText("按时 97 单");
        await next.click();
        await expect(dialog).toContainText("周三跟进");
        await next.click();
        await expect(next).toBeDisabled();
        expect(
          await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBe(0);
        const save = dialog.getByRole("button", { name: "下载 PowerPoint" });
        const pending = page.waitForEvent("download", { timeout: 10000 });
        await save.click();
        const file = await pending;
        expect(file.suggestedFilename()).toBe("月度简报.pptx");
        const path = info.outputPath("report-" + width + ".pptx");
        await file.saveAs(path);
        const slide = await exportedXml(path, "ppt/slides/slide2.xml");
        expect(slide).toContain("<a:t>状态清单</a:t>");
        expect(slide).toContain("&lt;A&gt;");
        expect(slide).not.toMatch(/<p:pic|example\.invalid|hlinkClick/);
        expect(
          await exportedXml(path, "ppt/slides/_rels/slide2.xml.rels"),
        ).not.toContain("External");
        expect(remote).toBe(0);
        expect(readFileSync(original, "utf8")).toBe(contents);
        await page.getByLabel("选择任务文件").setInputFiles(path);
        const check = page.getByRole("dialog", { name: "预览任务资料" });
        await check.getByLabel("结束页").fill("4");
        await check.getByLabel("起始页").fill("3");
        await expect(check.locator("pre")).toContainText(
          "2. Zürich 办公室复核",
        );
        await expect(check.locator("pre")).toContainText("周三跟进");
        await expect(check.locator("pre")).not.toContainText("状态清单");
        await page.keyboard.press("Escape");
        await open.click();
        await expect(dialog).toBeVisible();
        writeFileSync(original, "replacement");
        await save.click();
        await expect(dialog.getByRole("alert")).toContainText("文件已变更");
      });
    },
  );
test("PowerPoint keeps unsupported material out of partial exports", async ({
  page,
}) => {
  await deliver(
    page,
    "报告.md",
    "# Report\n## Details\n- ok\n- ![chart](https://example.invalid/plot)",
    async () => {
      await page
        .getByRole("button", { name: "将 报告.md 另存为 PowerPoint" })
        .click();
      await expect(page.getByText(/请用精简的 Markdown 提纲/)).toBeVisible();
      await expect(
        page.getByRole("dialog", { name: "另存为 PowerPoint" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "下载 报告.md 的副本" }),
      ).toBeEnabled();
    },
  );
});

test("limits wide Markdown tables without taking away the original", async ({
  page,
}) => {
  const row = (cell: string) => Array(64).fill(cell).join("|");
  await deliver(page, "多列.md", row("内容") + "\n" + row("---"), async () => {
    await page.getByRole("button", { name: "将 多列.md 另存为 Word" }).click();
    await expect(page.getByText(/无法生成 Word 文档/)).toBeVisible();
    const pending = page.waitForEvent("download");
    await page
      .locator(".delivery-download")
      .filter({ hasText: "下载" })
      .click();
    expect((await pending).suggestedFilename()).toBe("多列.md");
  });
});

import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createServer } from "../../apps/api/src/server.ts";
const { ZipWriter, Uint8ArrayWriter, TextReader } = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
)("@zip.js/zip.js");
async function office(name: string, entries: Record<string, string>) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [key, text] of Object.entries(entries))
    await zip.add(key, new TextReader(text));
  return {
    name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(await zip.close()),
  };
}
const book = () =>
  office("月报.xlsx", {
    "xl/workbook.xml":
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="说明" r:id="r1"/><sheet name="工资" state="veryHidden" r:id="r2"/><sheet name="华东" r:id="r3"/><sheet name="空白" r:id="r4"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="r1" Target="worksheets/sheet2.xml"/><Relationship Id="r2" Target="worksheets/sheet3.xml"/><Relationship Id="r3" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="r4" Target="worksheets/sheet4.xml"/></Relationships>',
    "xl/sharedStrings.xml":
      "<sst><si><t>不要分享</t></si><si><r><t>销</t></r><r><t>量</t></r></si></sst>",
    "xl/worksheets/sheet1.xml":
      '<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>未选中的行</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>0</v></c><c r="D2"><v>42</v></c></row><row r="3" hidden="1"><c r="A3" t="s"><v>0</v></c></row><row r="4"><c r="D4"><f>D2+31</f><v>73</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet2.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet3.xml": "<broken/>",
    "xl/worksheets/sheet4.xml": "<worksheet><sheetData/></worksheet>",
  });
const documentBody = (body: string) =>
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
  body +
  "</w:body></w:document>";
for (const width of [1280, 375])
  test(
    "select local Office material without sharing other content at " +
      width +
      "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-office-"));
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
        c.emit({ type: "agent.message", key: "reply", title: "已收到报表。" });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        await page.setViewportSize({ width, height: 815 });
        await page.goto(url + "/#chat");
        const picker = page.getByLabel("选择任务文件");
        const preview = page.getByRole("dialog", { name: "预览任务资料" });
        const attach = preview.getByRole("button", { name: "添加所选内容" });
        const bookFile = await book();
        await picker.setInputFiles(bookFile);
        await expect(preview).toContainText("不要分享");
        const sheet = preview.getByRole("combobox", { name: "工作表" });
        await expect(sheet.locator("option")).toHaveCount(3);
        await sheet.selectOption({ label: "空白" });
        await expect(preview).toContainText("请选择包含文字或数据");
        await expect(attach).toBeDisabled();
        await sheet.selectOption({ label: "华东" });
        await expect(preview).toContainText("未选中的行");
        await preview.getByLabel("起始行").fill("2");
        await expect(preview).toContainText('D4="73"');
        await expect(preview).not.toContainText(
          /工资|未选中的行|不要分享|D2\+31/,
        );
        expect(
          await preview.evaluate((el) => el.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: info.outputPath("office-preview-" + width + ".png"),
        });
        await attach.click();
        const doc = await office("说明.docx", {
          "word/document.xml": documentBody(
            "<w:p><w:r><w:t>不应发出</w:t></w:r></w:p><w:p><w:r><w:t>按区</w:t></w:r><w:r><w:t>域汇总</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>隐藏段落</w:t></w:r></w:p>",
          ),
          "word/header1.xml": "PRIVATE_HEADER",
        });
        await picker.setInputFiles(doc);
        await expect(preview).toContainText("按区域汇总");
        await preview.getByLabel("起始段落").fill("2");
        await attach.click();
        await page
          .getByRole("textbox", { name: "发到主对话" })
          .fill("核对合计");
        const pending = page.waitForRequest(
          (req) =>
            req.url().endsWith("/conversation/messages") &&
            req.method() === "POST",
        );
        await page.getByRole("button", { name: "发送", exact: true }).click();
        const sent = (await pending).postDataJSON();
        expect(sent.documents.map((d: { name: string }) => d.name)).toEqual([
          "月报.xlsx",
          "说明.docx",
        ]);
        expect(JSON.stringify(sent)).not.toMatch(
          /未选中的行|不要分享|不应发出|隐藏段落|PRIVATE_HEADER|sheet1.xml/,
        );
        await expect
          .poll(() => db.all("SELECT * FROM assignment_documents").length)
          .toBe(1);
        await worker.tick();
        expect(input).toMatch(/华东.*A2=.*销量.*D4=.*73.*按区域汇总/s);
        expect(input).not.toMatch(
          /未选中的行|不要分享|不应发出|隐藏段落|PRIVATE_HEADER|sheet1.xml/,
        );
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

test("cancelling and malformed Office archives leave the draft intact", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-office-bad-"));
  const { app } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const picker = page.getByLabel("选择任务文件");
    const input = page.getByRole("textbox", { name: "发到主对话" });
    await input.fill("继续核对");
    await picker.setInputFiles(await book());
    await expect(
      page.getByRole("dialog", { name: "预览任务资料" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("月报.xlsx")).toHaveCount(0);
    for (const file of [
      await office("big.docx", { "word/document.xml": "a".repeat(4194305) }),
      await office("bad.docx", { "word/document.xml": "<!DOCTYPE w><doc/>" }),
      {
        name: "broken.xlsx",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("not a workbook"),
      },
    ]) {
      await picker.setInputFiles(file);
      await expect(page.getByRole("alert")).toContainText(file.name);
    }
    await expect(input).toHaveValue("继续核对");
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

// The presentation order deliberately differs from the ZIP and file names.
const pns = "http://schemas.openxmlformats.org/presentationml/2006/main";
const dns = "http://schemas.openxmlformats.org/drawingml/2006/main";
const relns =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function slides(overrides: Record<string, string> = {}) {
  const run = (text: string) => "<a:r><a:t>" + text + "</a:t></a:r>";
  const box = (text: string, hidden = false) =>
    '<p:sp><p:nvSpPr><p:cNvPr hidden="' +
    Number(hidden) +
    '"/></p:nvSpPr><p:txBody><a:p>' +
    run(text) +
    "</a:p></p:txBody></p:sp>";
  const frame =
    "<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr>" +
    ["订单", "73"]
      .map(
        (cell) =>
          "<a:tc><a:txBody><a:p>" + run(cell) + "</a:p></a:txBody></a:tc>",
      )
      .join("") +
    "</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>";
  const page = (body: string, show = true) =>
    '<p:sld xmlns:p="' +
    pns +
    '" xmlns:a="' +
    dns +
    '" show="' +
    show +
    '"><p:cSld><p:spTree>' +
    body +
    "</p:spTree></p:cSld></p:sld>";
  return office("复盘.PPTX", {
    "ppt/presentation.xml":
      '<p:presentation xmlns:p="' +
      pns +
      '" xmlns:r="' +
      relns +
      '"><p:sldIdLst>' +
      [3, 4, 2, 1]
        .map((i) => '<p:sldId id="' + (256 + i) + '" r:id="r' + i + '"/>')
        .join("") +
      "</p:sldIdLst></p:presentation>",
    "ppt/_rels/presentation.xml.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      [1, 2, 3, 4]
        .map(
          (i) =>
            '<Relationship Id="r' +
            i +
            '" Type="' +
            relns +
            '/slide" Target="' +
            (i === 4 ? "/ppt/" : "") +
            "slides/slide" +
            i +
            '.xml"/>',
        )
        .join("") +
      "</Relationships>",
    "ppt/slides/slide1.xml": page(box("结论") + frame),
    "ppt/slides/slide2.xml": page(box("PRIVATE_SLIDE"), false),
    "ppt/slides/slide3.xml": page(box("NOT_SELECTED")),
    "ppt/slides/slide4.xml": page(
      "<p:grpSp>" +
        box("已确认") +
        box("PRIVATE_SHAPE", true) +
        "</p:grpSp>" +
        box("SECRET_TOKEN", true),
    ),
    "ppt/notesSlides/notesSlide1.xml": page(box("PRIVATE_NOTES")),
    ...overrides,
  });
}
for (const width of [1280, 375])
  test(
    "select slide ranges in presentation order at " + width + "px",
    async ({ page }, info) => {
      const home = mkdtempSync(join(tmpdir(), "ct-slides-"));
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
        c.emit({ type: "agent.message", key: "reply", title: "已收到" });
        c.emit({ type: "run.completed", key: "done", title: "完成" });
      };
      try {
        const url = await app.listen({ host: "127.0.0.1", port: 0 });
        await page.setViewportSize({ width, height: 800 });
        await page.goto(url + "/#chat");
        const file = await slides();
        const picker = page.getByLabel("选择任务文件");
        await expect(picker).toHaveAttribute("accept", /\.pptx/);
        await picker.setInputFiles(file);
        const dialog = page.getByRole("dialog", { name: "预览任务资料" });
        await expect(dialog).toContainText("NOT_SELECTED");
        await page.keyboard.press("Escape");
        await expect(page.getByText(file.name)).toHaveCount(0);
        await picker.setInputFiles(file);
        const start = dialog.getByLabel("起始页");
        const end = dialog.getByLabel("结束页");
        const attach = dialog.getByRole("button", { name: "添加所选内容" });
        await end.fill("3");
        await start.fill("3");
        await expect(dialog).toContainText("没有可提取的可见文字");
        await expect(attach).toBeDisabled();
        await end.fill("4");
        await start.fill("2");
        const preview = dialog.locator("pre");
        await expect(preview).toContainText(
          /第 2 页.*已确认.*第 3 页.*已跳过隐藏页.*第 4 页.*结论.*订单\s+73/s,
        );
        await expect(preview).not.toContainText(
          /PRIVATE|NOT_SELECTED|SECRET_TOKEN/,
        );
        const selected = await preview.textContent();
        expect(
          await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
        ).toBeTruthy();
        await page.screenshot({
          path: info.outputPath("slide-" + width + ".png"),
        });
        await attach.click();
        await page
          .getByRole("textbox", { name: "发到主对话" })
          .fill("核对第4页的订单");
        const pending = page.waitForRequest(
          (r) =>
            r.url().endsWith("/conversation/messages") && r.method() === "POST",
        );
        await page.getByRole("button", { name: "发送", exact: true }).click();
        const body = (await pending).postDataJSON();
        expect(body.documents).toEqual([{ name: file.name, text: selected }]);
        await expect
          .poll(() => db.all("SELECT * FROM assignment_documents").length)
          .toBe(1);
        await worker.tick();
        expect(input).toContain("订单");
        expect(input).not.toMatch(
          /PRIVATE|NOT_SELECTED|SECRET_TOKEN|slide4.xml/,
        );
      } finally {
        await app.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

test("invalid slide targets and oversized selections leave the draft intact", async ({
  page,
}) => {
  const home = mkdtempSync(join(tmpdir(), "ct-slides-bad-"));
  const { app } = await createServer({
    home,
    worker: false,
    seed: false,
    webDist: fileURLToPath(new URL("../../apps/web/dist/", import.meta.url)),
  });
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(url + "/#chat");
    const input = page.getByRole("textbox", { name: "发到主对话" });
    await input.fill("请核对");
    const picker = page.getByLabel("选择任务文件");
    const dialog = page.getByRole("dialog", { name: "预览任务资料" });
    const attach = dialog.getByRole("button", { name: "添加所选内容" });
    const external: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("external.invalid"))
        external.push(request.url());
    });
    const rels = (target: string) =>
      "<Relationships>" +
      [1, 2, 3, 4]
        .map(
          (i) =>
            '<Relationship Id="r' +
            i +
            '" Type="' +
            relns +
            '/slide" Target="' +
            (i === 3 ? target : "slides/slide" + i + ".xml") +
            '"/>',
        )
        .join("") +
      "</Relationships>";
    for (const target of [
      "https://external.invalid/slides.xml",
      "slides/../notesSlides/notesSlide1.xml",
      'slides/slide3.xml" TargetMode="External',
    ]) {
      await picker.setInputFiles(
        await slides({ "ppt/_rels/presentation.xml.rels": rels(target) }),
      );
      await expect(page.getByRole("alert")).toContainText(
        "请选择未加密的 PPTX",
      );
      await expect(dialog).toHaveCount(0);
    }
    for (const bad of ["<!DOCTYPE s><s/>", "a".repeat(4194305)]) {
      await picker.setInputFiles(
        await slides({ "ppt/slides/slide3.xml": bad }),
      );
      await expect(dialog).toContainText("所选幻灯片过大或无法读取");
      await expect(attach).toBeDisabled();
      // Unreadable slides outside a range must not prevent sharing a good one.
      await dialog.getByLabel("结束页").fill("2");
      await dialog.getByLabel("起始页").fill("2");
      await expect(dialog).toContainText("已确认");
      await expect(attach).toBeEnabled();
      await page.keyboard.press("Escape");
    }
    expect(external).toHaveLength(0);
    await expect(input).toHaveValue("请核对");
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});

import {
  officePackage,
  links,
  relations,
  escapeXml,
} from "./office-package.ts";
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const styles = `<styleSheet xmlns="${ns}">
 <fonts count="2"><font><sz val="11"/><color rgb="FF20344C"/><name val="Calibri"/></font>
 <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
 <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FF125764"/><bgColor indexed="64"/></patternFill></fill>
 <fill><patternFill patternType="solid"><fgColor rgb="FFF0F6F8"/><bgColor indexed="64"/></patternFill></fill></fills>
 <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
 <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
 <cellXfs count="3">${[0, 2, 3].map((fill, i) => '<xf numFmtId="0" fontId="' + (i === 1 ? 1 : 0) + '" fillId="' + fill + '" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>').join("")}</cellXfs>
 <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
function column(i: number) {
  let name = "";
  for (let n = i + 1; n; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
function width(text: string) {
  return Math.max(
    ...text
      .split(/\r\n?|\n/)
      .map((line) =>
        Array.from(line).reduce(
          (w, c) => w + (c.charCodeAt(0) > 255 ? 2 : 1),
          0,
        ),
      ),
  );
}
export function numericCell(value: string) {
  // Never convert a zero-padded identifier or a value Excel will round.
  return (
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) &&
    value.replace(/\D/g, "").length <= 15
  );
}
export async function workbook(rows: string[][], numbers: Set<number>) {
  const widths = rows[0].map(() => 12);
  const names = rows[0].map((_, i) => column(i));
  const data = rows.map((row, i) => {
    const cells = row.map((v, j) => {
      widths[j] = Math.min(56, Math.max(widths[j], width(v) + (i ? 3 : 6)));
      const start =
        '<c r="' +
        names[j] +
        (i + 1) +
        '" s="' +
        (i === 0 ? 1 : i % 2 ? 0 : 2) +
        '"';
      if (i && numbers.has(j) && numericCell(v))
        return start + ' t="n"><v>' + v + "</v></c>";
      const text = escapeXml(v.replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_"));
      return (
        start +
        ' t="inlineStr"><is><t xml:space="preserve">' +
        text +
        "</t></is></c>"
      );
    });
    return (
      '<row r="' +
      (i + 1) +
      '"' +
      (i === 0 ? ' ht="26" customHeight="1"' : "") +
      ">" +
      cells.join("") +
      "</row>"
    );
  });
  const area = "A1:" + names.at(-1) + rows.length;
  const sheet =
    '<worksheet xmlns="' +
    ns +
    '"><dimension ref="' +
    area +
    '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="19"/><cols>' +
    widths
      .map(
        (w, i) =>
          '<col min="' +
          (i + 1) +
          '" max="' +
          (i + 1) +
          '" width="' +
          w +
          '" customWidth="1"/>',
      )
      .join("") +
    "</cols><sheetData>" +
    data.join("") +
    '</sheetData><autoFilter ref="' +
    area +
    '"/></worksheet>';
  return officePackage(
    "spreadsheetml.sheet",
    {
      "xl/workbook.xml": "spreadsheetml.sheet.main",
      "xl/worksheets/sheet1.xml": "spreadsheetml.worksheet",
      "xl/styles.xml": "spreadsheetml.styles",
    },
    {
      "xl/workbook.xml":
        '<workbook xmlns="' +
        ns +
        '" xmlns:r="' +
        relations +
        '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": links([
        ["worksheet", "worksheets/sheet1.xml"],
        ["styles", "styles.xml"],
      ]),
      "xl/worksheets/sheet1.xml": sheet,
      "xl/styles.xml": styles,
    },
  );
}

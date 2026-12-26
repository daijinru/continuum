import { ZipReader, Uint8ArrayReader, type FileEntry } from "@zip.js/zip.js";
import { openSlides } from "./slide-text.ts";
import { msg } from "./i18n.ts";
import { maskSecrets } from "../../../packages/agent-core/src/index.ts";

export type OfficeLines = {
  sheet?: string;
  lines: { index: number; text: string; hidden?: boolean }[];
};
const MiB = 1024 * 1024;
const officeSize = 5 * MiB;
const elements = (from: Element | Document, tag: string) =>
  Array.from(from.getElementsByTagNameNS("*", tag));
const flag = (value: string | null) => value === "true" || value === "1";

function paragraphs(xml: Document): OfficeLines {
  const body = elements(xml, "body")[0];
  if (!body) throw Error();
  const lines: OfficeLines["lines"] = [];
  for (const [i, p] of elements(body, "p").entries()) {
    let text = "";
    for (const run of elements(p, "r")) {
      if (elements(run, "vanish").length || elements(run, "webHidden").length)
        continue;
      for (const child of Array.from(run.children)) {
        if (child.localName === "t") text += child.textContent;
        if (child.localName === "tab") text += "\t";
        if (child.localName === "br") text += "\n";
      }
    }
    if (text.trim()) lines.push({ index: i + 1, text: maskSecrets(text) });
  }
  return { lines };
}

function indexOfColumn(letters: string) {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
}
function readSheet(
  xml: Document,
  sheet: string,
  shared: string[],
): OfficeLines {
  const data = elements(xml, "sheetData")[0];
  if (!data) throw Error();
  const hidden = new Uint8Array(16385);
  for (const col of elements(xml, "col")) {
    if (!flag(col.getAttribute("hidden"))) continue;
    const a = Number(col.getAttribute("min")),
      b = Number(col.getAttribute("max"));
    if (!(a > 0 && a <= b && b < hidden.length)) throw Error();
    hidden.fill(1, a, b + 1);
  }
  const lines: OfficeLines["lines"] = [];
  let length = 0;
  for (const row of elements(data, "row")) {
    if (flag(row.getAttribute("hidden"))) continue;
    const cells: string[] = [];
    const index = Number(row.getAttribute("r"));
    for (const cell of elements(row, "c")) {
      const ref = cell.getAttribute("r") ?? "";
      const parts = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
      if (!parts || Number(parts[2]) !== index || index > 1048576)
        throw Error();
      const col = indexOfColumn(parts[1]);
      if (col > 16384) throw Error();
      if (hidden[col]) continue;
      const kind = cell.getAttribute("t");
      let value = elements(cell, "v")[0]?.textContent ?? "";
      if (kind === "inlineStr")
        value = elements(cell, "t")
          .map((t) => t.textContent)
          .join("");
      else if (kind === "s" && value) {
        if (!/^\d+$/.test(value) || shared[Number(value)] === undefined)
          throw Error();
        value = shared[Number(value)];
      } else if (kind === "b" && value) value = flag(value) ? "TRUE" : "FALSE";
      if (!value && elements(cell, "f").length)
        value = msg("[formula result unavailable]");
      if (!value) continue;
      length += value.length + ref.length;
      if (length > 4 * MiB) throw Error();
      cells.push(ref + "=" + JSON.stringify(maskSecrets(value)));
    }
    if (cells.length) lines.push({ index, text: cells.join("\t") });
  }
  return { sheet: maskSecrets(sheet), lines };
}

// Read named XML members directly. No extraction to disk, external resources,
// embedded objects, macros, styles or formula evaluation.
export async function openOffice(file: File) {
  if (!file.size || file.size > officeSize) throw Error();
  const reader = new ZipReader(
    new Uint8ArrayReader(new Uint8Array(await file.arrayBuffer())),
    { useWebWorkers: false },
  );
  const close = () => reader.close();
  try {
    const entries = new Map<string, FileEntry>();
    let count = 0;
    for await (const e of reader.getEntriesGenerator()) {
      if (++count > 1024 || entries.has(e.filename) || e.encrypted)
        throw Error();
      if (!e.directory) entries.set(e.filename, e);
    }
    async function xml(path: string, signal?: AbortSignal) {
      const entry = entries.get(path);
      if (!entry || entry.uncompressedSize > 4 * MiB) throw Error();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let read = 0,
        source = "";
      await entry.getData(
        new WritableStream<Uint8Array>({
          write(chunk) {
            signal?.throwIfAborted();
            read += chunk.byteLength;
            if (read > entry.uncompressedSize || read > 4 * MiB) throw Error();
            source += decoder.decode(chunk, { stream: true });
          },
        }),
        { checkSignature: true, useWebWorkers: false },
      );
      source += decoder.decode();
      if (
        read !== entry.uncompressedSize ||
        /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)
      )
        throw Error();
      const doc = new DOMParser().parseFromString(source, "application/xml");
      if (elements(doc, "parsererror").length) throw Error();
      return doc;
    }
    if (/\.pptx$/i.test(file.name)) return await openSlides(xml, close);
    if (/\.docx$/i.test(file.name)) {
      const document = paragraphs(await xml("word/document.xml"));
      return {
        sheets: [] as string[],
        read: async (_i: number) => document,
        close,
      };
    }
    const workbook = await xml("xl/workbook.xml");
    const rels = elements(
      await xml("xl/_rels/workbook.xml.rels"),
      "Relationship",
    );
    const sheets = elements(workbook, "sheet")
      .filter((s) => ["visible", null].includes(s.getAttribute("state")))
      .flatMap((s) => {
        const id = Array.from(s.attributes).find(
          (a) => a.localName === "id",
        )?.value;
        const relation = rels.find((r) => r.getAttribute("Id") === id);
        const target = relation?.getAttribute("Target");
        if (
          !target ||
          relation?.getAttribute("TargetMode") === "External" ||
          !/^([/]xl[/])?worksheets[/][\w.-]+\.xml$/.test(target)
        )
          return [];
        return [
          {
            name: s.getAttribute("name") ?? "",
            path: target.startsWith("/") ? target.slice(1) : "xl/" + target,
          },
        ];
      });
    if (!sheets.length) throw Error();
    const strings = entries.has("xl/sharedStrings.xml")
      ? elements(await xml("xl/sharedStrings.xml"), "si").map((si) =>
          elements(si, "t")
            .map((t) => t.textContent)
            .join(""),
        )
      : [];
    return {
      sheets: sheets.map((s) => s.name),
      read: async (i: number) =>
        readSheet(await xml(sheets[i].path), sheets[i].name, strings),
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

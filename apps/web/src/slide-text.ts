import { maskSecrets } from "../../../packages/agent-core/src/index.ts";
import { documentBytes } from "../../../packages/contracts/src/assignment-documents.ts";
import type { OfficeLines } from "./office-text.ts";

const namespaces = {
  presentation: new Set([
    "http://schemas.openxmlformats.org/presentationml/2006/main",
    "http://purl.oclc.org/ooxml/presentationml/main",
  ]),
  drawing: new Set([
    "http://schemas.openxmlformats.org/drawingml/2006/main",
    "http://purl.oclc.org/ooxml/drawingml/main",
  ]),
  rel: [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
  ],
};
function children(
  node: Element | undefined,
  family: "presentation" | "drawing",
  tag?: string,
) {
  return Array.from(node?.children ?? []).filter(
    (e) =>
      namespaces[family].has(e.namespaceURI ?? "") &&
      (!tag || e.localName === tag),
  );
}
const p = (node: Element | undefined, tag: string) =>
  children(node, "presentation", tag)[0];
const a = (node: Element | undefined, tag: string) =>
  children(node, "drawing", tag)[0];

function slideParts(xml: Document, relationships: Document) {
  const root = xml.documentElement;
  if (
    root.localName !== "presentation" ||
    !namespaces.presentation.has(root.namespaceURI ?? "")
  )
    throw Error();
  const rels = new Map<string, string>();
  for (const row of Array.from(relationships.documentElement.children)) {
    if (
      row.localName !== "Relationship" ||
      !namespaces.rel.some((ns) => row.getAttribute("Type") === ns + "/slide")
    )
      continue;
    const id = row.getAttribute("Id"),
      target = row.getAttribute("Target");
    if (
      !id ||
      rels.has(id) ||
      !target ||
      !/^(?:\/ppt\/)?slides\/[\w.-]+\.xml$/.test(target) ||
      ![null, "Internal"].includes(row.getAttribute("TargetMode"))
    )
      throw Error();
    rels.set(id, target.startsWith("/") ? target.slice(1) : "ppt/" + target);
  }
  // Numeric slide IDs, part names and ZIP order can all differ from the deck.
  const order = children(p(root, "sldIdLst"), "presentation", "sldId").map(
    (item) => {
      const id = namespaces.rel
        .map((ns) => item.getAttributeNS(ns, "id"))
        .find(Boolean);
      const part = id && rels.get(id);
      if (!part) throw Error();
      return part;
    },
  );
  if (
    !order.length ||
    order.length > 1024 ||
    new Set(order).size !== order.length
  )
    throw Error();
  return order;
}

function textBody(node: Element | undefined) {
  return children(node, "drawing", "p")
    .map((para) =>
      children(para, "drawing")
        .map((run) => {
          if (run.localName === "br") return "\n";
          return run.localName === "r" ? (a(run, "t")?.textContent ?? "") : "";
        })
        .join(""),
    )
    .join("\n")
    .trim();
}

// Only visible text boxes, groups and table cells. Never follow slide
// relationships to notes, linked data, media, charts or embedded documents.
function shapeText(tree: Element, depth = 0): string[] {
  if (depth > 32) throw Error();
  const result: string[] = [];
  for (const shape of children(tree, "presentation")) {
    const kind = shape.localName;
    const nv =
      kind === "sp"
        ? "nvSpPr"
        : kind === "grpSp"
          ? "nvGrpSpPr"
          : kind === "graphicFrame"
            ? "nvGraphicFramePr"
            : undefined;
    if (!nv) continue;
    const hidden = p(p(shape, nv), "cNvPr")?.getAttribute("hidden");
    if (hidden != null && !["0", "false", "off"].includes(hidden)) continue;
    if (kind === "sp") result.push(textBody(p(shape, "txBody")));
    else if (kind === "grpSp") {
      for (const line of shapeText(shape, depth + 1)) result.push(line);
    } else {
      const table = a(a(a(shape, "graphic"), "graphicData"), "tbl");
      for (const row of children(table, "drawing", "tr")) {
        result.push(
          children(row, "drawing", "tc")
            .map((cell) => textBody(a(cell, "txBody")))
            .join("\t"),
        );
      }
    }
  }
  return result;
}

export async function openSlides(
  xml: (path: string, signal?: AbortSignal) => Promise<Document>,
  close: () => Promise<void>,
) {
  const parts = slideParts(
    await xml("ppt/presentation.xml"),
    await xml("ppt/_rels/presentation.xml.rels"),
  );
  return {
    pages: parts.length,
    slides: true as const,
    sheets: [] as string[],
    close,
    async read(
      first: number,
      last = first,
      signal?: AbortSignal,
    ): Promise<OfficeLines> {
      if (
        first < 1 ||
        first > last ||
        last > parts.length ||
        last - first >= 16
      )
        throw Error();
      const lines: OfficeLines["lines"] = [];
      let total = 0;
      for (let index = first; index <= last; index++) {
        signal?.throwIfAborted();
        const slide = (await xml(parts[index - 1], signal)).documentElement;
        if (
          slide.localName !== "sld" ||
          !namespaces.presentation.has(slide.namespaceURI ?? "")
        )
          throw Error();
        if (![null, "1", "true", "on"].includes(slide.getAttribute("show"))) {
          lines.push({ index, text: "", hidden: true });
          continue;
        }
        const tree = p(p(slide, "cSld"), "spTree");
        if (!tree) throw Error();
        const text = shapeText(tree)
          .filter((line) => line.trim())
          .join("\n");
        total += text.length;
        if (total > documentBytes * 2) throw Error();
        lines.push({ index, text: maskSecrets(text) });
      }
      return { lines };
    },
  };
}

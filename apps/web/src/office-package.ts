import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";

export const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const relations =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export function escapeXml(value: string) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(value))
    throw Error();
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}
export function links(parts: [type: string, target: string][]) {
  return (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    parts
      .map(
        ([type, target], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          relations +
          "/" +
          type +
          '" Target="' +
          target +
          '"/>',
      )
      .join("") +
    "</Relationships>"
  );
}
// Package only application-defined XML parts and relationships. Never take
// a ZIP member name, relationship target or content type from a document.
export async function officePackage(
  mime: string,
  types: Record<string, string>,
  parts: Record<string, string>,
) {
  const writer = new ZipWriter(
    new BlobWriter("application/vnd.openxmlformats-officedocument." + mime),
    { useWebWorkers: false },
  );
  const root = Object.keys(types)[0];
  const entries = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      Object.entries(types)
        .map(
          ([p, t]) =>
            '<Override PartName="/' +
            p +
            '" ContentType="application/vnd.openxmlformats-officedocument.' +
            t +
            '+xml"/>',
        )
        .join("") +
      "</Types>",
    "_rels/.rels": links([["officeDocument", root]]),
    ...parts,
  };
  for (const [path, body] of Object.entries(entries))
    await writer.add(path, new TextReader(xml + body));
  return writer.close();
}

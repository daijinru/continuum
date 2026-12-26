import { openSync, constants, readSync, fstatSync, closeSync } from "node:fs";
import { join, extname } from "node:path";
import { scheduleColumns } from "../../../packages/contracts/src/schedule-table.ts";
import { readTable } from "../../../packages/contracts/src/table-data.ts";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { fileVersion, inspectProduct } from "./work-products.ts";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";

export type Format = NonNullable<DeliveryCheck["format"]>;
export type Defect = Extract<
  Format,
  "bad-json" | "bad-table" | "bad-text" | "blank"
>;
export function defective(format: Format): format is Defect {
  return (
    format === "blank" ||
    format === "bad-json" ||
    format === "bad-table" ||
    format === "bad-text"
  );
}

type Inspection = Format | "schedule";
function inspectText(ext: string, data: Buffer): Inspection {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return "bad-text";
  }
  if (!text.replace(/[\s\u200b-\u200f\u2060]/gu, "")) return "blank";
  if (!usableText(text)) return "bad-text";
  if (ext === ".json") {
    try {
      JSON.parse(text);
      return "json";
    } catch {
      return "bad-json";
    }
  }
  if (ext === ".csv" || ext === ".tsv") {
    const rows = readTable(text, ext === ".csv" ? "," : "\t");
    if (!rows) return "bad-table";
    return scheduleColumns(rows[0]) ? "schedule" : "table";
  }
  return "text";
}

// Called only for a changed ordinary file on a delivery receipt. Bound reads
// inside the completion transaction, and never persist content or parser errors.
export function deliveryFormat(
  root: string,
  path: string,
  bytes: number,
  version: string,
): Inspection | undefined {
  const ext = extname(path).toLowerCase();
  if (
    ![".json", ".csv", ".tsv", ".txt", ".md", ".markdown", ".log"].includes(
      ext,
    ) ||
    bytes > 256 * 1024
  )
    return "metadata";
  const data = readVersion(root, path, bytes, version);
  if (data) return inspectText(ext, data);
}

export function readVersion(
  root: string,
  path: string,
  bytes: number,
  version: string,
) {
  let fd: number | undefined;
  try {
    fd = openSync(
      join(root, path),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.mode & 0o111n ||
      fileVersion(stat) !== version
    )
      return;
    const data = Buffer.alloc(bytes);
    let at = 0;
    while (at < bytes) {
      const count = readSync(fd, data, at, bytes - at, at);
      if (!count) return;
      at += count;
    }
    const after = inspectProduct(root, path, true);
    if (
      after.state !== "available" ||
      after.version !== version ||
      fileVersion(fstatSync(fd, { bigint: true })) !== version
    )
      return;
    return data;
  } catch {
    return;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

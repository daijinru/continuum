import { packsMatch } from "./replenishment.ts";
import { coverageMatches } from "./project-coverage.ts";
import { adjustedRowsMatch } from "./project-adjustments.ts";
import { maskMatches } from "./masked-column.ts";
import { totalsMatch } from "./json-totals.ts";
import { clausesMatch, misplaced } from "./ordered-insertions.ts";
import {
  requirementDigest,
  type Requirement,
} from "./delivery-requirements.ts";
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
  | "bad-json"
  | "bad-table"
  | "bad-text"
  | "blank"
  | "extra-blank"
  | "wrong-array"
  | "wrong-total"
  | "wrong-selection"
  | "wrong-pack"
  | "wrong-coverage"
  | "wrong-adjustment"
  | "wrong-fields"
  | "wrong-order"
  | "wrong-mask"
  | "wrong-clauses"
  | "wrong-position"
  | "wrong-heading"
  | "wrong-header"
>;
export function defective(format: Format): format is Defect {
  return (
    format === "extra-blank" ||
    format === "wrong-array" ||
    format === "wrong-total" ||
    format === "wrong-selection" ||
    format === "wrong-pack" ||
    format === "wrong-coverage" ||
    format === "wrong-adjustment" ||
    format === "wrong-fields" ||
    format === "wrong-order" ||
    format === "wrong-mask" ||
    format === "wrong-clauses" ||
    format === "wrong-position" ||
    format === "wrong-heading" ||
    format === "wrong-header" ||
    format === "blank" ||
    format === "bad-json" ||
    format === "bad-table" ||
    format === "bad-text"
  );
}

// Reject inversions only if every value has an unambiguous string order.
// Non-identifiers, locale-sensitive values and mixed case require review.
function reversed(rows: unknown[], key: string) {
  let previous = "",
    upper = false,
    lower = false,
    inversion = false;
  for (const row of rows) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      !Object.hasOwn(row, key)
    )
      return false;
    const value = (row as Record<string, unknown>)[key];
    if (
      typeof value !== "string" ||
      !/^[a-zA-Z][a-zA-Z0-9]{0,127}$/u.test(value)
    )
      return false;
    upper ||= /[A-Z]/u.test(value);
    lower ||= /[a-z]/u.test(value);
    if (upper && lower) return false;
    inversion ||= previous > value;
    previous = value;
  }
  return inversion;
}

type Inspection = Format | "schedule";
function inspectText(
  ext: string,
  data: Buffer,
  rule?: Requirement,
): Inspection {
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
      const value = JSON.parse(text);
      if (rule?.kind === "report") {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return "wrong-array";
        // Filter metadata before indexing the sorted declared fields. The
        // full digest still proves every required key is present.
        const required = rule.requiredKeys && new Set(rule.requiredKeys);
        const keys = Object.keys(value).filter(
          (key) =>
            !required ||
            (/^[a-zA-Z_]\w{0,63}$/u.test(key) &&
              required.has(requirementDigest(key))),
        );
        if (
          keys.length > 16 ||
          requirementDigest(keys.sort()) !== rule.digest ||
          rule.arrays.some((i) => !Array.isArray(value[keys[i]]))
        )
          return "wrong-array";
        if (
          rule.pairedIntegerAt != null &&
          (!Number.isSafeInteger(value[keys[rule.pairedIntegerAt]]) ||
            rule.arrays.some((i) =>
              value[keys[i]].some((v: unknown) => typeof v !== "string"),
            ))
        )
          return "wrong-array";
        if (
          rule.items &&
          !itemFieldsMatch(value[keys[rule.items.at]], rule.items.digest)
        )
          return "wrong-fields";
      }
      if (
        rule?.kind === "array" &&
        (!value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          !Object.hasOwn(value, rule.name) ||
          !Array.isArray(value[rule.name]) ||
          (rule.exclusive && Object.keys(value).length !== 1))
      )
        return "wrong-array";
      if (
        rule?.kind === "array" &&
        rule.coverage &&
        !coverageMatches(value[rule.name], rule.coverage)
      )
        return "wrong-coverage";
      if (rule?.kind === "array" && rule.itemDigest) {
        if (!itemFieldsMatch(value[rule.name], rule.itemDigest))
          return "wrong-fields";
        if (
          rule.adjustment?.selection &&
          !coverageMatches(value[rule.name], rule.adjustment.selection)
        )
          return "wrong-selection";
        if (rule.totals && !totalsMatch(value, value[rule.name], rule.totals))
          return "wrong-total";
        if (
          rule.adjustment &&
          !adjustedRowsMatch(value[rule.name], rule.adjustment)
        )
          return "wrong-adjustment";
        if (rule.adjustment?.pack &&
          !packsMatch(value[rule.name], rule.adjustment.key, rule.adjustment.pack))
          return "wrong-pack";
      }
      if (
        rule?.kind === "array" &&
        rule.ascending &&
        reversed(value[rule.name], rule.ascending)
      )
        return "wrong-order";
      return "json";
    } catch {
      return "bad-json";
    }
  }
  if (ext === ".csv" || ext === ".tsv") {
    const rows = readTable(text, ext === ".csv" ? "," : "\t");
    if (!rows) return "bad-table";
    if (rule?.kind === "header" && requirementDigest(rows[0]) !== rule.digest)
      return "wrong-header";
    return scheduleColumns(rows[0]) ? "schedule" : "table";
  }
  if (
    rule?.kind === "text" &&
    rule.digest &&
    requirementDigest(text.split(/[\r\n]/, 1)[0]) !== rule.digest
  )
    return "wrong-heading";
  if (
    rule?.kind === "text" &&
    rule.compact &&
    /\n[^\S\r\n]*\n/u.test(text.replace(/\r\n?/g, "\n"))
  )
    return "extra-blank";
  if (rule?.kind === "text" && rule.mask && !maskMatches(text, rule.mask))
    return "wrong-mask";
  if (
    rule?.kind === "text" &&
    rule.clauses &&
    !clausesMatch(text, rule.clauses)
  )
    return "wrong-clauses";
  if (rule?.kind === "text" && rule.pairs && misplaced(text, rule.pairs))
    return "wrong-position";
  return "text";
}

// Called only for a changed ordinary file on a delivery receipt. Bound reads
// inside the completion transaction, and never persist content or parser errors.
export function deliveryFormat(
  root: string,
  path: string,
  bytes: number,
  version: string,
  requirement?: Requirement,
): Inspection | undefined {
  const ext = extname(path).toLowerCase();
  if (
    ![".json", ".csv", ".tsv", ".txt", ".md", ".markdown", ".log"].includes(
      ext,
    ) ||
    bytes > 256 * 1024
  )
    return requirement ? undefined : "metadata";
  const data = readVersion(root, path, bytes, version);
  if (data) return inspectText(ext, data, requirement);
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

function itemFieldsMatch(rows: unknown[], digest: string) {
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return false;
    const keys = Object.keys(row);
    if (keys.length > 16 || requirementDigest(keys.sort()) !== digest)
      return false;
  }
  return true;
}

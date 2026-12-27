import type { Adjustment } from "./project-adjustments.ts";
import { maskedColumn, type MaskedColumn } from "./masked-column.ts";
import {
  integerAliases,
  integerTotals,
  qualifiedTotal,
  type IntegerTotal,
} from "./json-totals.ts";
import {
  conflictingItemFields,
  jsonItemFields,
  jsonReportFields,
} from "./json-item-fields.ts";
import type { InsertionPair } from "./ordered-insertions.ts";
import { createHash } from "node:crypto";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { countedDocuments } from "./delivery-requests.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";

export type Requirement =
  | { kind: "header"; digest: string }
  | {
      kind: "report";
      digest: string;
      arrays: number[];
      items?: { at: number; digest: string };
    }
  | {
      kind: "text";
      digest?: string;
      compact: boolean;
      pairs?: InsertionPair[];
      mask?: MaskedColumn;
    }
  | {
      kind: "array";
      name: string;
      exclusive: boolean;
      ascending?: string;
      itemDigest?: string;
      totals?: IntegerTotal[];
      adjustment?: Adjustment;
    };

// Compare literal headings and headers without saving any text to the receipt.
export function requirementDigest(value: string | string[]) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
// A named array may declare the order immediately, or within a field
// description. Do not transfer an order from a sibling or a nested field.
function dictionaryOrder(clause: string) {
  if (
    clause.length > 1024 ||
    clause.split("按").length !== 2 ||
    /降序|倒序|逆序|可按|依次|同值|相同|若|如果|另按|分组|多级|再以|忽略|不区分|建议|参考|字典序升序.*升序/u.test(
      clause,
    )
  )
    return;
  const direct =
    /^(只有|仅含|包含)\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s*数组，\s*按\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s+字典序升序(?:排列|列出[^，（）]{1,64})?(?:$|，每项)/u.exec(
      clause,
    );
  if (direct)
    return {
      name: direct[2],
      exclusive: direct[1] !== "包含",
      ascending: direct[3],
    };
  const field =
    /^包含\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s*（(?:只列[^，（）]{1,64}，)?按\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s+字典序升序(?:的数组)?，每项只有\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})(?:、|\s|）)/u.exec(
      clause,
    );
  if (field && field[2] === field[3] && clause.includes("）"))
    return { name: field[1], exclusive: false, ascending: field[2] };
}

function parse(
  path: string,
  clause: string,
  next: string,
  aliases: ReturnType<typeof integerAliases>,
): Requirement | undefined {
  if (
    uncertainRequest.test(clause) ||
    /(?:或(?:者)?|例如|建议|示例|可选|最好|可以)/u.test(clause)
  )
    return;
  if (/\.[ct]sv$/iu.test(path)) {
    const header = /^(?:首行|表头)(?:严格|必须)?为[ ]*([^，。]+)$/u.exec(
      clause,
    )?.[1];
    if (!header) return;
    const fields = header.split(/\.tsv$/iu.test(path) ? "\t" : ",");
    if (
      fields.length < 2 ||
      fields.length > 32 ||
      fields.some((s) => !/^[_\p{L}][\p{L}\d_-]{0,63}$/u.test(s))
    )
      return;
    return { kind: "header", digest: requirementDigest(fields) };
  }
  if (/\.(?:md|markdown|txt)$/iu.test(path)) {
    const title =
      /^首行(?:严格|必须)?为\s*「([^「」\r\n]{1,240})」(?:，|$)/u.exec(
        clause,
      )?.[1];
    const noBlanks = /(?:^|，)\s*(?:行与行之间)?不(?:加|留)空行\s*$/u;
    const compact =
      noBlanks.test(clause.replace(quotedPassages, "…")) ||
      (!!title &&
        !uncertainRequest.test(next) &&
        !/\.[a-zA-Z]+|示例|例如|可选|假设|如果/u.test(next) &&
        /(?:^|，)行与行之间不留空行$/u.test(next.replace(quotedPassages, "…")));
    if (title?.trim() || compact)
      return {
        kind: "text",
        compact,
        ...(title?.trim() && { digest: requirementDigest(title) }),
      };
  }
  if (/\.json$/iu.test(path)) {
    const ordered =
      !/降序|逆序|倒序|改为|再按|同值|相同时|无需排序/u.test(next) &&
      dictionaryOrder(clause);
    const items = jsonItemFields(clause);
    // A second explicitly declared key makes the first array nonexclusive.
    // Do not fall back to a single-array rule on a malformed sibling list.
    if (
      /^(?:只有|仅含)\s+[A-Za-z_][A-Za-z_0-9]{0,63}\s*（[^（）]{1,240}）\s*[、和]/u.test(
        clause,
      )
    ) {
      const report = jsonReportFields(clause);
      if (!report) return;
      const at = items && report.keys.indexOf(items.name);
      return {
        kind: "report",
        digest: requirementDigest(report.keys),
        arrays: report.arrays,
        ...(items &&
          at != null &&
          report.arrays.includes(at) && {
            items: { at, digest: requirementDigest(items.keys) },
          }),
      };
    }
    if (
      items &&
      (!ordered ||
        (ordered.name === items.name && items.keys.includes(ordered.ascending)))
    ) {
      const totals = integerTotals(clause, items.keys, aliases, next);
      return {
        kind: "array",
        name: items.name,
        exclusive: items.exclusive,
        ...(ordered && { ascending: ordered.ascending }),
        itemDigest: requirementDigest(items.keys),
        ...(totals && { totals }),
      };
    }
    if (ordered) return { kind: "array", ...ordered };
    const match =
      /^(只有|仅含|包含)\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s*数组(?:，|$)/u.exec(
        clause,
      );
    if (match)
      return { kind: "array", name: match[2], exclusive: match[1] !== "包含" };
  }
}

// Only direct output declarations. Require a complete counted list for bare
// filenames. Ordinary mentions and examples cannot create acceptance rules.
export function outputRequirement(text: string, path: string) {
  const prose = text
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, (quote) =>
      quote.startsWith("「") && !/[。；;\n]/u.test(quote) ? quote : "…",
    )
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  const aliases: ReturnType<typeof integerAliases> = [];
  let previous = "",
    result: Requirement | undefined;
  for (const { line, commands } of requestLines(prose)) {
    const counted = countedDocuments(commands, previous, line);
    previous += line + "\n";
    for (const [i, command] of commands.entries()) {
      if (result?.kind === "report") {
        if (
          /顶层|改为|改成|可省|可选|可加|另含|额外字段|字段改|增加字段|补充字段|另加|追加字段/u.test(
            command,
          )
        )
          return;
        if (conflictingItemFields(command)) delete result.items;
      }
      // A later sentence can qualify an earlier list, even on another line.
      if (
        result?.kind === "array" &&
        result.itemDigest &&
        conflictingItemFields(command)
      ) {
        delete result.itemDigest;
        delete result.totals;
      }
      if (result?.kind === "array" && qualifiedTotal(command))
        delete result.totals;
      if (!uncertainRequest.test(command))
        aliases.push(...integerAliases(command));
      const declaration =
        /^(请?另?(?:提交|交付)\s+)?([\p{L}\p{N}_./-]+)(?:\s*[，,]\s*|\s+)(.+)$/u.exec(
          command.trim(),
        );
      if (
        !declaration ||
        declaration[2] !== path ||
        (!declaration[1] && !counted.includes(path))
      )
        continue;
      const rule = parse(
        path,
        declaration[3],
        commands[i + 1]?.trim() ?? "",
        aliases,
      );
      if (!rule || result) return;
      result = rule;
    }
  }
  const mask = maskedColumn(prose, path);
  if (mask && (!result || result.kind === "text"))
    return { kind: "text" as const, compact: false, ...result, mask };
  return result;
}

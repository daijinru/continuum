import type { Coverage } from "./project-coverage.ts";
import type { Adjustment } from "./project-adjustments.ts";
import { maskedColumn, type MaskedColumn } from "./masked-column.ts";
import {
  integerAliases,
  integerTotals,
  qualifiedTotal,
  type IntegerTotal,
} from "./json-totals.ts";
import {
  adjacentItemFields,
  conflictingItemFields,
  jsonItemFields,
  jsonReportFields,
  pairedReportFields,
} from "./json-item-fields.ts";
import type { InsertionPair } from "./ordered-insertions.ts";
import { createHash } from "node:crypto";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { countedDocuments, requestedOutputs } from "./delivery-requests.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";

export type Requirement =
  | { kind: "header"; digest: string }
  | {
      kind: "report";
      digest: string;
      arrays: number[];
      pairedIntegerAt?: number;
      requiredKeys?: string[];
      items?: { at: number; digest: string };
    }
  | {
      kind: "text";
      digest?: string;
      compact: boolean;
      pairs?: InsertionPair[];
      clauses?: string;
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
      coverage?: Coverage;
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

// Only split at a Chinese comma. An ASCII comma belongs to the CSV header.
// Row instructions do not establish a check on row values or ordering.
function rowInstructions(tail: string[]) {
  if (tail.length > 3) return false;
  return tail.every((part, i) => {
    const text = part.trim();
    if (
      text.length > 180 ||
      /表头|首行|字段|改为|改成|增加|另加|可选|可省|列名|列数|列顺序|[一二三四五六七八九十\d]列/u.test(
        text,
      )
    )
      return false;
    if (/^只列[\p{Script=Han}]{1,32}$/u.test(text)) return true;
    if (i > 0 && /^保留[\p{Script=Han}、]{1,64}$/u.test(text)) return true;
    return /^按[\p{L}\d_ -]{1,48}(?:升序|降序)(?:、[\p{L}\d_ -]{1,48}(?:升序|降序)|(?:逐行)?列出[\p{Script=Han}]{1,64})?$/u.test(
      text,
    );
  });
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
    const [first, ...tail] = clause.split("，");
    if (!rowInstructions(tail)) return;
    const header = /^(?:首行|表头)(?:严格|必须)?为[ ]*([^，。]+)$/u.exec(
      first.trimEnd(),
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
    const paired = pairedReportFields(clause);
    if (paired)
      return {
        kind: "report",
        digest: requirementDigest(paired.keys),
        arrays: paired.arrays,
        pairedIntegerAt: paired.integerAt,
      };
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
    if (/^包含\s/u.test(clause)) {
      const report = jsonReportFields(clause);
      if (report)
        return {
          kind: "report",
          digest: requirementDigest(report.keys),
          requiredKeys: report.keys.map((key) => requirementDigest(key)),
          arrays: report.arrays,
        };
    }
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
  let adjacent = false;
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
        if (
          (result.pairedIntegerAt != null || result.requiredKeys) &&
          conflictingItemFields(command)
        )
          return;
        if (conflictingItemFields(command)) delete result.items;
      }
      // A later sentence can qualify an earlier list, even on another line.
      if (
        result?.kind === "array" &&
        result.itemDigest &&
        (conflictingItemFields(command) ||
          (adjacent &&
            /改成|增加字段|不再需要|不用交付|不用包含|删除字段/u.test(command)))
      ) {
        if (adjacent) return;
        delete result.itemDigest;
        delete result.totals;
      }
      if (result?.kind === "array" && qualifiedTotal(command))
        delete result.totals;
      if (!uncertainRequest.test(command))
        aliases.push(...integerAliases(command));
      // Preserve physical adjacency. requestLines filters example sentences,
      // so comparing command indices alone could bridge an excluded example.
      if (
        i === 1 &&
        /\.json$/iu.test(path) &&
        line.split("。", 2).join("。") === commands[0] + "。" + command &&
        /^\s*请?(?:提交|交付)\s+([\p{L}\p{N}_./-]+)\s*$/u.exec(
          commands[0],
        )?.[1] === path &&
        !uncertainRequest.test(command)
      ) {
        const fields = adjacentItemFields(command.trim());
        if (fields) {
          if (result || requestedOutputs(prose).length !== 1) return;
          adjacent = true;
          result = {
            kind: "array",
            name: fields.name,
            exclusive: false,
            itemDigest: requirementDigest(fields.keys),
          };
          continue;
        }
      }
      const declaration =
        /^(请?另?(?:提交|交付)\s+)?([\p{L}\p{N}_./-]+)(?:\s*[，,]\s*|\s+)(.+)$/u.exec(
          command.trim(),
        );
      if (
        result?.kind === "header" &&
        /(?:首行|表头|列名)(?:应|须|必须|严格)?(?:为|改|换)|(?:增添|增加|添加|删除|去掉|追加|省略|另加|可选|可省)[^。，]{0,24}(?:列|字段)|(?:列|字段)(?:可选|可省|可加|可删|改为)/u.test(
          command,
        ) &&
        !(
          declaration &&
          declaration[2] !== path &&
          (declaration[1] || counted.includes(declaration[2]))
        )
      )
        return;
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

import { createHash } from "node:crypto";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { countedDocuments } from "./delivery-requests.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";

export type Requirement =
  | { kind: "header"; digest: string }
  | { kind: "text"; digest?: string; compact: boolean }
  | { kind: "array"; name: string; exclusive: boolean };

// Compare literal headings and headers without saving any text to the receipt.
export function requirementDigest(value: string | string[]) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function parse(
  path: string,
  clause: string,
  next: string,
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
  let previous = "",
    result: Requirement | undefined;
  for (const { line, commands } of requestLines(prose)) {
    const counted = countedDocuments(commands, previous);
    previous += line + "\n";
    for (const [i, command] of commands.entries()) {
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
      const rule = parse(path, declaration[3], commands[i + 1]?.trim() ?? "");
      if (!rule || result) return;
      result = rule;
    }
  }
  return result;
}

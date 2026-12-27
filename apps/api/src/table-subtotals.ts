import { readTable } from "../../../packages/contracts/src/table-data.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestedOutputs } from "./delivery-requests.ts";
import { protectedNames } from "./protected-inputs.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";

// One literal sum or difference. Parse identifiers, never executable input.
// An unlabeled external adjustment can only be the final, unresolved term.
function formula(text: string) {
  if (text.length > 16_384 || !text.includes("=")) return;
  const prose = text.replace(quotedBlocks, " ").replace(quotedPassages, " ");
  if (
    prose.split("=").length !== 2 ||
    /如果|若|假设|例如|示例|改为|为准|改成|按需|条件|视情况/u.test(prose)
  )
    return;
  const clause = [...requestLines(prose)]
    .flatMap((r) => r.commands)
    .find((c) => c.includes("="))
    ?.trim();
  if (
    !clause ||
    clause.length > 512 ||
    /可以|建议|也许|假如|除非|可选/u.test(clause) ||
    uncertainRequest.test(clause)
  )
    return;
  const equation = /^[\p{L}_][\p{L}_\d]{0,31}\s*=\s*(.+)$/u.exec(clause);
  if (!equation) return;
  const terms = equation[1].split(/\s+([+-])\s+/u);
  if (terms.length < 3 || terms.length > 15) return;
  const columns: string[] = [];
  let remainder = "";
  for (let i = 0; i < terms.length; i += 2) {
    const key =
      /^(?:[\p{Script=Han}]{1,16}\s+)?([A-Za-z_][A-Za-z0-9_]{0,47})$/u.exec(
        terms[i],
      )?.[1];
    if (key) {
      if (
        columns.includes(key) ||
        /token|password|credential|secret|private_?key|phone|account|card_?no|^id$/iu.test(
          key,
        )
      )
        return;
      columns.push(key);
    } else if (
      i === terms.length - 1 &&
      /^[\p{Script=Han}]{2,16}$/u.test(terms[i])
    ) {
      remainder = terms[i - 1];
    } else return;
  }
  if (columns.length < 2) return;
  const outputs = requestedOutputs(prose);
  const sources = protectedNames(prose, outputs).filter((name) =>
    /\.[ct]sv$/iu.test(name),
  );
  if (!outputs.length || !sources.length || sources.length > 3) return;
  for (const match of prose.matchAll(/[\p{L}\p{N}_.\/\\-]+\.[ct]sv\b/giu)) {
    if (!sources.includes(match[0]) && !outputs.includes(match[0])) return;
  }
  return {
    sources,
    columns,
    remainder,
    minus: columns.map((_, i) => terms[i * 2 - 1] === "-"),
  };
}

export function tableSubtotals(
  request: string,
  read: (name: string) => string | undefined,
) {
  const input = formula(request);
  if (!input) return "";
  const { sources, columns, remainder, minus } = input;
  let result = "";
  for (const [index, name] of sources.entries()) {
    const text = read(name);
    if (!text || text.length > 16384) return "";
    const table = readTable(text, /\.tsv$/iu.test(name) ? "\t" : ",");
    if (
      !table ||
      table.length < 2 ||
      table.length > 201 ||
      table[0].length > 32
    )
      return "";
    const [head, ...rows] = table;
    if (new Set(head).size !== head.length) return "";
    const positions = columns.map((c) => head.indexOf(c));
    if (positions.some((col) => col === -1)) continue;
    if (result) return ""; // More than one matching table.
    const lines: string[] = [];
    for (const [i, row] of rows.entries()) {
      let total = 0n;
      for (const [j, col] of positions.entries()) {
        const cell = row[col];
        if (
          !/^-?(?:0|[1-9]\d{0,15})$/u.test(cell) ||
          !Number.isSafeInteger(Number(cell))
        )
          return "";
        total += minus[j] ? -BigInt(cell) : BigInt(cell);
      }
      if (i < 12) lines.push(`第 ${i + 2} 行小计 ${total}`);
    }
    const operation = positions
      .map((col, i) => (i ? (minus[i] ? " − " : " + ") : "") + "列" + (col + 1))
      .join("");
    result = [
      `按原文的第 ${index + 1} 张输入表核对整数小计。${operation}。按非空记录计，表头为第 1 行，列从 1 开始。${rows.length > 12 ? "仅列前 12 条。" : ""}`,
      ...lines,
      remainder
        ? `未计入最后的${remainder === "+" ? "加" : "减"}项。请先按原要求逐笔筛选和汇总该项，再与小计合并。逐行逆算核对，勿将小计当作最终值。`
        : "请按原要求核实每行的适用范围和最终结果。",
    ].join("\n");
  }
  return result;
}

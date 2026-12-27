import {
  adjustmentRule,
  adjustmentValues,
  integerCell,
} from "./table-adjustments.ts";
import { readTable } from "../../../packages/contracts/src/table-data.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestedOutputs } from "./delivery-requests.ts";
import { protectedNames } from "./protected-inputs.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";

// One literal sum or difference. Parse identifiers, never executable input.
// A final adjustment must have a supported, explicit rule of its own.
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
  const rule = remainder
    ? adjustmentRule(prose, terms[terms.length - 1])
    : undefined;
  if (
    remainder &&
    (!rule ||
      sources.length !== 2 ||
      columns.some((c) => c.toLowerCase() === rule.key))
  )
    return;
  return {
    sources,
    outputs,
    label: equation[0].split("=")[0].trim(),
    rule,
    columns,
    remainder,
    minus: columns.map((_, i) => terms[i * 2 - 1] === "-"),
  };
}

// This is a routing signal from the text alone. Only verification after
// assignment may read the tables and establish whether the rule applies.
export function requestsTableAdjustment(request: string) {
  return !!formula(request)?.rule;
}

export function tableCalculation(
  request: string,
  read: (name: string) => string | undefined,
) {
  const input = formula(request);
  if (!input) return;
  const { sources, columns, remainder, minus, rule } = input;
  const tables: string[][][] = [];
  for (const name of sources) {
    const text = read(name);
    if (!text || text.length > 16384) return;
    const table = readTable(text, /\.tsv$/iu.test(name) ? "\t" : ",");
    if (
      !table ||
      table.length < 2 ||
      table.length > 201 ||
      table[0].length > 32 ||
      new Set(table[0]).size !== table[0].length
    )
      return;
    tables.push(table);
  }
  const matches = tables.filter(([header]) =>
    columns.every((c) => header.includes(c)),
  );
  if (matches.length !== 1) return;
  const table = matches[0],
    index = tables.indexOf(table);
  const adjustments = rule
    ? adjustmentValues(rule, table, tables[1 - index])
    : undefined;
  if (rule && !adjustments) return;
  const [head, ...rows] = table;
  const positions = columns.map((c) => head.indexOf(c));
  const totals: bigint[] = [];
  for (const [i, row] of rows.entries()) {
    let total = 0n;
    for (const [j, col] of positions.entries()) {
      const cell = integerCell(row[col]);
      if (cell === undefined) return;
      total += minus[j] ? -cell : cell;
    }
    if (adjustments)
      total += remainder === "+" ? adjustments[i] : -adjustments[i];
    totals.push(total);
  }
  return { input, head, rows, positions, index, totals };
}

export function tableSubtotals(
  request: string,
  read: (name: string) => string | undefined,
) {
  const calculation = tableCalculation(request, read);
  if (!calculation) return "";
  const {
    input: { minus, rule, remainder },
    positions,
    index,
    totals,
  } = calculation;
  const lines = totals
    .slice(0, 12)
    .map((total, i) => `第 ${i + 2} 行${rule ? "调整后" : "小计"} ${total}`);
  const operation = positions
    .map((col, i) => (i ? (minus[i] ? " − " : " + ") : "") + "列" + (col + 1))
    .join("");
  const step = rule
    ? `，已${remainder === "+" ? "加上" : "减去"}另一表中同键、符合状态且截至 ${rule.cutoff} 当日的数量合计`
    : "";
  return [
    `按原文的第 ${index + 1} 张输入表核对整数计算。${operation}${step}。按非空记录计，表头为第 1 行，列从 1 开始。${totals.length > 12 ? "仅列前 12 条。" : ""}`,
    ...lines,
    "请对照原件核实每行的适用范围、计算和最终文件。",
  ].join("\n");
}

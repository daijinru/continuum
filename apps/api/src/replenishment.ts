import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { identifierCoverage } from "./project-coverage.ts";
import { requestLines } from "./request-lines.ts";
import { integerCell } from "./table-adjustments.ts";
import type { tableCalculation } from "./table-subtotals.ts";

// Use the same protected snapshot and exact arithmetic as the balance
// check. Never infer membership merely from the rows a writer submitted.
export function replenishmentSelection(
  request: string,
  calculation: NonNullable<ReturnType<typeof tableCalculation>>,
  field: string,
  array: string,
  key: number,
) {
  const { head, input, totals, rows } = calculation;
  const prose = request.replace(quotedBlocks, " ").replace(quotedPassages, " ");
  if (
    input.remainder !== "+" ||
    !/(?:结余|库存|余量)$/u.test(input.label) ||
    !prose.includes("补货单") ||
    prose.split("安全库存").length !== 2 ||
    /预算|上限|限额|至多|封顶|限购|最多|优先|可选|允许缺货|暂停采购|试算|可不|只考虑|只处理|仅处理|只采|仅采|只买|仅买|只补|仅补|仅对|仅为|只为|只对|跳过|豁免|无需|免采|不采|不足时|暂停|停产|停售|下架|禁购|筛选|另行|分组|样例|示例|预留资金|起订|最少|最低|限量|取前|前\s*\d+\s*项/u.test(
      prose,
    )
  )
    return;
  const commands = [...requestLines(prose)].flatMap((r) =>
    r.commands.map((c) => c.trim()).filter(Boolean),
  );
  const order = commands.find((c) => c.startsWith("补足安全库存"));
  const rule =
    /^补足安全库存\s+([a-zA-Z_]\w{0,47})，只能按每箱\s+([a-zA-Z_]\w{0,47})\s*件采购，买够即可$/u.exec(
      order ?? "",
    );
  const output = commands.filter((c) => c.includes(input.outputs[0]));
  if (output.length !== 1) return;
  const selection =
    /(?:包含|包括)\s+(\w+)[（(](?:只列|仅列)需要采购的\s+(\w+)，(?:按\s+\w+\s*(?:字典序)?升序，)?每项只有\s+/u.exec(
      output[0],
    );
  if (
    !rule ||
    !selection ||
    selection[1] !== array ||
    selection[2].toLowerCase() !== field.toLowerCase()
  )
    return;
  const threshold = head.indexOf(rule[1]),
    pack = head.indexOf(rule[2]);
  if (
    threshold < 0 ||
    pack < 0 ||
    new Set([threshold, pack, key, ...calculation.positions]).size !==
      calculation.positions.length + 3
  )
    return;
  const required: string[] = [];
  for (const [i, row] of rows.entries()) {
    const minimum = integerCell(row[threshold]),
      size = integerCell(row[pack]);
    if (
      minimum === undefined ||
      minimum < 0n ||
      size === undefined ||
      size <= 0n
    )
      return;
    if (totals[i] < minimum) required.push(row[key]);
  }
  return identifierCoverage(field, required);
}

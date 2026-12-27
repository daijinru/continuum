import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requirementDigest } from "./delivery-requirements.ts";
import { identifierCoverage } from "./project-coverage.ts";
import { requestLines } from "./request-lines.ts";
import { integerCell } from "./table-adjustments.ts";
import type { tableCalculation } from "./table-subtotals.ts";

type Positions = { boxes: number; units: number };
export type PackRule = Positions & { digest: string };

// Use the same protected snapshot and exact arithmetic as the balance
// check. Never infer membership merely from the rows a writer submitted.
export function replenishmentCheck(
  request: string,
  calculation: NonNullable<ReturnType<typeof tableCalculation>>,
  field: string,
  array: string,
  key: number,
  quantities?: Positions,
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
  const list =
    /(?:包含|包括)\s+(\w+)[（(](?:只列|仅列)需要采购的\s+(\w+)，(?:按\s+\w+\s*(?:字典序)?升序，)?每项只有\s+/u.exec(
      output[0],
    );
  if (
    !rule ||
    !list ||
    list[1] !== array ||
    list[2].toLowerCase() !== field.toLowerCase()
  )
    return;
  const threshold = head.indexOf(rule[1]),
    packSize = head.indexOf(rule[2]);
  if (
    threshold < 0 ||
    packSize < 0 ||
    new Set([threshold, packSize, key, ...calculation.positions]).size !==
      calculation.positions.length + 3
  )
    return;
  const required: string[] = [];
  const packs: string[] = [];
  // Minimum pack counts are not defined by this rule if another term
  // can change the quantity, even when membership is still unambiguous.
  const exact =
    quantities &&
    !/赠|促销|优惠|折扣|多买|加购|额外采购|额外购买|额外补|多购|增购|备货|额外一箱|再买|散买|拆箱|另购|替代|整倍数|若|如果|除非/u.test(
      prose,
    );
  for (const [i, row] of rows.entries()) {
    const minimum = integerCell(row[threshold]),
      size = integerCell(row[packSize]);
    if (
      minimum === undefined ||
      minimum < 0n ||
      size === undefined ||
      size <= 0n
    )
      return;
    if (totals[i] >= minimum) continue;
    required.push(row[key]);
    if (exact) {
      const boxes = (minimum - totals[i] + size - 1n) / size;
      const units = boxes * size;
      if (Number.isSafeInteger(Number(units)))
        packs.push(requirementDigest([row[key], String(boxes), String(units)]));
    }
  }
  const selection = identifierCoverage(field, required);
  if (!selection) return;
  const pack =
    exact && packs.length === required.length
      ? { ...quantities, digest: requirementDigest(packs.sort()) }
      : undefined;
  return { selection, pack };
}

// Compare the complete set of per-item quantities without saving any raw
// identifier, stock quantity or expected answer in the delivery receipt.
export function packsMatch(
  rows: Record<string, unknown>[],
  key: number,
  rule: PackRule,
) {
  const digests: string[] = [];
  for (const row of rows) {
    const fields = Object.keys(row).sort();
    const id = row[fields[key]],
      boxes = row[fields[rule.boxes]],
      units = row[fields[rule.units]];
    if (
      typeof id !== "string" ||
      !Number.isSafeInteger(boxes) ||
      !Number.isSafeInteger(units)
    )
      return false;
    digests.push(requirementDigest([id, String(boxes), String(units)]));
  }
  return requirementDigest(digests.sort()) === rule.digest;
}

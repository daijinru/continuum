import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import {
  requirementDigest,
  type Requirement,
} from "./delivery-requirements.ts";
import { jsonItemFields } from "./json-item-fields.ts";
import { readSource, type Source } from "./protected-inputs.ts";
import { requestLines } from "./request-lines.ts";
import { replenishmentCheck, type PackRule } from "./replenishment.ts";
import type { Coverage } from "./project-coverage.ts";
import { tableCalculation } from "./table-subtotals.ts";

// Both positions are in the sorted, digest-checked item keys. Source
// identifiers and their integer results stay local to this computation.
export type Adjustment = {
  key: number;
  value: number;
  pairs: [string, string][];
  selection?: Coverage;
  pack?: PackRule;
};

function linkedFields(
  request: string,
  path: string,
  rule: Extract<Requirement, { kind: "array" }>,
  label: string,
  key: string,
) {
  if (!/^[\p{Script=Han}]{2,16}$/u.test(label)) return;
  const prose = request.replace(quotedBlocks, " ").replace(quotedPassages, " ");
  if (
    /四舍五入|取整|转换|折算|换算|取绝对值|改写|替换|舍去|另按|格式化|重命名|保留小数|按比例/u.test(
      prose,
    )
  )
    return;
  const commands = [...requestLines(prose)].flatMap((r) =>
    r.commands.map((c) => c.trim()),
  );
  const index = commands.findIndex((s) => s.includes(path));
  if (
    index < 0 ||
    !/^(?:数量|金额|数值)?均为整数$/u.test(commands[index + 1] ?? "")
  )
    return;
  const declaration = /^请?(?:提交|交付)\s+(\S+?)[，,]\s*(.+)$/u.exec(
    commands[index],
  );
  if (!declaration || declaration[1] !== path) return;
  const items = jsonItemFields(declaration[2]);
  if (
    !items ||
    items.name !== rule.name ||
    requirementDigest(items.keys) !== rule.itemDigest
  )
    return;
  const identifiers = items.keys.filter((field) => field.toLowerCase() === key);
  if (identifiers.length !== 1) return;
  const fields = declaration[2]
    .split("每项只有")[1]
    ?.split(/[），]/u)[0]
    .trim()
    .split(/\s*[、和]\s*/u);
  if (!fields?.includes(identifiers[0])) return;
  const matching = fields.flatMap((field) => {
    const [name, description] = field.split(/\s+即/u);
    if (!description || !description.endsWith(label)) return [];
    const prefix = description.slice(0, -label.length);
    if (!prefix) return [name];
    // A before-action qualifier must name the requested operation.
    // Never confuse an amount before the adjustment with its result.
    const action = /^([\p{Script=Han}]{2,6})前$/u.exec(prefix)?.[1];
    const beforeFormula = prose.split("=")[0];
    return action &&
      beforeFormula.includes(action + "单") &&
      !prose.split("=")[1].split(path)[0].includes(action)
      ? [name]
      : [];
  });
  if (matching.length !== 1 || !items.keys.includes(matching[0])) return;
  const position = (label: string) => {
    const explicit = fields.filter((s) => s.endsWith(" 即" + label));
    return explicit.length === 1
      ? items.keys.indexOf(explicit[0].split(" ")[0])
      : -1;
  };
  const boxes = position("采购箱数"),
    units = position("采购件数");
  return {
    quantities:
      fields.length === 4 && boxes >= 0 && units >= 0
        ? { boxes, units }
        : undefined,
    identifier: identifiers[0],
    key: items.keys.indexOf(identifiers[0]),
    value: items.keys.indexOf(matching[0]),
  };
}

export function addAdjustmentCheck(
  root: string,
  request: string,
  sources: Source[],
  targets: { path: string; requirement?: Requirement }[],
) {
  if (sources.length !== 2 || targets.length !== 1) return;
  const { path, requirement } = targets[0];
  if (requirement?.kind !== "array" || !requirement.itemDigest) return;
  const calculation = tableCalculation(request, (name) => {
    const source = sources.find((s) => s.path === name);
    if (source) return readSource(root, source);
  });
  if (!calculation) return;
  const { input, head, rows, totals } = calculation;
  if (!input.rule || input.outputs.length !== 1 || input.outputs[0] !== path)
    return;
  const fields = linkedFields(
    request,
    path,
    requirement,
    input.label,
    input.rule.key,
  );
  if (!fields || totals.some((t) => !Number.isSafeInteger(Number(t)))) return;
  const pos = head.findIndex((s) => s.toLowerCase() === input.rule?.key);
  const pairs: Adjustment["pairs"] = rows.map((r, i) => [
    requirementDigest(r[pos]),
    requirementDigest([r[pos], String(totals[i])]),
  ]);
  const { identifier, key, value } = fields;
  const purchase = replenishmentCheck(
    request,
    calculation,
    identifier,
    requirement.name,
    pos,
    fields.quantities,
  );
  requirement.adjustment = {
    key,
    value,
    pairs,
    ...purchase,
  };
}

// A request can legitimately filter rows. Check only the identifiers
// linked to the original table, without assuming which rows must appear.
export function adjustedRowsMatch(
  rows: Record<string, unknown>[],
  rule: Adjustment,
) {
  const expected = new Map(rule.pairs);
  return rows.every((row) => {
    const fields = Object.keys(row).sort();
    const key = row[fields[rule.key]],
      value = row[fields[rule.value]];
    if (typeof key !== "string") return true;
    const pair = expected.get(requirementDigest(key));
    return (
      !pair ||
      (Number.isSafeInteger(value) &&
        pair === requirementDigest([key, String(value)]))
    );
  });
}

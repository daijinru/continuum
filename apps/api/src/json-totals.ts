// Retain a column position in the sorted, digest-checked key set. No cell
// values, expressions or labels are saved as part of this rule.
export type IntegerTotal = {
  name: string;
  index: number;
  operation: "sum" | "positive" | "negative-magnitude";
};

type Alias = { label: string; field: string };

// Only the left side identifies a label. Never interpret the expression.
export function integerAliases(command: string): Alias[] {
  return command.split("，").flatMap((part) => {
    const definition =
      /^([\p{Script=Han}]{1,24})\s+([A-Za-z_][A-Za-z0-9_]{0,63})\s*=\s*[^=]+$/u.exec(
        part.trim(),
      );
    return definition ? [{ label: definition[1], field: definition[2] }] : [];
  });
}

export function qualifiedTotal(text: string) {
  return /(?:如果|若|仅当|例外|除外|可选|视情况|允许|四舍五入|不计|不含|不包括|改为|省略|选填|无需|合计仅|合计只|只统计|仅统计|总数仅|扣除|取整|保留小数|不需要)/u.test(
    text,
  );
}

// This runs only after recognition of an exhaustive list of row keys.
// Sibling scalar fields must explicitly name their source column.
export function integerTotals(
  clause: string,
  keys: string[],
  aliases: Alias[],
  next: string,
) {
  if (!clause.startsWith("包含") || qualifiedTotal(next)) return;
  const [head, ...siblings] = clause.split("）、");
  if (!siblings.length || siblings.length > 8) return;
  const items = head.split("每项只有")[1]?.split("，")[0];
  if (!items) return;
  const labels = [...aliases];
  const integer = new Set<string>();
  for (const word of items.split(/\s*[、和]\s*/u)) {
    const [field, type] = word.trim().split(/\s+/u);
    if (!keys.includes(field)) return;
    if (type === "整数") integer.add(field);
    if (type?.startsWith("即") && /^(?:数量|金额|数值)?均为整数$/u.test(next)) {
      integer.add(field);
      labels.push({ label: type.slice(1), field });
    }
  }
  const totals: IntegerTotal[] = [];
  const seen = new Set<string>();
  for (const other of siblings) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*（([^（）]+)）?$/u.exec(
      other,
    );
    if (!match || seen.has(match[1])) return;
    const [, name, description] = match;
    seen.add(name);
    if (qualifiedTotal(description)) continue;
    const plain = /^(?:所有\s*(.+?)\s*之和|合计\s*(.+))$/u.exec(description);
    if (!plain) continue;
    let source = plain[1] ?? plain[2];
    let operation: IntegerTotal["operation"] = "sum";
    if (plain[1]?.startsWith("负") && source.endsWith("的绝对值")) {
      operation = "negative-magnitude";
      source = source.slice(1, -4).trim();
    } else if (plain[1]?.startsWith("正")) {
      operation = "positive";
      source = source.slice(1).trim();
    }
    const matches = labels.filter((a) => a.label === source);
    const key = matches.length
      ? matches.length === 1
        ? matches[0].field
        : undefined
      : source;
    if (!key || !integer.has(key)) continue;
    totals.push({ name, index: keys.indexOf(key), operation });
  }
  return totals.length ? totals : undefined;
}

// Check integer sums exactly, including cancellation of large signed values.
// A consistent total does not prove that the writer found every source row.
export function totalsMatch(
  value: Record<string, unknown>,
  rows: Record<string, unknown>[],
  totals: IntegerTotal[],
) {
  const keys = rows.length ? Object.keys(rows[0]).sort() : [];
  return totals.every(({ name, index, operation }) => {
    const reported = value[name];
    if (
      !Object.hasOwn(value, name) ||
      typeof reported !== "number" ||
      !Number.isSafeInteger(reported)
    )
      return false;
    let sum = 0n;
    for (const row of rows) {
      const amount = row[keys[index]];
      if (typeof amount !== "number" || !Number.isSafeInteger(amount))
        return false;
      if (operation === "sum") sum += BigInt(amount);
      else if (operation === "positive" && amount > 0) sum += BigInt(amount);
      else if (operation === "negative-magnitude" && amount < 0)
        sum -= BigInt(amount);
    }
    return sum === BigInt(reported);
  });
}

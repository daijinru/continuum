import { requestLines } from "./request-lines.ts";

export function integerCell(text: string) {
  if (
    /^-?(?:0|[1-9]\d{0,15})$/u.test(text) &&
    Number.isSafeInteger(Number(text))
  )
    return BigInt(text);
}

function dateOnly(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false;
  const date = new Date(text + "T00:00:00Z");
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === text
  );
}

// Require an explicit status, inclusive cut-off, key and instruction to
// sum the matching batches. Never guess among multiple amount columns.
export function adjustmentRule(prose: string, term: string) {
  if (
    prose.split("截至").length !== 2 ||
    prose.split("只计").length !== 2 ||
    prose.split("截止日").length !== 2 ||
    /不计|去重|除外|排除|例外|还可|也计|也算|也需|另外|另算|还要|减半|不算|按天|另有|另计|另加|忽略|撤销|取消|仅计|时区|不含|剔除|按比例|多次只|前提|折算|以外|并非|不按|别用|[?？]/u.test(
      prose,
    )
  )
    return;
  const commands = [...requestLines(prose)].flatMap((r) =>
    r.commands.map((s) => s.trim()),
  );
  const dates = commands.flatMap((line) => [
    ...line.matchAll(/截至\s*(\d{4}-\d\d-\d\d)\s*(?:当天结束|当日结束|为止)/gu),
  ]);
  const cutoff = dates[0]?.[1];
  if (
    !cutoff ||
    !dateOnly(cutoff) ||
    (prose.match(/\d{4}-\d{1,2}-\d{1,2}/gu)?.length ?? 0) !== 1
  )
    return;
  for (const line of commands) {
    const filter =
      /^([\p{Script=Han}]{2,12})只计\s+(?:状态为\s+)?([a-zA-Z][\w-]{0,31})\s+且\s+([a-zA-Z_][\w]{0,47})\s+不晚于截止日的(?:记录|批次)，同\s+([a-zA-Z_][\w]{0,47})\s+多(?:批|条|行)累加$/u.exec(
        line,
      );
    if (filter && term.includes(filter[1]))
      return {
        cutoff,
        state: filter[2],
        date: filter[3].toLowerCase(),
        key: filter[4].toLowerCase(),
      };
  }
}
type Rule = NonNullable<ReturnType<typeof adjustmentRule>>;

export function adjustmentValues(
  rule: Rule,
  base: string[][],
  ledger: string[][],
) {
  const [header, ...records] = ledger;
  const labels = header.map((s) => s.toLowerCase());
  const baseLabels = base[0].map((s) => s.toLowerCase());
  const key = baseLabels.indexOf(rule.key);
  const ref = labels.indexOf(rule.key);
  const date = labels.indexOf(rule.date);
  const quantity = labels.findIndex((s) => s === "qty" || s === "quantity");
  const state = labels.findIndex((s) => s === "state" || s === "status");
  const positions = new Set([ref, date, quantity, state]);
  if (
    labels.length !== 4 ||
    positions.size !== 4 ||
    positions.has(-1) ||
    key === -1 ||
    new Set(baseLabels).size !== baseLabels.length
  )
    return;
  const totals = new Map<string, bigint>();
  for (const row of base.slice(1)) {
    const id = row[key];
    if (!/^[a-zA-Z0-9][\w.-]{0,63}$/u.test(id) || totals.has(id)) return;
    totals.set(id, 0n);
  }
  for (const row of records) {
    const id = row[ref];
    const delta = integerCell(row[quantity]);
    const sum = totals.get(id);
    if (
      sum === undefined ||
      delta === undefined ||
      !dateOnly(row[date]) ||
      !/^[a-zA-Z][\w-]{0,31}$/u.test(row[state])
    )
      return;
    if (row[state] === rule.state && row[date] <= rule.cutoff)
      totals.set(id, sum + delta);
  }
  return [...totals.values()];
}

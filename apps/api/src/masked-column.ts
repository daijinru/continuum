import { requestedOutputs } from "./delivery-requests.ts";
import { requestLines } from "./request-lines.ts";

// Keep positions and counts only. No identifier, sample row or header text
// belongs in the delivery baseline or the repair receipt.
export type MaskedColumn = {
  columns: number;
  index: number;
  stars: number;
  visible: number;
};
function count(text: string) {
  return Number(text) || "一二三四五六七八九".indexOf(text) + 1;
}

export function maskedColumn(
  prose: string,
  path: string,
): MaskedColumn | undefined {
  if (
    !/\.txt$/iu.test(path) ||
    !prose.includes("星号") ||
    prose.length > 16_384
  )
    return;
  const outputs = requestedOutputs(prose);
  if (outputs.length !== 1 || outputs[0] !== path) return;
  // Bind the rule only to a single explicit, headerless pipe layout. Do
  // not transfer a sample or an unrelated masking instruction to the file.
  if (
    /[?？]|示例|例如|假设|如果|若|除外|可选|改为|改成|例外|明文|不脱敏|取消|无需脱敏|不需要脱敏|先别执行|仅讨论/u.test(
      prose,
    ) ||
    prose.split("星号").length !== 2 ||
    prose.split("每行").length !== 2
  )
    return;
  for (const { commands } of requestLines(prose)) {
    const parts = commands.map((c) => c.trim());
    const start = parts.findIndex((c) => requestedOutputs(c).includes(path));
    if (start < 0) continue;
    for (let i = start + 1; i < parts.length - 1; i++) {
      const mask =
        /^([\p{Script=Han}]{1,10}(?:编号|号码|号|编码))(?:仅|只)(?:展示|显示|保留)(?:末|后)([1-9一二三四五六七八九])位，前面(?:统一)?加([1-9一二三四五六七八九])个星号(?:，不得输出[^，。]{1,48})?$/u.exec(
          parts[i],
        );
      const layout =
        /^每行(?:严格)?按「([^「」]{1,256})」排列(?:，竖线两侧各一个半角空格)?，不加标题$/u.exec(
          parts[i + 1],
        );
      if (!mask || !layout) continue;
      const columns = layout[1].split("|").map((s) => s.trim());
      const index = columns.indexOf("脱敏" + mask[1]);
      if (
        prose.split(mask[1]).length !== 3 ||
        index < 0 ||
        columns.length < 2 ||
        columns.length > 16 ||
        new Set(columns).size !== columns.length ||
        columns.some((c) => !/^[_\p{L}][\p{L}\d_-]{0,31}$/u.test(c)) ||
        columns.some(
          (c, n) => n !== index && (c.includes(mask[1]) || c.includes("脱敏")),
        )
      )
        return;
      return {
        columns: columns.length,
        index,
        stars: count(mask[3]),
        visible: count(mask[2]),
      };
    }
  }
}

export function maskMatches(text: string, rule: MaskedColumn) {
  const prefix = "*".repeat(rule.stars);
  for (const line of text.split(/\r\n?|\n/u)) {
    if (!line.trim()) continue;
    const columns = line.split("|", rule.columns + 1);
    if (columns.length !== rule.columns) return false;
    const value = columns[rule.index].trim();
    const suffix = value.slice(prefix.length);
    if (
      !value.startsWith(prefix) ||
      !/^[\p{L}\p{N}]+$/u.test(suffix) ||
      [...suffix].length !== rule.visible
    )
      return false;
  }
  return true;
}

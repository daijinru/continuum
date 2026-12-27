import { readTable } from "../../../packages/contracts/src/table-data.ts";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import {
  requirementDigest,
  type Requirement,
} from "./delivery-requirements.ts";
import { readSource, type Source } from "./protected-inputs.ts";
import { requestLines } from "./request-lines.ts";

export type Coverage = { field: string; digest: string; count: number };

// Only an explicit, unqualified request for all entities. Do not apply the
// internal report's scope to a filtered list supplied alongside it.
function allIdentifiers(commands: string[], path: string, array: string) {
  const at = commands.findIndex((c) => c.includes(path));
  if (at < 0 || commands.some((c, i) => i !== at && c.includes(path))) return;
  const declaration =
    /^请?另?(?:提交|交付)\s+(\S+?)[，,]\s*(?:只有|仅含)\s+(\w+)\s*数组，按\s+([a-zA-Z_][a-zA-Z_0-9]{0,63})\s*(?:字典序)?升序列全([\p{Script=Han}]{1,10})$/u.exec(
      commands[at],
    );
  if (!declaration || declaration[1] !== path || declaration[2] !== array)
    return;
  const [, , , field, entity] = declaration;
  // “列全营业门店” is still a subset. Only recognize bare entity nouns,
  // never infer scope by stripping adjectives from an arbitrary phrase.
  if (
    !/^(?:门店|批次|主题|名额|订单|条目|用户|客户|商品|产品|设备|记录|员工|账户|工单|项目|编号)$/u.test(
      entity,
    )
  )
    return;
  const qualified =
    /只列|仅列|只处理|只考虑|仅处理|只保留|仅保留|筛选|跳过|排除|忽略|除外|不列|省略|去重|删去|不计|无需|合并|改为|可选|不含|另外增加/u;
  for (const part of commands.slice(0, at)) {
    if (
      part.split(/[，,]/u).some((c) => c.includes(entity) && qualified.test(c))
    )
      return;
  }
  const items = commands[at + 1] ?? "";
  if (/^每项只有\s+(\w+)\s*[、和]/u.exec(items)?.[1] !== field) return;
  for (const part of commands.slice(at + 1)) {
    if (/^请?另?(?:提交|交付)\s+/u.test(part)) break;
    if (qualified.test(part)) return;
  }
  return field;
}

const identifier = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u;

export function identifierCoverage(
  field: string,
  ids: string[],
): Coverage | undefined {
  if (
    ids.some((id) => !identifier.test(id)) ||
    new Set(ids).size !== ids.length
  )
    return;
  return {
    field: requirementDigest(field),
    digest: requirementDigest(ids.sort()),
    count: ids.length,
  };
}

export function addCoverageCheck(
  root: string,
  request: string,
  sources: Source[],
  targets: { path: string; requirement?: Requirement }[],
) {
  const prose = request
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, " ")
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  if (/[?？]|仅讨论|示例|假设|先别执行/u.test(prose)) return;
  const commands = [...requestLines(prose)].flatMap((l) =>
    l.commands.map((s) => s.trim()).filter(Boolean),
  );
  for (const { path, requirement: rule } of targets) {
    if (rule?.kind !== "array" || !rule.exclusive) continue;
    const field = allIdentifiers(commands, path, rule.name);
    if (!field) continue;
    const candidates = sources.filter(
      (s) => s.path.toLowerCase() === (rule.name + ".csv").toLowerCase(),
    );
    if (candidates.length !== 1 || candidates[0].path !== rule.name + ".csv")
      continue;
    const text = readSource(root, candidates[0]);
    if (!text || Buffer.byteLength(text) > 16384) continue;
    const rows = readTable(text, ",");
    if (!rows || rows.length < 2 || rows.length > 201) continue;
    const [header, ...data] = rows;
    if (
      header[0] !== field ||
      header.length > 32 ||
      new Set(header.map((s) => s.trim().toLowerCase())).size !== header.length
    )
      continue;
    const ids = data.map((r) => r[0]);
    const coverage = identifierCoverage(field, ids);
    if (coverage) rule.coverage = coverage;
  }
}

// Compare the whole sorted list, preserving duplicate entries. Resolving the
// field once avoids keeping a raw column name or hashing every key in every row.
export function coverageMatches(rows: unknown[], rule: Coverage) {
  if (rows.length !== rule.count) return false;
  if (!rows.length) return requirementDigest([]) === rule.digest;
  const first = rows[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) return false;
  const keys = Object.keys(first);
  const key = keys.find(
    (k) => k.length <= 64 && requirementDigest(k) === rule.field,
  );
  if (!key) return false;
  const ids: string[] = [];
  for (const row of rows) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      !Object.hasOwn(row, key)
    )
      return false;
    const value = (row as Record<string, unknown>)[key];
    if (typeof value !== "string" || !identifier.test(value)) return false;
    ids.push(value);
  }
  return requirementDigest(ids.sort()) === rule.digest;
}

import { createHash } from "node:crypto";
import { quotedBlocks, quotedPassages } from "./assignment-text.ts";
import { requestLines, uncertainRequest } from "./request-lines.ts";
import { readVersion } from "./delivery-format.ts";
import { inspectProduct, productPath } from "./work-products.ts";
import type { DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";

export type InputCheck = NonNullable<DeliveryCheck["protectedInputs"]>;
export type Source = { path: string; version?: string; digest?: string };

// “核实各产品是否支持离线编辑” asks for a finding. A question about
// opening the source, or about whether to act, remains ineligible.
function businessClaim(command: string) {
  if (
    command.length > 600 ||
    uncertainRequest.test(command.replace(/是否|能否/u, "")) ||
    /吗|么|能不能|如果|建议|等我|授权|权限|允许|同意|确认后|读写|打开|访问|读取|使用|删除|你|我|助手|机器人|\bbot\b/iu.test(
      command,
    )
  )
    return false;
  const phrase =
    /^(.{1,480}?)(?:，|\s)\s*(?:核实|检查|验证|核对|判断)([\p{L}\p{N}\s.-]{1,90})(是否|能否)([\p{L}\p{N}\s.-]{1,82})$/u.exec(
      command,
    );
  if (!phrase || !phrase[2].trim()) return false;
  const [, sources, subject, question, predicate] = phrase;
  if (question === "是否") {
    if (
      !/^(?:符合|满足|支持|一致|有效|完整|达标|超时|逾期|正确|重复|超出)/u.test(
        predicate,
      )
    )
      return false;
  } else {
    // “能否” can instead ask the assistant for permission or action.
    // Require both an explicit business subject and an eligibility decision.
    if (
      !/(?:门店|网点|商户|供应商|渠道|订单|商品|产品|批次|仓库|车辆|会员|申请人|候选人)$/u.test(
        subject.trim(),
      ) ||
      !/^(?:(?:展示|陈列|上架)(?:新品|样品|商品|产品|展品)|参加(?:投标|竞标|展会|活动)|上架|入库|出库|发货|履约|入选|参展)$/u.test(
        predicate.trim(),
      ) ||
      /文件|原文|原件|发送|通知|提交|执行|确认|批准|操作|目录|系统|账号|账户/u.test(
        subject,
      )
    )
      return false;
  }
  const names = sources.trim().split(/\s+和\s+|、/u);
  return (
    names.length <= 8 &&
    names.every((name) =>
      /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,115}\.(?:[ct]sv|txt|md|markdown|json)$/iu.test(
        name.trim(),
      ),
    )
  );
}

// In “A 的单价和 B 的费率” and “A 的工单分配给 B 的技师”, both
// files describe inputs. Require adjacent names with a role on each side.
// A destination, a mention in another clause or an instruction cannot join.
function joinedSource(between: string, tail: string) {
  return (
    /^\s+(?:中)?的[\p{Script=Han}]{1,12}(?:和|与|分配给|指派给)$/u.test(
      between,
    ) &&
    /^\s+(?:中)?的[\p{Script=Han}]{1,24}/u.test(tail) &&
    !/发送|通知|发给|转交|交付|提交|上传|下载|点击|链接|删除|另存|输出|生成|修改|覆盖|写入|保存|替换|附上|不要|跳过|忽略|无关|除外|示例|授权|确认|能否|是否|权限/u.test(
      between + tail,
    )
  );
}

// A request to retain other files is not consent to enumerate a directory.
// Accept only explicit input clauses with plain project-root document names.
export function protectedNames(
  request: string,
  outputs: string[],
  purpose: "integrity" | "planning" = "integrity",
) {
  const prose = request
    .replace(quotedBlocks, " ")
    .replace(quotedPassages, " ")
    .replace(/^@[\p{L}\p{N}_-]+\s+/u, "");
  const commands = [...requestLines(prose)].flatMap((l) =>
    l.commands.flatMap((line) => line.split(/\.\s+/u)),
  );
  if (
    !commands.some((c) =>
      /(?:^|[，,]\s*)(?:请)?(?:保留(?:其他文件|原件|源文件|原文件|输入文件)原样|保持(?:其他文件|原件|源文件|原文件|输入文件)不变|不要修改(?:原件|源文件|原文件|输入文件)|(?:keep|leave) (?:all )?(?:other files|(?:the )?(?:source|input|original) files?) unchanged)[.\s]*$/iu.test(
        c.trim(),
      ),
    ) ||
    /(?:不要|不必|无需|禁止|请勿|别|不(?:得|许|能|用))(?:再|实际|直接|自行)?(?:读|打开|访问|使用|用|处理)|\b(?:don't|do not|never) (?:read|open|use)\b/iu.test(
      prose,
    )
  )
    return [];
  const names = new Set<string>();
  const excluded = new Set(
    outputs.map((name) => name.replace(/^\.\//, "").normalize().toLowerCase()),
  );
  for (const command of commands) {
    const line = command.trim();
    const directive =
      /^(?:请?(?:仅)?(?:根据|基于|按|使用|用|核对|检查|读取|分析|把|将)|(?:please )?(?:use|read|analy[sz]e|using|from))\s+/iu.exec(
        line,
      );
    if (!directive) continue;
    const sourceClause = line.slice(directive[0].length);
    if (
      uncertainRequest.test(command) &&
      (!outputs.length || !businessClaim(sourceClause))
    )
      continue;
    const first = sourceClause.split(/[，,]/u)[0];
    const pattern =
      /(?:^|\s|、)([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,115}\.(?:[ct]sv|txt|md|markdown|json))(?=\s|、|\.$|$)/giu;
    let previousEnd = 0;
    for (const part of first.matchAll(pattern)) {
      const name = part[1];
      const end = part.index + part[0].length;
      if (part.index) {
        if (!previousEnd) continue;
        const between = first.slice(previousEnd, part.index).trimEnd();
        const listed =
          part[0].startsWith("、") ||
          /(?: 和| and|应用到|合并到)$/iu.test(between);
        if (
          !listed &&
          (purpose !== "integrity" ||
            !outputs.length ||
            !joinedSource(between, first.slice(end)))
        )
          continue;
      }
      if (
        excluded.has(name.normalize().toLowerCase()) ||
        !productPath(".", name) ||
        /(?:secrets?|token|credentials?|password|private[_.-]?key)/iu.test(name)
      )
        continue;
      previousEnd = end;
      names.add(name);
      if (names.size > 8) return [];
    }
  }
  return [...names];
}

export function captureInput(root: string, path: string): Source {
  const file = inspectProduct(root, path, true);
  if (file.state !== "available" || !file.version || file.bytes > 256 * 1024)
    return { path };
  const data = readVersion(root, path, file.bytes, file.version);
  return data
    ? {
        path,
        version: file.version,
        digest: createHash("sha256").update(data).digest("hex"),
      }
    : { path };
}

export function readSource(root: string, source: Source) {
  if (!source.version || !source.digest) return;
  const file = inspectProduct(root, source.path, true);
  if (
    file.state !== "available" ||
    file.version !== source.version ||
    file.bytes > 64 * 1024
  )
    return;
  const bytes = readVersion(root, source.path, file.bytes, source.version);
  if (
    !bytes ||
    createHash("sha256").update(bytes).digest("hex") !== source.digest
  )
    return;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return;
  }
}

export function compareInputs(
  root: string | undefined,
  sources: Source[],
  prior: InputCheck[] = [],
): InputCheck {
  const states = new Set<InputCheck["state"]>(prior.map((p) => p.state));
  for (const input of sources) {
    if (!root || !input.digest) {
      states.add("unavailable");
      continue;
    }
    const current = captureInput(root, input.path);
    if (!current.digest) states.add("unavailable");
    else if (
      current.version !== input.version ||
      current.digest !== input.digest
    )
      states.add("changed");
  }
  return {
    count: sources.length,
    state: states.has("changed")
      ? "changed"
      : states.has("unavailable")
        ? "unavailable"
        : "unchanged",
  };
}

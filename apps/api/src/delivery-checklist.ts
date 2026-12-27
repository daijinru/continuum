import type { Requirement } from "./delivery-requirements.ts";
import { defective, deliveryFormat, type Defect } from "./delivery-format.ts";
import { inspectProduct } from "./work-products.ts";

const issue: Record<Defect, string> = {
  "bad-json": "JSON 语法错误",
  "bad-table": "表格结构不一致",
  "bad-text": "文本编码异常",
  blank: "空白文本",
  "extra-blank": "多余空行",
  "wrong-heading": "首行不符",
  "wrong-header": "列名或列顺序不符",
  "wrong-array": "数组名、类型或顶层字段不符",
  "wrong-mask": "指定列的编号脱敏格式不符",
  "wrong-clauses": "条款遗漏、重复或与批准后的文字不符",
  "wrong-position": "条款插入位置不符",
  "wrong-pack": "采购箱数或件数与原表不符",
  "wrong-selection": "应采购的编号有遗漏、重复或多余项",
  "wrong-coverage": "编号遗漏、重复或与原表不符",
  "wrong-adjustment": "调整后数值与原表不符",
  "wrong-total": "明细与合计不符",
  "wrong-fields": "明细字段不符",
  "wrong-order": "明细顺序不符",
};

export function checklistRule(rule: Requirement) {
  if (rule.kind === "report")
    return (
      (rule.requiredKeys
        ? "顶层须包含全部指定字段，允许增加其他字段，指定数组须为数组"
        : "顶层字段必须与要求完全一致，指定数组须为数组") +
      (rule.pairedIntegerAt != null
        ? "，两个数组的元素都是字符串，另一字段为整数"
        : "") +
      (rule.items ? "，每项必须包含且仅包含全部指定字段" : "")
    );
  if (rule.kind === "header") return "逐列核对用户指定的列名和顺序";
  if (rule.kind === "text")
    return [
      rule.digest && "首行逐字一致",
      rule.compact && "行间不留空行",
      rule.mask &&
        `逐行核对第${rule.mask.index + 1}列的编号脱敏格式和原件末位，回复中不要抄录编号`,
      rule.clauses &&
        "逐条核对已批准的改动，检查条款是否齐全、文字和标点是否一致",
      rule.pairs && "核对插入位置、相邻条款和最终编号",
    ]
      .filter(Boolean)
      .join("，");
  return (
    (rule.exclusive ? "顶层仅含数组 " : "顶层包含数组 ") +
    rule.name +
    (rule.coverage ? "，核对原表中的每个编号是否恰好出现一次" : "") +
    (rule.adjustment
      ? "，按相同编号核对符合状态和截止日的批次，重算调整后数值"
      : "") +
    (rule.adjustment?.selection
      ? "，回读交付文件，将调整后低于安全库存的编号与采购明细逐一比对，每个应采购编号恰好出现一次"
      : "") +
    (rule.adjustment?.pack ? "，按缺口和每箱件数重算最少箱数和采购件数" : "") +
    (rule.totals ? "，逐项阅读明细并重算指定的整数合计" : "") +
    (rule.itemDigest ? "，每项必须包含且仅包含全部指定字段" : "") +
    (rule.ascending ? "，按 " + rule.ascending + " 字典序升序" : "")
  );
}

// Never interpret a missing observation as a match. A reviewer needs to
// examine the actual file independently even when no discrepancy is found.
export function pinnedFinding(
  root: string,
  target: {
    path: string;
    invalid?: boolean;
    stamp?: string;
    requirement?: Requirement;
  },
  version: string | null,
) {
  const unknown = "无法核实交接版本，请检查文件";
  if (!version || target.invalid || !target.stamp) return unknown;
  const file = inspectProduct(root, target.path, true);
  if (file.state !== "available" || file.version !== version) return unknown;
  if (file.stamp === target.stamp) return "发现文件未更新";
  const format = deliveryFormat(
    root,
    target.path,
    file.bytes,
    version,
    target.requirement,
  );
  if (!format) return unknown;
  if (format !== "schedule" && defective(format)) return "发现" + issue[format];
}

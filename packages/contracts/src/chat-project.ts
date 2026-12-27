// The composer uses neutral send wording while the service interprets timing.
// A matching phrase alone never authorizes saving a preference.
const memoryCue =
  /记住|记下|记得|默认|以后|今后|下次|往后|将来|每次|\b(?:remember|default|always|henceforth|next time|going forward|from now on|in the future|future (?:runs|tasks|assignments|investigations))\b/iu;

// Local ordering and per-event arithmetic can look like future preferences.
// Remove only these occurrences, and only for explicit file work. A separate
// instruction in the same message still needs the original memory decision.
const fileWork =
  /(?:交付|提交|修改|修复|调整|替换)[^。；\n]{0,60}[\p{L}\p{N}_-]\.(?:[ct]sv|json|md|txt|[cm]?[jt]sx?|py|go|rs|java)\b/iu;
const projectChoice =
  /项目|文件夹|工作区|改用|都用|都在|用这里|切换|选中|选择这个|这个目录|该目录|\b(?:project|workspace|folder)\b/iu;

export function mayRequestProjectDefault(text: string) {
  if (!memoryCue.test(text)) return false;
  if (!fileWork.test(text) || projectChoice.test(text)) return true;
  const other = text
    .replace(/(?:按顺序|依次|顺次|逐个|逐一)往后排(?=[，。；,;\n]|$)/gu, "")
    .replace(
      /每次(?:会话|交易|支付|调用|结算|充值|请求|通话|连接)(?:先)?(?:减去|扣除|收取|扣减|加收|计入)/gu,
      "",
    );
  return memoryCue.test(other);
}

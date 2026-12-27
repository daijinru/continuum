// Only an exhaustive list bound to a named array is a row contract. Leave
// optional, nested, conditional or conflicting descriptions to the reviewer.
const ambiguous =
  /(?:若|如果|假如|可以|可选|允许|建议|或者|示例|举例|例如|省略|仅当|视情况|可加|可含|可有|另加|还要|额外|改为|除外|除非|有时|必要时|按需|不含|选填|等字段|可缺|可空缺|可不|另含|另有)/u;

function itemList(description: string) {
  const direct =
    /^数组，\s*(?:按\s+[a-zA-Z_][a-zA-Z0-9_]{0,63}\s+字典序升序(?:排列|列出[^，（）]{1,64})?，\s*)?每项只有\s+(.+)$/u.exec(
      description,
    );
  if (direct) return direct[1];

  // A sibling field after the closing parenthesis belongs to the top level.
  const wrapped =
    /^（(?:对象数组|(?:只列[^，（）]{1,64}，)?按[^，（）]{1,80}|仅列[^，（）]{1,64})，\s*每项只有\s+([^（）]+)）(?:、\s*[a-zA-Z_][a-zA-Z0-9_]{0,63}\s*（[^（）]{1,120}）)*$/u.exec(
      description,
    );
  return wrapped?.[1];
}

export function conflictingItemFields(text: string) {
  return ambiguous.test(text) || /每项|补充字段|字段改|另外|再加/u.test(text);
}

export function jsonItemFields(clause: string) {
  if (
    clause.length > 1024 ||
    clause.split("每项").length !== 2 ||
    ambiguous.test(clause)
  )
    return;
  const declaration =
    /^(只有|仅含|包含)\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s*(.+)$/u.exec(clause);
  if (!declaration) return;
  const list = itemList(declaration[3]);
  if (!list) return;

  const parts = list
    .replace(/（[^，、（）]{1,64}）(?=、|和|，|$)/gu, "")
    .split("，");
  const items = parts.shift()!;
  if (
    parts.length &&
    !/^(?:(?:[\p{Script=Han}]{0,12})均为(?:整数|字符串|数字)(?:，时间用[^，]{1,64})?|按[^，]{1,64}(?:升序|降序)(?:排列|，同值按[^，]{1,64}升序)?)$/u.test(
      parts.join("，"),
    )
  )
    return;
  const fields = items.split(/\s*[、和]\s*/u);
  if (fields.length < 2 || fields.length > 16) return;
  const keys: string[] = [];
  for (const field of fields) {
    const key =
      /^([a-zA-Z_][a-zA-Z0-9_]{0,63})(?:\s+(?:字符串|整数|数字|两个字符串|即[\p{Script=Han}]{1,48}))?$/u.exec(
        field,
      )?.[1];
    if (!key || keys.includes(key)) return;
    keys.push(key);
  }
  return {
    name: declaration[2],
    exclusive: declaration[1] !== "包含",
    keys: keys.sort(),
  };
}

// Descriptions can contain their own comma-separated row fields. Split
// only after a closing parenthesis and reject nesting or incomplete lists.
export function jsonReportFields(clause: string) {
  if (
    clause.length > 1024 ||
    ambiguous.test(clause) ||
    /非数组|不是数组|可省|是否|按需|不一定|…|[()]/u.test(clause)
  )
    return;
  const list = clause.replace(/^(?:只有|仅含)\s+/u, "");
  if (list === clause) return;
  const parts = list
    .replace(
      /，(?:各|两个|全部)?数组(?:均|都)?按字典序(?:升序|降序)(?:排列)?$/u,
      "",
    )
    .split(/(?<=）)\s*[、和]\s*/u);
  if (parts.length < 2 || parts.length > 16) return;
  const keys: string[] = [];
  const arrays = new Set<string>();
  for (const part of parts) {
    const match =
      /^([A-Za-z_][A-Za-z_0-9]{0,63})\s*（([^（）]{1,240})）$/u.exec(part);
    if (!match || !match[2].trim() || keys.includes(match[1])) return;
    keys.push(match[1]);
    const first = match[2].split("，", 1)[0].trim();
    if (/(?:^|的|字符串|对象|明细|整数|数字)数组$/u.test(first)) arrays.add(match[1]);
  }
  if (!arrays.size) return;
  keys.sort();
  return {
    keys,
    arrays: keys.flatMap((key, i) => (arrays.has(key) ? [i] : [])),
  };
}

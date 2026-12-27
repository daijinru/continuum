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
  const keys = itemKeys(items);
  if (keys)
    return { name: declaration[2], exclusive: declaration[1] !== "包含", keys };
}

function itemKeys(items: string) {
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
  return keys.sort();
}

// A separate sentence can name a required array without declaring every
// sibling. Ordering and date hints must not become additional field names.
export function adjacentItemFields(sentence: string) {
  if (
    sentence.length > 1024 ||
    ambiguous.test(sentence) ||
    /或|不必|省去|不要求|另增|改成|还可|增加字段|每项.*每项/u.test(sentence)
  )
    return;
  const match =
    /^([a-zA-Z_][a-zA-Z0-9_]{0,63})\s+数组(?:按\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s+升序，|，?)\s*每项只有\s+(.+)$/u.exec(
      sentence,
    );
  if (!match) return;
  const [, name, order, list] = match;
  const clean = list.replace(/（[^（）、]{1,120}）(?=、|和|，|$)/gu, "");
  const parts =
    /^([^，]+)(?:，(?:日期用 YYYY-MM-DD|按\s+([a-zA-Z_][a-zA-Z0-9_]{0,63})\s+字典序升序))?$/u.exec(
      clean,
    );
  if (!parts || (order && parts[2])) return;
  const keys = itemKeys(parts[1]);
  const sort = order ?? parts[2];
  if (keys && (!sort || keys.includes(sort))) return { name, keys };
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
  const inclusive = /^包含\s/u.test(clause);
  if (
    inclusive &&
    /每项|改成|可不|不填|可缺|为空时|可留空|任选|等字段/u.test(clause)
  )
    return;
  const list = clause.replace(/^(?:只有|仅含|包含)\s+/u, "");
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
    if (/(?:^|的|字符串|对象|明细|整数|数字)数组$/u.test(first))
      arrays.add(match[1]);
  }
  if (!arrays.size) return;
  // Keep array-led reports on their existing row, order and total checks.
  if (inclusive && (arrays.size !== 1 || !arrays.has(keys[keys.length - 1])))
    return;
  keys.sort();
  return {
    keys,
    arrays: keys.flatMap((key, i) => (arrays.has(key) ? [i] : [])),
  };
}

// Two explicitly named string arrays share one type description. Bind the
// integer to the remaining key, never to the order used in the submitted file.
export function pairedReportFields(clause: string) {
  if (
    clause.length > 1024 ||
    ambiguous.test(clause) ||
    /非|不是|不一定|空值|改成|可省|可缺|可用|可为|任选|字段|两个[^（）]{0,12}[和及与][^（）]{0,12}字符串数组|数组.*数组|不填|没有时|默认为空/u.test(
      clause,
    )
  )
    return;
  const found =
    /^(?:只有|仅含)\s+([A-Za-z_][A-Za-z_0-9]{0,63})\s*、\s*([A-Za-z_][A-Za-z_0-9]{0,63})\s+两个[\p{Script=Han}]{0,12}字符串数组(?:（分别[^（）]{1,120}）)?\s*和\s*([A-Za-z_][A-Za-z_0-9]{0,63})\s*（(?:[^，、（）]{1,64}，)?整数）$/u.exec(
      clause,
    );
  if (!found || new Set(found.slice(1)).size !== 3) return;
  const keys = found.slice(1).sort();
  const integerAt = keys.indexOf(found[3]);
  return { keys, integerAt, arrays: [0, 1, 2].filter((i) => i !== integerAt) };
}

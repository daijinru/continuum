import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { requestedOutputs } from "../apps/api/src/delivery-requests.ts";
import { deliveryFormat } from "../apps/api/src/delivery-format.ts";
import { outputRequirement } from "../apps/api/src/delivery-requirements.ts";
import { inspectProduct } from "../apps/api/src/work-products.ts";

// Exercise the same version-pinned file read for both controls and mutations.
// A missing parser rule must not accidentally count as accepting a valid file.
function inspect(t: TestContext, path: string, request: string) {
  const root = mkdtempSync(join(tmpdir(), "ct-requirements-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rule = outputRequirement(request, path);
  assert.ok(rule, request);
  return (text: string, expected: string) => {
    writeFileSync(join(root, path), text);
    const file = inspectProduct(root, path, true);
    assert.ok(file.state === "available" && file.version);
    assert.equal(
      deliveryFormat(root, path, file.bytes, file.version, rule),
      expected,
      text,
    );
  };
}

const both =
  "交付两份文件。release.md 首行为「# 更新说明」。audit.json 只有 changes 数组。";

test("table headers reject 20 valid-table mutations and accept 15 controls", (t) => {
  for (const [path, clause, a, b, c] of [
    ["rows.csv", "首行严格为", "a", "b", "c"],
    ["travel.csv", "表头为", "city", "total", "tax"],
    ["users.csv", "首行严格为", "id", "team", "name"],
    ["sites.tsv", "表头为", "region", "site", "count"],
    ["orders.tsv", "首行严格为", "order", "sku", "qty"],
  ]) {
    const sep = path.endsWith(".tsv") ? "\t" : ",";
    const header = [a, b, c];
    const check = inspect(
      t,
      path,
      `交付 ${path}，${clause} ${header.join(sep)}。`,
    );
    const table = (keys: string[]) =>
      keys.join(sep) + "\r\n" + keys.map(() => "1").join(sep);
    check(table(header), "table");
    check("\ufeff" + table(header), "table");
    check(table(header.map((k) => '"' + k + '"')), "table");
    for (const changed of [
      [b, a, c],
      [a, b],
      [a, b, c, "extra"],
      [a, "other", c],
    ])
      check(table(changed), "wrong-header");
  }
});

test("first lines reject 20 valid-text mutations and accept 15 controls", (t) => {
  for (const [path, title] of [
    ["release.md", "# 更新说明"],
    ["weekly.md", "# 团队周报"],
    ["log.txt", "巡检记录"],
    ["brief.md", "## 会议摘要"],
    ["todo.txt", "待办事项"],
  ]) {
    const check = inspect(
      t,
      path,
      path === "release.md" ? both : `交付 ${path}，首行为「${title}」。`,
    );
    check(title, "text");
    check(title + "\n正文", "text");
    check("\ufeff" + title + "\r\n正文", "text");
    for (const changed of [
      "正文",
      title + "草稿",
      "旧" + title,
      "摘要\n" + title,
    ])
      check(changed, "wrong-heading");
  }
});

test("exclusive arrays reject 30 valid-JSON mutations and accept 15 controls", (t) => {
  for (const [path, field, request] of [
    ["audit.json", "changes", both],
    ["result.json", "items", "提交 result.json，只有 items 数组。"],
    ["cart.json", "products", "交付 cart.json，仅含 products 数组。"],
    ["log.json", "events", "另交付 log.json，只有 events 数组。"],
    ["todo.json", "tasks", "提交 todo.json，仅含 tasks 数组。"],
  ]) {
    const check = inspect(t, path, request);
    const array = { [field]: [] };
    check(JSON.stringify(array), "json");
    check(JSON.stringify({ [field]: [{ other: 1 }, 2] }), "json");
    check("\ufeff" + JSON.stringify(array, null, 2), "json");
    for (const changed of [
      [],
      { other: [] },
      { [field]: null },
      { [field]: "[]" },
      { [field]: {} },
      { ...array, extra: 0 },
    ])
      check(JSON.stringify(changed), "wrong-array");
  }
});

test("inclusive arrays reject two missing or mistyped fields and accept two controls", (t) => {
  const check = inspect(t, "fees.json", "交付 fees.json，包含 fees 数组。");
  check('{"fees":[]}', "json");
  check('{"total":1,"fees":[1]}', "json");
  check('{"meta":{"fees":[]}}', "wrong-array");
  check('{"fees":false}', "wrong-array");
});

test("examples, conflicting directions and unrelated documents grant no rule", () => {
  for (const [path, request] of [
    ["rows.csv", "不要交付 rows.csv，表头为 a,b,c。"],
    ["rows.csv", "交付 rows.csv，表头为 a,b,c 可以吗？"],
    ["rows.csv", "示例：\n交付 rows.csv，首行严格为 a,b,c。"],
    ["rows.csv", "交付 rows.csv，表头为 a,b,c。交付 rows.csv，表头为 a,c,b。"],
    ["rows.csv", "交付 other.csv，表头为 a,b,c。"],
    ["rows.csv", "交付 rows.csv 或 other.csv，表头为 a,b,c。"],
    ["release.md", "引用：\n交付 release.md，首行为「# 草稿」。"],
    ["release.md", "交付 release.md，首行为「# 草稿」或「# 报告」。"],
    ["release.md", "> 交付 release.md，首行为「# 草稿」。"],
    ["release.md", "交付两份文件。release.md 首行为「# 草稿」。"],
    ["audit.json", "~~~\n提交 audit.json，只有 items 数组。\n~~~"],
    ["audit.json", "“提交 audit.json，只有 items 数组。”"],
    [
      "audit.json",
      "交付 audit.json，只有 items 数组。交付 audit.json，只有 notes 数组。",
    ],
    ["audit.json", "交付 audit.json，包含 items 或 notes 数组。"],
    ["other.json", both],
  ])
    assert.equal(outputRequirement(request, path), undefined, request);
});

test("no blank lines applies to the named text only and accepts ordinary final newlines", (t) => {
  const request =
    "交付两份文件。news.md 首行为「# 本周消息」，按更新顺序排列。每条内容占一行，行与行之间不留空行。review.json 只有 pending 数组。";
  const check = inspect(t, "news.md", request);
  for (const br of ["\n", "\r\n"]) {
    check("# 本周消息" + br + "- 正文" + br, "text");
    check("# 本周消息" + br + br + "- 正文" + br, "extra-blank");
    check("# 本周消息" + br + "  " + br + "- 正文", "extra-blank");
  }
  const plain = inspect(
    t,
    "terms.txt",
    "交付 terms.txt，每条独占一行，不加空行。另交付 index.json，只有 rows 数组。",
  );
  plain("1. a\n2. b", "text");
  plain("1. a\n\n2. b", "extra-blank");
  const loose = inspect(
    t,
    "news.md",
    "交付 news.md，首行为「# 今日消息」。另交付 memo.md，不留空行。",
  );
  loose("# 今日消息\n\n正文", "text");
  assert.equal(
    outputRequirement("交付 rows.txt，示例「不留空行」。", "rows.txt"),
    undefined,
  );
  assert.equal(
    outputRequirement("“说明。交付 x.json，只有 rows 数组。”", "x.json"),
    undefined,
  );
});

const rowExamples: [string, Record<string, unknown>, string, string?][] = [
  [
    "differences",
    { invoice: "INV1", delta: -5 },
    "提交 result.json，包含 differences（对象数组，每项只有 invoice 字符串和 delta 整数，按差额绝对值降序，同值按发票号字典序升序）、shortfall（所有负差额的绝对值之和）、excess（所有正差额之和）。",
  ],
  [
    "lines",
    { sku: "P1", balance: 1, boxes: 2, units: 8 },
    "提交 result.json，包含 lines（只列需要采购的 SKU，按 sku 字典序升序，每项只有 sku、balance 即补货前预计结余、boxes 即采购箱数、units 即采购件数）、totalUnits（合计采购件数）。数量均为整数。",
    "sku",
  ],
  [
    "channels",
    { channel: "web", visitors: 10, signups: 8, payers: 2 },
    "提交 result.json，包含 channels 数组，按 channel 字典序升序列出有首访用户的渠道，每项只有 channel、visitors（首访人数）、signups（有效注册人数）、payers（有效付款人数），人数均为整数。",
    "channel",
  ],
  [
    "breaches",
    { id: "Q1", minutes: 65, over: 5 },
    "提交 result.json，包含 breaches（仅列超时工单，每项只有 id 字符串、minutes 即计入的总分钟数、over 即超出分钟数，按 over 降序后按 id 字典序升序排列）、pending（所有未回复工单的编号数组，按字典序升序）。",
  ],
  [
    "allocations",
    { sku: "P1", vendor: "V1" },
    "提交 result.json，包含 allocations（按 sku 字典序升序的数组，每项只有 sku 和 vendor 两个字符串）、goods（商品总额）、freight（运费总额）、total（合计）。",
    "sku",
  ],
  [
    "assignments",
    { id: "Q1", staff: "S1", start: "10:00", end: "10:30" },
    "提交 result.json，包含 assignments（按上述工单处理顺序列出派单，每项只有 id、staff、start、end，均为字符串，时间用两位小时和两位分钟的 HH:MM）、unassigned（未分配工单编号数组，按字典序升序）。",
  ],
];

for (const [field, row, request, key] of rowExamples) {
  test(`each ${field} row has exactly its declared keys, regardless of values or key order`, (t) => {
    const check = inspect(t, "result.json", request);
    const rows = (...values: unknown[]) => JSON.stringify({ [field]: values });
    const entries = Object.entries(row);
    check(rows(), "json");
    check(rows(row, Object.fromEntries([...entries].reverse())), "json");
    check(rows(Object.fromEntries(entries.map(([k]) => [k, null]))), "json");
    for (const [missing] of entries)
      check(rows(row, { ...row, [missing]: undefined }), "wrong-fields");
    for (const changed of [
      { ...row, extra: 1 },
      { ...Object.fromEntries(entries.slice(1)), renamed: 1 },
      null,
      "item",
      1,
      [row],
    ])
      check(rows(row, changed, row), "wrong-fields");
  });

  if (!key) continue;
  test(`dictionary order for ${field} allows ties and detects adjacent swaps`, (t) => {
    const check = inspect(t, "result.json", request);
    const rows = (...values: string[]) =>
      JSON.stringify({
        [field]: values.map((value) => ({ ...row, [key]: value })),
      });
    check(rows("alpha", "beta", "gamma"), "json");
    check(rows("A", "A", "B"), "json");
    check(rows("beta", "alpha", "gamma"), "wrong-order");
    check(rows("A", "C", "B"), "wrong-order");
  });
}

test("exact item fields are independent of top-level exclusivity", (t) => {
  for (const verb of ["包含", "仅含", "只有"]) {
    const check = inspect(
      t,
      "ledger.json",
      `交付 ledger.json，${verb} rows 数组，每项只有 a、b。`,
    );
    check('{"rows":[{"b":null,"a":{"c":0}}]}', "json");
    check('{"rows":[{"a":1},{"b":2}]}', "wrong-fields");
    check('{"rows":[{"a":1,"b":2,"c":3}]}', "wrong-fields");
    check('{"rows":{}}', "wrong-array");
    check(
      '{"rows":[{"a":1,"b":2}],"notes":["ok"]}',
      verb === "包含" ? "json" : "wrong-array",
    );
  }
});

test("ambiguous, conditional and illustrative field lists do not constrain rows", (t) => {
  const direct = "提交 list.json，包含 rows 数组，每项只有 a、b。";
  const sample = '{"rows":[{"a":1,"b":2,"total":3}],"notes":[{"a":1,"b":2}]}';
  for (const request of [
    direct + "\nb 可选，也允许添加 total。",
    direct + "字段名用小写。缺值时可省略 b。",
    "提交 list.json，包含 rows 数组，每项只有 a（描述）b、c。",
    "提交 list.json，包含 rows 数组，每项只有 a、b（可空缺）。",
    "提交 list.json，包含 rows 数组，每项含 a、b。",
    "提交 list.json，包含 rows 数组，每项只有 a、a、b。",
    "提交 list.json，包含 rows 数组，每项只有 a、b 或 c。",
    "提交 list.json，包含 rows 数组，每项只有 a、b，b 可选。",
    "提交 list.json，包含 rows 数组，若为明细，每项只有 a、b。",
    "提交 list.json，包含 rows 数组，每项只有 a、b，若为汇总则另加 total。",
    "提交 list.json，包含 rows 数组，另有 notes 数组，每项只有 a、b。",
    "提交 list.json，包含 rows（明细数组）、notes（对象数组，每项只有 a、b）。",
    "提交 list.json，包含 rows 数组。notes 数组每项只有 a、b。",
    "提交 list.json，包含 rows 数组，示例「每项只有 a、b」。",
    `示例：\n${direct}`,
    `“${direct}”`,
    `> ${direct}`,
  ])
    if (outputRequirement(request, "list.json"))
      inspect(t, "list.json", request)(sample, "json");
});

test("an order alone allows unrelated row fields and still detects swaps", (t) => {
  const check = inspect(
    t,
    "result.json",
    "交付 result.json，只有 items 数组，按 code 字典序升序。",
  );
  check('{"items":[{"code":"A","other":1},{"code":"A"}]}', "json");
  check('{"items":[{"code":"A"},{"code":"B","extra":1}]}', "json");
  check('{"items":[{"code":"B","other":1},{"code":"A"}]}', "wrong-order");
  check('{"items":[{"code":"A"},{"code":"C"},{"code":"B"}]}', "wrong-order");
});

test("an unsupported key anywhere prevents a dictionary order verdict", (t) => {
  const check = inspect(
    t,
    "list.json",
    "提交 list.json，包含 items 数组，按 code 字典序升序。",
  );
  for (const values of [
    ["b", "A"],
    ["乙", "丁"],
    [2, 1],
    ["b", "a", undefined],
    ["b", "a", null],
    ["b", "a", 1],
    ["b", "a", true],
    ["b", "a", ["z"]],
    ["b", "a", "甲"],
    ["b", "a", "C"],
  ])
    check(JSON.stringify({ items: values.map((code) => ({ code })) }), "json");
});

test("ambiguous, optional and quoted instructions cannot impose dictionary order", (t) => {
  const direct = "提交 list.json，包含 items 数组，按 code 字典序升序。";
  const reversed =
    '{"items":[{"code":"b","id":"z","score":2},{"code":"a","id":"a","score":1}]}';
  for (const request of [
    "提交 list.json，包含 items 数组，按 code 字典序升序，再按 id 字典序升序。",
    "提交 list.json，包含 items 数组，按 score 降序后按 code 字典序升序。",
    "提交 list.json，包含 items 数组，按 code 数值升序。",
    direct + "相同时再按其他字段排序。",
    direct + "改为降序。",
    "提交 list.json，包含 items 数组，不要按 code 字典序升序。",
    "提交 list.json，包含 items 数组，可选按 code 字典序升序。",
    "提交 list.json，包含 items 数组，按 code 字典序升序或保留原顺序。",
    "提交 list.json，包含 items 数组，示例「按 code 字典序升序」。",
    `“${direct}”`,
    `> ${direct}`,
    `~~~\n${direct}\n~~~`,
  ]) {
    if (outputRequirement(request, "list.json"))
      inspect(t, "list.json", request)(reversed, "json");
  }
});

test("complete output lists follow context in the same paragraph without turning inputs or examples into deliverables", () => {
  const list =
    "请交付两份文件。memo.md 首行为「# 本周」。audit.json 只有 items 数组。";
  assert.deepEqual(requestedOutputs("读取 source.txt，不要修改原件。" + list), [
    "memo.md",
    "audit.json",
  ]);
  for (const separator of ["。", "；", "; ", "。\n"]) {
    const request = "读取 report.csv 汇总销售情况" + separator + list;
    assert.deepEqual(requestedOutputs(request), ["memo.md", "audit.json"]);
    for (const name of requestedOutputs(request))
      assert.deepEqual(
        outputRequirement(request, name),
        outputRequirement(list, name),
      );
  }
  for (const request of [
    "读取 memo.md。" + list,
    "读取 AUDIT.json。" + list,
    "这个说法合适吗？。" + list,
    "原文如下。" + list,
    "仅讨论，先别执行。" + list,
    "以下是示例。" + list,
    "例如。" + list,
    "可以考虑。" + list,
    "如果时间充裕。" + list,
    "引用「这里是建议。" + list + "」",
    "引用。\n> " + list,
    "此前交付三份文件。" + list,
    "交付一份文件。" + list,
    "读取 report.csv。" + list + "先别执行。",
    "先合并数据。交付两份文件。memo.md 首行为「# 本周」。",
    "先合并数据。交付两份文件。memo.md 首行为「# 本周」。memo.md 首行为「# 其他」。",
    "先合并数据。交付两份文件。memo.md 首行为「# 本周」。audit.json 只有 items 数组。可以吗？",
  ]) {
    assert.deepEqual(requestedOutputs(request), [], request);
    for (const name of ["memo.md", "audit.json"])
      assert.equal(outputRequirement(request, name), undefined, request);
  }
});

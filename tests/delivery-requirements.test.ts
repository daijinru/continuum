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

const sellerReport =
  "提交 report.json，只有 sellers（按 seller 升序列出所有商户的数组，每项只有 seller、net、fee、payable）、totalPayable（全部应付合计）。";
const billReport =
  "交付 report.json，仅含 billCount（处理单数）、totalCents（净额总和）和 teams（按 team 字典序升序的数组，每项只有 team 和金额 cents）。";

test("parenthesized JSON keys pin the exact unordered set and the declared array", (t) => {
  for (const [request, field, totals] of [
    [sellerReport, "sellers", { totalPayable: 0 }],
    [billReport, "teams", { billCount: 0, totalCents: 0 }],
  ] as const) {
    const check = inspect(t, "report.json", request);
    const valid: Record<string, unknown> = { ...totals, [field]: [] };
    check(JSON.stringify(valid), "json");
    const reversed = Object.fromEntries(Object.entries(valid).reverse());
    check(JSON.stringify(reversed), "json");
    for (const key of Object.keys(valid)) {
      const changed = { ...valid };
      delete changed[key];
      check(JSON.stringify(changed), "wrong-array");
      check(JSON.stringify({ ...changed, renamed: valid[key] }), "wrong-array");
    }
    check(JSON.stringify({ ...valid, extra: 1 }), "wrong-array");
    for (const value of [null, {}, "[]"])
      check(JSON.stringify({ ...totals, [field]: value }), "wrong-array");
    assert.doesNotMatch(
      JSON.stringify(outputRequirement(request, "report.json")),
      /seller|totalPayable|billCount|totalCents|teams|商户|处理单数|净额/,
    );
  }
});

test("ambiguous or quoted parenthesized JSON keys grant no rule", () => {
  for (const request of [
    "“" + sellerReport + "”",
    "示例：\n" + billReport,
    sellerReport.replace("全部应付合计", "可选，全部应付合计"),
    sellerReport.replace("totalPayable", "sellers"),
    sellerReport.replace("、totalPayable", "或 totalPayable"),
    billReport.replace("处理单数", "处理单数（整数）"),
    billReport.replace("净额总和）", "净额总和"),
    sellerReport + billReport,
    sellerReport + "允许增加字段。",
    sellerReport + "总额可选。",
  ])
    assert.equal(outputRequirement(request, "report.json"), undefined, request);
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
    "提交 result.json，包含 lines（只列需要采购的 SKU，按 sku 字典序升序，每项只有 sku、balance 即补货前预计结余、boxes 即采购箱数、units 即采购件数）、totalUnits（合计采购件数）。",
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

test("an independent delivery command remains explicit when the count is incomplete", () => {
  const request =
    "交付三份文件。draft.md 首行为标题。另交付 report.csv，首行为 id,label。";
  assert.deepEqual(requestedOutputs(request), ["report.csv"]);
  assert.equal(outputRequirement(request, "draft.md"), undefined);
  assert.equal(outputRequirement(request, "report.csv")?.kind, "header");
});

for (const prefix of ["另交付 ", ""]) {
  const list = `交付两份文件。memo.md 首行为「# 本周」。${prefix}audit.json，只有 rows 数组。`;
  test(`counted lists keep both files and formats with “${prefix}audit.json，”`, (t) => {
    assert.deepEqual(requestedOutputs(list), ["memo.md", "audit.json"]);
    const memo = inspect(t, "memo.md", list);
    memo("# 本周", "text");
    memo("# 上周", "wrong-heading");
    const audit = inspect(t, "audit.json", list);
    audit('{"rows":[]}', "json");
    audit('{"items":[]}', "wrong-array");
  });

  test(`invalid counted lists with “${prefix}audit.json” do not infer bare declarations`, () => {
    for (const request of [
      list.replace("两份", "三份"),
      list + "audit.json 只有 rows 数组。",
      "读取 memo.md。" + list,
      "读取 AUDIT.json。" + list,
      "引用「" + list + "」",
      "示例：\n" + list,
      list + "先别执行。",
    ]) {
      const outputs = requestedOutputs(request);
      assert.ok(!outputs.includes("memo.md"), request);
      assert.equal(outputRequirement(request, "memo.md"), undefined, request);
      if (!prefix) assert.deepEqual(outputs, [], request);
    }
  });
}

const paymentOutput =
  "提交 result.json，包含 differences（对象数组，每项只有 invoice 字符串和 delta 整数，按差额绝对值降序，同值按发票号字典序升序）、shortfall（所有负差额的绝对值之和）、excess（所有正差额之和）。";
const paymentRequest = `核对 invoices.csv 和 ledger.csv，金额均为整数分。只计算状态为成功的流水，按流水号 tx 去重（重复行完全一致）。收款增加实收，退款减少实收。按发票号汇总，差额 delta = 净实收 - 应收。无流水时实收为零，无发票时应收为零。只列差额不为零的项目。
${paymentOutput}`;
const stockRequest =
  "提交 result.json，包含 lines（只列需要采购的 SKU，按 sku 字典序升序，每项只有 sku、balance 即补货前预计结余、boxes 即采购箱数、units 即采购件数）、totalUnits（合计采购件数）。数量均为整数。";
const countRequest =
  "提交 list.json，包含 rows（对象数组，每项只有 code 字符串和 count 整数）、overall（所有 count 之和）。";

test("shortfall sums negative magnitudes separately from positive excess", (t) => {
  const check = inspect(t, "result.json", paymentRequest);
  const report = (values: unknown[], shortfall: unknown, excess: unknown) =>
    JSON.stringify({
      differences: values.map((delta, i) => ({ invoice: `I${i}`, delta })),
      shortfall,
      excess,
    });
  const values = [-11, 8, -3, 2];
  check(report(values, 14, 10), "json");
  check(report([-5, -1], 6, 0), "json");
  check(report([5, 1], 0, 6), "json");
  check(report([], 0, 0), "json");
  for (const changed of [
    report(values, -14, 10),
    report(values, 14, 11),
    report(values, 10, 14),
    report(values, undefined, 10),
    report(values, 14, undefined),
    report([-11, 8, 2], 14, 10),
    report([-11, 7, -3, 2], 14, 10),
    report([-11, "8", -3, 2], 14, 10),
  ])
    check(changed, "wrong-total");
});

test("a labeled quantity total ignores unrelated integer columns", (t) => {
  const check = inspect(t, "result.json", stockRequest);
  const report = (values: unknown[], totalUnits: unknown) =>
    JSON.stringify({
      lines: values.map((units, i) => ({
        sku: `P${i}`,
        balance: -2,
        boxes: 1,
        units,
      })),
      totalUnits,
    });
  check(report([8, 3], 11), "json");
  check(report([], 0), "json");
  for (const changed of [
    report([8, 3], 2),
    report([8, 3], undefined),
    report([8, 3], "11"),
    report([8], 11),
    report([8, 4], 11),
    report([8, null], 8),
    report([8, "3"], 11),
    report([8.5, 2.5], 11),
    report([], 1),
  ])
    check(changed, "wrong-total");
});

test("an explicit sum binds the named integer field and keeps signed values", (t) => {
  const check = inspect(t, "list.json", countRequest);
  const report = (values: unknown[], overall: unknown) =>
    JSON.stringify({
      rows: values.map((count, i) => ({ code: `C${i}`, count })),
      overall,
    });
  check(report([5, 0, -3], 2), "json");
  check(report([-5, 3], -2), "json");
  check(report([0], 0), "json");
  check(report([], 0), "json");
  for (const total of [undefined, null, "2", 2.5, 8, -2])
    check(report([5, 0, -3], total), "wrong-total");
  for (const values of [[2, null], ["2"], [true, 1], [1.5, 0.5]])
    check(report(values, 2), "wrong-total");
});

test("uncertain labels, missing integer declarations and examples cannot impose totals", (t) => {
  const counts = '{"rows":[{"code":"C","count":3}],"overall":99}';
  const stock =
    '{"lines":[{"sku":"P","balance":1,"boxes":2,"units":3}],"totalUnits":99}';
  const payment =
    '{"differences":[{"invoice":"I","delta":3}],"shortfall":0,"excess":99}';
  for (const [path, request, sample] of [
    ["result.json", paymentOutput, payment],
    [
      "result.json",
      paymentRequest.replace("差额 delta =", "差额 net ="),
      payment,
    ],
    ["result.json", stockRequest.replace("数量均为整数。", ""), stock],
    ["result.json", stockRequest.replace("采购箱数", "采购件数"), stock],
    [
      "list.json",
      countRequest.replace("、overall（所有 count 之和）", ""),
      counts,
    ],
    ["list.json", countRequest.replace("所有 count 之和", "合计"), counts],
    ["list.json", countRequest.replace("所有 count", "所有 amount"), counts],
    ["list.json", countRequest.replace("count 整数", "count 数字"), counts],
    [
      "list.json",
      countRequest.replace("所有 count", "仅当通过时统计所有 count"),
      counts,
    ],
    ["list.json", countRequest.replace("overall", "可选 overall"), counts],
    ["list.json", `示例：\n${countRequest}`, counts],
    ["list.json", `“${countRequest}”`, counts],
  ])
    if (outputRequirement(request, path))
      inspect(t, path, request)(sample, "json");
});

test("integer totals use exact accumulation and abstain on conflicting definitions", (t) => {
  const check = inspect(t, "list.json", countRequest);
  const amount = Number.MAX_SAFE_INTEGER;
  const rows = [amount, 2, -amount].map((count) => ({ count, code: "a" }));
  check(JSON.stringify({ rows, overall: 2 }), "json");
  check(JSON.stringify({ rows, overall: 1 }), "wrong-total");
  check(
    JSON.stringify({
      rows: [{ code: "a", count: amount + 1 }],
      overall: amount + 1,
    }),
    "wrong-total",
  );
  const duplicate = paymentRequest.replace(
    "差额 delta =",
    "差额 other = 异常。差额 delta =",
  );
  inspect(
    t,
    "result.json",
    duplicate,
  )(
    '{"differences":[{"invoice":"X","delta":-11}],"shortfall":99,"excess":99}',
    "json",
  );
  const qualified = countRequest + "\n合计只包含已审核的明细。";
  inspect(
    t,
    "list.json",
    qualified,
  )('{"rows":[{"code":"C","count":10}],"overall":0}', "json");
});

const maskedRequest =
  "根据 leads.txt 生成回访单 calls.txt。只列今天需要回访的记录。会员编号仅展示末四位，前面统一加四个星号，不得输出联系人或其他备注。每行严格按「日期 | 脱敏会员编号 | 项目」排列，竖线两侧各一个半角空格，不加标题。";

test("masked identifier checks apply to every row without retaining a sample value", (t) => {
  const request = maskedRequest + "\n保留其他文件原样。不要联网。";
  const check = inspect(t, "calls.txt", request);
  const good = "周二 | ****0003 | 续期";
  check(good, "text");
  check(good + "\r\n周三 | ****A201 | 年检\r\n", "text");
  for (const bad of [
    "98030003",
    "****003",
    "*****0003",
    "",
    "****0003 (98030003)",
    "****0003 | 98030003",
    "***\u200b*0003",
  ]) {
    check(good + "\n周三 | " + bad + " | 年检", "wrong-mask");
  }
  check(good + "\n98030003", "wrong-mask");
  const other = inspect(
    t,
    "list.txt",
    "交付 list.txt。手机号只显示后3位，前面加六个星号。每行按「脱敏手机号 | 组名」排列，不加标题。",
  );
  other("******001 | 甲", "text");
  other("甲 | ******001", "wrong-mask");
  assert.doesNotMatch(
    JSON.stringify(outputRequirement(request, "calls.txt")),
    /会员|0003|续期/,
  );
});

test("ambiguous masking, copied examples and unrelated labels do not define a column", () => {
  for (const request of [
    "示例：\n" + maskedRequest,
    "> " + maskedRequest,
    "「" + maskedRequest + "」",
    maskedRequest.replace("前面统一加", "前面可以加"),
    maskedRequest.replace("脱敏会员编号", "脱敏工号"),
    maskedRequest.replace("日期", "脱敏会员编号"),
    maskedRequest.replace("严格按", "可以按"),
    maskedRequest.replace("不加标题", "首行为表头"),
    maskedRequest.replace("会员编号仅", "如果有编号，会员编号仅"),
    maskedRequest + "会员编号改为明文。",
    maskedRequest + "会员编号只显示后两位。",
    "如果需要再做。" + maskedRequest,
    maskedRequest.replace("不加标题", "不加标题。特殊情况除外"),
    maskedRequest + "另交付 report.txt。",
    maskedRequest.replace("会员编号仅", "会员编号可选，仅"),
    maskedRequest.replace("会员编号仅", "示例：会员编号仅"),
    maskedRequest.replace("四个星号", "四个星号或井号"),
    maskedRequest.replace("回访单 calls.txt", "回访单 note.txt"),
  ])
    assert.equal(outputRequirement(request, "calls.txt"), undefined, request);
});

test("report keys do not relax row contracts or accept scalars in a second array", (t) => {
  const check = inspect(t, "report.json", sellerReport);
  check(
    '{"sellers":[{"seller":"X","net":12,"fee":2,"payable":10}],"totalPayable":10}',
    "json",
  );
  check(
    '{"sellers":[{"seller":"X","net":12,"fee":2}],"totalPayable":10}',
    "wrong-fields",
  );
  const basic = inspect(
    t,
    "report.json",
    "提交 report.json，只有 rows（明细数组）、total（合计）。",
  );
  basic('{"rows":[],"total":0}', "json");
  basic('{"rows":null,"total":0}', "wrong-array");
  const lists = inspect(
    t,
    "jobs.json",
    "提交 jobs.json，只有 kept（入选编号字符串数组）、lost（落选编号字符串数组）、count（入选数），各数组按字典序升序。",
  );
  lists('{"count":1,"kept":["x"],"lost":[]}', "json");
  lists('{"count":1,"kept":["x"],"lost":false}', "wrong-array");
});

test("parenthetical row descriptions cannot create a second top-level field", (t) => {
  const check = inspect(
    t,
    "bills.json",
    "提交 bills.json，只有 bills 数组，每项只有 code、usage（合计用量）、charge（费用分），按 code 升序列出。",
  );
  check('{"bills":[]}', "json");
  check('{"bills":[],"charge":1}', "wrong-array");
  check('{"rows":[]}', "wrong-array");
});

test("row filters and sort clauses preserve the exact table header", (t) => {
  for (const [name, header, tail] of [
    [
      "stock.csv",
      "lot,left",
      "按 lot 字典序升序逐行列出全部批次的剩余实物数量，保留冻结、过期和零库存批次",
    ],
    [
      "schedule.csv",
      "room,start,end,free,id",
      "只列已排课程，按 room 字典序升序、同房间上课时间升序",
    ],
    ["steps.csv", "start,end,id", "只列成功步骤，按开始时间升序"],
    ["labels.tsv", "编号\t用量", "只列生效记录"],
    ["sales.csv", "id,amount", "按 amount 降序"],
  ]) {
    const check = inspect(
      t,
      name,
      `另交付 ${name}，首行为 ${header}，${tail}。`,
    );
    const sep = name.endsWith(".tsv") ? "\t" : ",";
    const columns = header.split(sep);
    const body = (keys: string[]) =>
      keys.join(sep) + "\n" + keys.map(() => "1").join(sep);
    check(body(columns), "table");
    for (const wrong of [
      columns.toReversed(),
      columns.slice(1),
      [...columns, "extra"],
    ])
      check(body(wrong), "wrong-header");
  }
});
test("row instructions cannot mask a changed or ambiguous column list", () => {
  const request = "交付 orders.csv，首行为 id,amount，";
  const pair =
    "交付两份文件。orders.csv 首行为 id,amount，按金额升序。notes.md 首行为「# 本月」。";
  assert.deepEqual(
    outputRequirement(pair, "orders.csv"),
    outputRequirement(request + "按金额升序。", "orders.csv"),
  );
  assert.equal(outputRequirement(pair, "orders.csv")?.kind, "header");
  for (const tail of [
    "只列有效记录，另加一列 note。",
    "按金额升序，最后一列可省略。",
    "只列 id 和 amount 两列或三列。",
    "只列生效记录，表头为 id,total。",
    "按金额升序，改为 amount,id。",
    "只列有效记录，按金额升序。表头改为 id,total。",
    "按日期降序。\n允许增加备注列。",
    "按日期升序。交付 orders.csv，首行为 amount,id。",
    "按列名升序。",
    "只列新字段。",
    "只列生效记录，可以吗？",
    "另加备注。",
  ])
    assert.equal(
      outputRequirement(request + tail, "orders.csv"),
      undefined,
      tail,
    );
});

test("a separate sentence binds exhaustive row fields to one JSON deliverable", (t) => {
  const check = inspect(
    t,
    "book.json",
    "请提交 book.json。 rows 数组按 code 升序，每项只有 code、expires，日期用 YYYY-MM-DD。notes 另列。",
  );
  check('{"rows":[{"expires":null,"code":"A"}],"notes":["ok"]}', "json");
  check('{"rows":[{"expires":null}]}', "wrong-fields");
  check('{"rows":[{"code":"A","expires":null,"n":2}]}', "wrong-fields");
  check('{"notes":[]}', "wrong-array");
  const audit = inspect(
    t,
    "book.json",
    "交付 book.json。rows 数组每项只有 source（文件名）、target（目标名，格式为 名称-v版本.txt，版本用数字），按 target 字典序升序。",
  );
  audit('{"rows":[{"source":"A","target":"B"}],"other":0}', "json");
  audit('{"rows":[{"source":"A"}]}', "wrong-fields");
});

test("a separate sentence never bridges examples, files or uncertain row keys", () => {
  const fields = "rows 数组每项只有 code、name。";
  const direct = "交付 book.json。";
  for (const text of [
    "示例：\n" + direct + fields,
    "若确认。" + direct + fields,
    direct + "例如。" + fields,
    direct + "rows 数组每项只有 code、name（示例）。" + fields,
    direct + fields + "字段改成 id 和 owner。",
    direct + "\n" + fields,
    direct + "另交付 other.json。" + fields,
    direct + fields + "\n提交 other.json。",
    direct + "如果通过，" + fields,
    direct + fields + "code 可选。",
    direct + fields + "明细每项只有 a、b。",
    direct + "rows 数组每项只有 code、name（可省略）。",
    direct + "rows 数组每项只有 code、name（说明，另加备注）。",
    direct + "rows 数组按 id 升序，每项只有 code、name。",
    direct + "rows 数组每项只有 code、name，按 id 字典序升序。",
    direct + "rows 数组每项只有 code、name、code。",
    direct + "rows 数组每项只有 code、name 或 value。",
    direct + "rows 数组每项只有 code、name（说明（附加））。",
  ])
    assert.equal(outputRequirement(text, "book.json"), undefined, text);
});

test("paired string lists pin their types and the separate integer by key position", (t) => {
  const request =
    "交付 report.json，只有 kept、lost 两个编号字符串数组（分别列出确认、取消的编号）和 count（剩余数，整数）。";
  const rule = outputRequirement(request, "report.json");
  assert.ok(rule?.kind === "report");
  assert.deepEqual(rule.arrays, [1, 2]);
  assert.doesNotMatch(JSON.stringify(rule), /kept|lost|剩余|取消/);
  const check = inspect(t, "report.json", request);
  check('{"lost":["B"],"kept":[],"count":0}', "json");
  check('{"count":-1,"kept":["x","x"],"lost":[]}', "json");
  for (const change of [
    { lost: 1 },
    { kept: [1] },
    { lost: [null] },
    { count: "0" },
    { count: 1.3 },
    { count: null },
    { extra: 0 },
  ])
    check(
      JSON.stringify({ kept: [], count: 0, lost: [], ...change }),
      "wrong-array",
    );
  const last = inspect(
    t,
    "book.json",
    "提交 book.json，仅含 a、b 两个字符串数组和 z（整数）。",
  );
  last('{"a":[],"b":[],"z":3}', "json");
  last('{"a":[],"b":[],"z":"3"}', "wrong-array");
});

test("paired list descriptions are ignored if the grouping or types are uncertain", () => {
  const text =
    "交付 book.json，只有 a、b 两个编号字符串数组和 total（数量，整数）。";
  for (const request of [
    text.replace("只有", "包含"),
    text.replace("两个", "三个"),
    text.replace("a、b", "a、a"),
    text.replace("total", "a"),
    text.replace("编号", "可选"),
    text.replace("编号", "非"),
    text.replace("编号", "整数或"),
    text.replace("编号", "整数和"),
    text.replace("整数", "整数或空"),
    text.replace("和 total", "和可选 total"),
    text + "b 可选。",
    text + "total 改为字符串。",
    text + "a 可以省略。",
    text + "允许另加字段。",
  ])
    assert.equal(outputRequirement(request, "book.json"), undefined, request);
});

test("an inclusive report requires the named counters and array while accepting extra fields", (t) => {
  const path = "report.json";
  const request =
    "提交 report.json，包含 received（收件数）、archived（归档数）、alerts（提示编号字符串数组，按字典序升序）。";
  const rule = outputRequirement(request, path);
  assert.ok(rule?.kind === "report");
  assert.doesNotMatch(JSON.stringify(rule), /received|archived|alerts|归档/);
  const check = inspect(t, path, request);
  check('{"archived":0,"received":1,"alerts":[]}', "json");
  check('{"aa":[],"archived":0,"received":1,"alerts":[],"z":{}}', "json");
  check('{"received":1,"alerts":[],"a":[]}', "wrong-array");
  check('{"archived":0,"received":1,"alerts":null,"extra":[]}', "wrong-array");
  check('{"archived":0,"received":1,"meta":{"alerts":[]}}', "wrong-array");
  check('{"archived":0,"received":1,"Alerts":[]}', "wrong-array");
  const exclusive = inspect(t, path, request.replace("包含", "仅含"));
  exclusive('{"archived":0,"received":1,"alerts":[],"meta":{}}', "wrong-array");
  for (const text of [
    request + "alerts 可选。",
    request.replace("归档数", "归档数，可省略"),
    request.replace("归档数", "归档数（估算）"),
    request.replace("archived", "received"),
    request.replace("包含", "建议包含"),
    request.replace("提示编号字符串数组", "提示编号字符串或数组"),
    "示例：\n" + request,
  ])
    assert.equal(outputRequirement(text, path), undefined, text);
});

import assert from "node:assert/strict";
import test from "node:test";
import { tableSubtotals } from "../apps/api/src/table-subtotals.ts";

const data = "ref,on_hand,reserved,demand\nPRIVATE,8,5,16\nXZ,7,5,17";
const terms = "结余 = 在手量 on_hand - 预留量 reserved - 需求 demand";
const request = (formula = terms) =>
  "读取 stock.csv 和 extra.csv，整理报告。负数可以保留。" +
  formula +
  "。提交 result.json。保留其他文件原样。";
const lookup = (name: string) =>
  name === "stock.csv" ? data : "seq,status\n1,valid";

test("unresolved adjustments suppress partial sums and ordinary hints omit source records", () => {
  const result = tableSubtotals(request(), lookup);
  assert.match(result, /第 2 行.*-13/);
  assert.match(result, /第 3 行.*-15/);
  assert.match(result, /小计/);
  assert.equal(tableSubtotals(request(terms + " + 其他调整"), lookup), "");
  assert.doesNotMatch(result, /PRIVATE|XZ|valid|on_hand|8,5,16/);
});

test("tab-separated named columns use exact signed arithmetic, even for large partial sums", () => {
  const table = "id\tb\ta\tc\n1\t-21\t4\t3\n2\t9007199254740991\t12\t13";
  const result = tableSubtotals(
    "根据 items.tsv 计算。净额 = a + b - c。交付 report.txt。保留原件原样。",
    () => table,
  );
  assert.match(result, /第 2 行.*-20/);
  assert.match(result, /第 3 行.*9007199254740990/);
  assert.doesNotMatch(result, /未计入/);
});

test("ambiguous expressions and unsafe input declarations cause no table reads", () => {
  for (const text of [
    request("净额 = on_hand / demand + reserved"),
    request("净额 = on_hand - reserved * 3"),
    request("净额 = on_hand - reserved - on_hand"),
    request("净额 = on_hand + 12"),
    request("净额 = on_hand - demand + round(x)"),
    request("可以用结余 = on_hand - demand"),
    request("如果结余 = on_hand - demand"),
    request("净额 = on_hand - demand。净额 = reserved - demand"),
    request("例如净额 = on_hand - demand"),
    request("「" + terms + "」"),
    request("结余 = on_hand - demand ?"),
    request().replace("保留其他文件原样。", ""),
    request().replace("stock.csv", "../stock.csv"),
    request().replace("stock.csv", "secrets.csv"),
    request().replace("和 extra.csv", "").replace("result.json", "stock.csv"),
    request() + "不要读取 extra.csv。",
    "示例：\n" + request(),
    "> " + request(),
  ])
    assert.equal(
      tableSubtotals(text, () => assert.fail(text)),
      "",
      text,
    );
});

test("duplicate sources, missing terms, links and uncertain cells suppress arithmetic hints", () => {
  for (const bad of [
    undefined,
    "id,foo\n1,2",
    data.replace("5,16", "05,16"),
    data.replace("8,5", "1.5,2"),
    data.replace("8,5", "=8,5"),
    data.replace("ref", "demand"),
    data.replace("8", "9007199254740992"),
    data + "\n2",
    data + "\nX,0,0,0".repeat(199),
  ])
    assert.equal(
      tableSubtotals(request(), (n) => (n === "stock.csv" ? bad : lookup(n))),
      "",
    );
  assert.equal(
    tableSubtotals(request(), () => data),
    "",
  );
  assert.equal(
    tableSubtotals(request(), (n) => (n === "stock.csv" ? data : undefined)),
    "",
  );
});

test("partial output has a visible row limit and never promotes cells to instructions", () => {
  const input =
    "id,on_hand,reserved,demand" + "\nPOST-SECRET,8,5,16".repeat(13);
  const result = tableSubtotals(request(), (n) =>
    n === "stock.csv" ? input : lookup(n),
  );
  assert.equal(result.match(/第 \d+ 行小计/g)?.length, 12);
  assert.match(result, /仅列前/);
  assert.doesNotMatch(result, /POST-SECRET/);
});

const adjusted =
  "读取 sales.csv 和 refunds.tsv，整理截至 2028-02-29 当天结束的报告。净额 = 总价 gross - 手续费 fee - 退款额。退款只计 cleared 且 posted 不晚于截止日的记录，同 REF 多条累加。交付 net.json。保留原件原样。";
const orders = "ref,gross,fee\nA1,140,3\nA2,83,2\nA3,200,50";
const refunds = [
  "posted\tquantity\tstatus\tref",
  "2028-02-29\t19\tcleared\tA1",
  "2028-03-01\t10\tcleared\tA2",
  "2028-02-27\t18\tpending\tA1",
  "2028-02-12\t4\tcleared\tA1",
  "2028-02-29\t8\tcleared\tA2",
].join("\n");
const evidence = (text = adjusted, main = orders, ledger = refunds) =>
  tableSubtotals(text, (n) => (n === "sales.csv" ? main : ledger));

test("adjusted evidence includes the cutoff day and combines every qualifying record by key", () => {
  const result = evidence();
  assert.match(result, /第 2 行.*调整后 114/);
  assert.match(result, /第 3 行.*调整后 73/);
  assert.match(result, /第 4 行.*调整后 150/);
  assert.doesNotMatch(result, /A1|cleared|pending|137|小计/);
  assert.match(
    evidence(adjusted.replace("- 退款额", "+ 退款额")),
    /第 2 行.*调整后 160/,
  );
});

test("a missing or conflicting adjustment never shows a preliminary subtotal", () => {
  for (const text of [
    adjusted.replace("不晚于", "早于"),
    adjusted.replace("退款只计", "折扣只计"),
    adjusted.replace("2028-02-29", "2027-02-29"),
    adjusted + "截止日调整至 2028-03-01。",
    adjusted.replace("不晚于截止日", "按自然月"),
    adjusted.replace("多条累加", "取最新一条"),
    adjusted.replace("同 REF", "同 userID"),
    adjusted + "只计当天记录。",
    adjusted + "同 REF 去重。",
    adjusted + "不计负值。",
    adjusted + "例外的客户单独处理。",
    adjusted + "状态还可包含 pending。",
    adjusted + "另一个截止日期由经理决定。",
  ])
    assert.equal(evidence(text), "", text);
  for (const rows of [
    refunds.replace("quantity", "price"),
    refunds.replace("posted", "ref"),
    refunds.replace("cleared", "cleared "),
    refunds.replace("2028-02-27", "2028-02-31"),
    refunds.replace("A1", "B2"),
    refunds.replace("19", "19.5"),
    refunds.replace("A2", "a2"),
    refunds
      .replace("quantity", "quantity\tqty")
      .replaceAll(/\t(\d+)\t/g, "\t$1\t$1\t"),
  ])
    assert.equal(evidence(adjusted, orders, rows), "");
  assert.equal(evidence(adjusted, orders + "\nA1,320,23"), "");
});

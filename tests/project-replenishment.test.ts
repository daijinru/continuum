import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { deliveryFormat } from "../apps/api/src/delivery-format.ts";
import { outputRequirement } from "../apps/api/src/delivery-requirements.ts";
import { addAdjustmentCheck } from "../apps/api/src/project-adjustments.ts";
import { captureInput } from "../apps/api/src/protected-inputs.ts";
import { inspectProduct } from "../apps/api/src/work-products.ts";

const request = `读取 stock.csv 和 inbound.csv，制定截至 2027-06-08 当天结束的补货单。预计结余 = 在手量 on_hand - 已预留量 reserved - 额外需求 demand + 在途可用量。在途只计 confirmed 且 eta 不晚于截止日的批次，同 SKU 多批累加。预计结余可以为负。补足安全库存 safety，只能按每箱 pack 件采购，买够即可。
提交 result.json，包含 lines（只列需要采购的 SKU，按 sku 字典序升序，每项只有 sku、balance 即补货前预计结余、boxes 即采购箱数、units 即采购件数）、totalUnits（合计采购件数）。数量均为整数。
保留其他文件原样。`;
const stock = `sku,on_hand,reserved,demand,safety,pack
BOXB,8,2,3,4,5
BOXA,2,3,4,6,4
BOXC,7,4,1,5,6`;
const inbound = `sku,eta,qty,state
BOXA,2027-06-08,1,confirmed
BOXB,2027-06-09,8,confirmed
BOXB,2027-06-06,5,pending
BOXC,2027-06-07,1,confirmed
BOXC,2027-06-08,2,confirmed`;
const a = { sku: "BOXA", balance: -4, boxes: 3, units: 12 };
const b = { sku: "BOXB", balance: 3, boxes: 1, units: 5 };
// Two confirmed receipts put C exactly at its safety threshold.
const c = { sku: "BOXC", balance: 5, boxes: 1, units: 6 };
const path = "result.json";

function setup(t: TestContext, data = stock) {
  const root = mkdtempSync(join(tmpdir(), "ct-replenishment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "stock.csv"), data);
  writeFileSync(join(root, "inbound.csv"), inbound);
  const sources = ["stock.csv", "inbound.csv"].map((s) =>
    captureInput(root, s),
  );
  function ruleFor(text = request) {
    const target = { path, requirement: outputRequirement(text, path) };
    addAdjustmentCheck(root, text, sources, [target]);
    return target.requirement;
  }
  function checkFor(count: number) {
    const rule = ruleFor();
    assert.ok(rule?.kind === "array" && rule.adjustment?.selection);
    assert.equal(rule.adjustment.selection.count, count);
    assert.doesNotMatch(
      JSON.stringify(rule),
      /BOX[ABC]|2027-06|confirmed|安全库存/,
    );
    return (lines: (typeof a)[], expected: string) => {
      const totalUnits = lines.reduce((sum, line) => sum + line.units, 0);
      writeFileSync(join(root, path), JSON.stringify({ lines, totalUnits }));
      const f = inspectProduct(root, path, true);
      assert.ok(f.state === "available" && f.version);
      assert.equal(
        deliveryFormat(root, path, f.bytes, f.version, rule),
        expected,
      );
    };
  }
  return { ruleFor, checkFor };
}

test("replenishment requires exactly the SKUs below safety after eligible receipts", (t) => {
  const check = setup(t).checkFor(2);
  check([a, b], "json");
  for (const lines of [
    [],
    [a],
    [b, b],
    [a, { ...b, sku: "BOXZ" }],
    [a, c],
    [a, b, c],
  ])
    check(lines, "wrong-selection");
  check([a, { ...b, balance: 4 }], "wrong-adjustment");
});

test("a matching total cannot hide wrong box counts, units or an extra full pack", (t) => {
  const check = setup(t).checkFor(2);
  check([{ ...a, boxes: 2 }, b], "wrong-pack");
  check([a, { ...b, units: 1 }], "wrong-pack");
  check([{ ...a, boxes: 4, units: 16 }, b], "wrong-pack");
});

test("exact pack multiples are checked per SKU even when swapped quantities cancel out", (t) => {
  const check = setup(
    t,
    stock.replace("BOXA,2,3,4,6,4", "BOXA,2,3,4,6,5"),
  ).checkFor(2);
  check([{ ...a, boxes: 2, units: 10 }, b], "json");
  check(
    [
      { ...a, boxes: 1, units: 5 },
      { ...b, boxes: 2, units: 10 },
    ],
    "wrong-pack",
  );
});

test("unclear pack fields and additional purchase rules do not pin quantities", (t) => {
  const { ruleFor } = setup(t);
  for (const text of [
    request.replace(" 即采购箱数", ""),
    request.replace(" 即采购件数", ""),
    request + "每买两箱赠送一箱。",
    request + "促销期间第二箱免费。",
    request + "每种商品额外采购一箱。",
  ]) {
    const rule = ruleFor(text);
    if (rule?.kind === "array")
      assert.equal(rule.adjustment?.pack, undefined, text);
  }
});

test("a fully stocked table requires an empty purchase list", (t) => {
  const full = stock
    .replace("BOXA,2,", "BOXA,12,")
    .replace("BOXB,8,", "BOXB,10,");
  const check = setup(t, full).checkFor(0);
  check([], "json");
  check([c], "wrong-selection");
});

test("ambiguous scope, incomplete formulas and noninteger thresholds do not pin a selection", (t) => {
  const { ruleFor } = setup(t);
  for (const text of [
    request.replace("只列需要采购的 SKU", "列出所有 SKU"),
    request.replace("补足安全库存 safety，", ""),
    request.replace("安全库存 safety", "安全库存 target"),
    request.replace("只能按每箱 pack 件采购，", ""),
    request.replace("，买够即可", ""),
    request.replace("数量均为整数。", ""),
    request.replace("在手量 on_hand", "在手量 missing"),
    request + "采购预算不超过 100 元。",
    request + "只买单价最低的商品。",
    request.replace("安全库存 safety", "安全库存 demand"),
    request.replace("每箱 pack", "每箱 safety"),
  ]) {
    const rule = ruleFor(text);
    assert.ok(rule?.kind !== "array" || !rule.adjustment?.selection, text);
  }
  const rule = setup(t, stock.replace(",6,4", ",6.5,4")).ruleFor();
  assert.ok(rule?.kind === "array" && !rule.adjustment?.selection);
});

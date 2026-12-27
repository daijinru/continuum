import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { deliveryFormat } from "../apps/api/src/delivery-format.ts";
import { outputRequirement } from "../apps/api/src/delivery-requirements.ts";
import { addCoverageCheck } from "../apps/api/src/project-coverage.ts";
import { captureInput } from "../apps/api/src/protected-inputs.ts";
import { inspectProduct } from "../apps/api/src/work-products.ts";

const request =
  "读取 stores.csv。保留其他文件原样。提交 report.json，只有 stores 数组，按 store 升序列全门店。每项只有 store、status。";
const csv = "store,name\nWEST42,西区\nEAST17,东区\n";
const path = "report.json";

function setup(t: TestContext, data = csv) {
  const root = mkdtempSync(join(tmpdir(), "ct-coverage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = join(root, "stores.csv");
  writeFileSync(input, data);
  const source = captureInput(root, "stores.csv");
  function ruleFor(text = request) {
    const target = { path, requirement: outputRequirement(text, path) };
    addCoverageCheck(root, text, [source], [target]);
    return target.requirement;
  }
  return { root, input, ruleFor };
}

test("complete arrays cover each pinned source ID once without storing original IDs", (t) => {
  const { root, ruleFor } = setup(t);
  const east = { store: "EAST17", status: "unknown" };
  const west = { status: "ok", store: "WEST42" };
  for (const text of [request, request.replace("升序", "字典序升序")]) {
    const rule = ruleFor(text);
    assert.ok(rule?.kind === "array" && rule.coverage, text);
    assert.doesNotMatch(JSON.stringify(rule), /EAST17|WEST42|西区|东区/);
    const check = (stores: unknown[], expected: string) => {
      writeFileSync(join(root, path), JSON.stringify({ stores }));
      const f = inspectProduct(root, path, true);
      assert.ok(f.state === "available" && f.version);
      assert.equal(
        deliveryFormat(root, path, f.bytes, f.version, rule),
        expected,
      );
    };
    // CSV order and JSON property order do not determine membership.
    check([east, west], "json");
    if (text === request) check([west, east], "json");
    for (const rows of [
      [],
      [east],
      [east, east],
      [east, west, west],
      [east, { ...west, store: "WEST43" }],
      [east, { status: west.store }],
      [east, { ...west, store: null }],
    ])
      check(rows, "wrong-coverage");
  }
});

test("partial lists, conflicting instructions and examples grant no coverage check", (t) => {
  const { ruleFor } = setup(t);
  for (const text of [
    "只处理营业门店。" + request,
    request.replace("列全门店", "只列营业门店"),
    request.replace("列全门店", "列全营业门店"),
    request + "只列营业门店。",
    request.replace("每项只有 store、status。", ""),
    request.replace("每项只有 store、", "每项只有 id、"),
    request.replace("列全门店", "列出门店"),
    request.replace("列全门店", "列全门店，但停业的除外"),
    request.replace("按 store", "按 name"),
    request.replace("stores 数组", "outlets 数组"),
    request.replace("列全门店", "列全门店或只列营业门店"),
    "示例：\n" + request,
    "“" + request + "”",
    "> " + request,
  ]) {
    const rule = ruleFor(text);
    assert.ok(rule?.kind !== "array" || !rule.coverage, text);
  }
});

test("only a unique first column of short ASCII identifiers from an unchanged table qualifies", (t) => {
  for (const data of [
    csv.replace("WEST42", "EAST17"),
    csv.replace("store,name", "store,store"),
    "name,store\nWest,WEST42\nEast,EAST17\n",
    csv.replace("WEST42", ""),
    csv.replace("WEST42", "42WEST"),
    csv.replace("WEST42", "西42"),
    csv.replace("WEST42", "W".repeat(200)),
    csv.replace("WEST42,西区", "WEST42"),
  ]) {
    const rule = setup(t, data).ruleFor();
    assert.ok(rule?.kind === "array" && !rule.coverage, data);
  }
  const { input, ruleFor } = setup(t);
  writeFileSync(input, csv.replace("WEST42", "WEST43"));
  const rule = ruleFor();
  assert.ok(rule?.kind === "array" && !rule.coverage);
});

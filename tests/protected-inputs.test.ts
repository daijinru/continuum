import test from "node:test";
import assert from "node:assert/strict";
import { protectedNames } from "../apps/api/src/protected-inputs.ts";
test("only explicit, scoped, non-output source directives are eligible", () => {
  const p = (s: string) =>
    protectedNames(s + "。请保留其他文件原样。", ["Result.json"]);
  assert.deepEqual(p("请用 records.csv 计算总数"), ["records.csv"]);
  assert.deepEqual(p("根据 minutes.md 和 notes.txt 生成 result.json"), [
    "minutes.md",
    "notes.txt",
  ]);
  assert.deepEqual(p("请根据 a.csv、b.csv 和 c.txt 计算。使用 result.json"), [
    "a.csv",
    "b.csv",
    "c.txt",
  ]);
  assert.deepEqual(
    protectedNames(
      "Read data.tsv and list.txt. Leave the input files unchanged.",
      [],
    ),
    ["data.tsv", "list.txt"],
  );
  assert.deepEqual(
    protectedNames(
      "Use rows.csv to generate a report.\nKeep source files unchanged.",
      [],
    ),
    ["rows.csv"],
  );
  assert.deepEqual(p("根据 a.csv 核对。用 附件 和 missing.txt 输出"), [
    "a.csv",
  ]);
  for (const ignored of [
    "用 record.csv 可以吗",
    "示例：请根据 a.csv",
    "“读取 a.csv”",
    "> 用 a.csv",
    "用 ../data.csv",
    "请使用 /tmp/input.csv",
    "请用 secret.txt",
    "读取 Token.json",
    "用 data.csv。禁止读取该文件",
    "使用 result.json",
    "生成 input.csv 文件",
    "用 records.csv.exe",
    "根据 a.csv/../b.txt",
    "\x60\x60\x60\n用 a.csv\n\x60\x60\x60\n",
  ])
    assert.deepEqual(p(ignored), [], ignored);
  assert.deepEqual(
    protectedNames("请用 data.csv 计算。原文：保留其他文件原样。", []),
    [],
  );
  assert.deepEqual(
    protectedNames("用 a.csv 核对。不要保留其他文件原样。", []),
    [],
  );
});

test("an instruction to verify a business fact still identifies the sources", () => {
  const check = (s: string) =>
    protectedNames(s + "。交付 report.json。请保留其他文件原样。", [
      "report.json",
    ]);
  assert.deepEqual(
    check("根据 tickets.csv 和 hours.csv 检查客服首次响应是否超时"),
    ["tickets.csv", "hours.csv"],
  );
  assert.deepEqual(
    check(
      "仅根据 specs.txt、addenda.txt 和 demos.txt，核实截至 2027-04-30 各厂商的正式产品是否支持离线编辑和批量导出",
    ),
    ["specs.txt", "addenda.txt", "demos.txt"],
  );
  assert.deepEqual(check("请用 orders.csv 检查数量是否一致"), ["orders.csv"]);
  assert.deepEqual(check("基于 input.tsv，核对每项费用是否符合规定"), [
    "input.tsv",
  ]);
  for (const text of [
    "是否根据 tickets.csv 检查客服是否超时",
    "根据 tickets.csv 是否检查超时记录",
    "根据 tickets.csv 检查是否可以读取账单",
    "根据 tickets.csv 检查我是否有权限打开记录",
    "根据 tickets.csv 核实你是否支持此任务",
    "根据 tickets.csv 核实 Bot 是否支持此任务",
    "根据 tickets.csv 检查客服是否超时？",
    "根据 tickets.csv 核实客服是否超时吗",
    "根据 tickets.csv 检查客服是否超时，等我确认",
    "根据 tickets.csv 检查客服是否超时。禁止读取它",
    "根据 tickets.csv 检查客服是否超时或是否存在异议",
    "如果方便，根据 tickets.csv 核实客服是否超时",
    "建议根据 tickets.csv 核实客服是否超时",
    "仅根据 ../tickets.csv 检查客服是否超时",
    "根据 secret.csv 核实客服是否超时",
    "示例：根据 tickets.csv 检查客服是否超时",
    "“根据 tickets.csv 检查客服是否超时”",
    "> 根据 tickets.csv 检查客服是否超时",
  ])
    assert.deepEqual(check(text), [], text);
  assert.deepEqual(
    protectedNames("根据 a.csv 检查账目是否一致。交付 b.json。", ["b.json"]),
    [],
  );
});

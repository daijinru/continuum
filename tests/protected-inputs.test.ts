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
  assert.deepEqual(p("根据 a.csv 核对。用 附件 和 missing.txt 输出"), ["a.csv"]);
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

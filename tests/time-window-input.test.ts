import test from "node:test";
import assert from "node:assert/strict";
import { timeWindowInput } from "../apps/api/src/time-window-evidence.ts";

test("only an explicit source and one unambiguous time limit qualify", () => {
  assert.deepEqual(
    timeWindowInput(
      "@Analyst 请用 click.csv 统计 2 小时内的订单（含第 2 小时整）。",
    ),
    { name: "click.csv", seconds: 7200 },
  );
  assert.deepEqual(
    timeWindowInput("Use orders.tsv to find arrivals within 30 minutes."),
    { name: "orders.tsv", seconds: 1800 },
  );
  for (const text of [
    "如果资料充足，请用 report.csv 核对 24 小时内的异常。",
    "例如：\n请根据 a.csv 统计 1 小时内的通话。",
    "请根据 a.csv 统计 2 小时内的通话。另看 b.tsv。",
    "请根据 a.csv 统计 2 小时内的通话。另统计 4 小时内的数据。",
    "请用 a.csv 统计 1.5 小时内的通话。",
    "请用 a.csv 统计 0 小时内的通话。",
    "请用 a.csv 统计 2 小时内的通话。交付 a.csv。",
    "请用 a.csv 核对 3 小时内的记录。不要读取 a.csv。",
    "根据 a.csv 统计 3 小时内回访。请勿打开本地文件。",
    "请用 token.csv 统计 1 小时内的通话。",
    "请用 ../a.csv 核对 2 小时内的通话。",
    "请用 folder/a.csv 核对 2 小时内的通话。",
    "请用 /a.csv 核对 2 小时内的通话。",
    "“请用 a.csv 统计 2 小时内的通话。”",
    "> 请根据 a.csv 核对 2 小时内的通话。",
    "请核对 24 小时内的数据。提交 out.csv。",
    "Please use a.csv to count events within 2 hours. Do not open a.csv.",
    "Analyze archive.csv, count events within 1 hour and 30 minutes.",
  ])
    assert.equal(timeWindowInput(text), undefined, text);
});

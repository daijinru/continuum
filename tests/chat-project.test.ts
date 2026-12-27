import test from "node:test";
import assert from "node:assert/strict";
import { mayRequestProjectDefault } from "../packages/contracts/src/chat-project.ts";

test("ordering and per-event arithmetic in a file assignment are not project defaults", () => {
  for (const text of [
    "请把 tasks.csv 分配给职员。只能依次往后排，不回填空档。提交 roster.json。",
    "按顺序往后排。交付 agenda.csv。",
    "修复计费。每次会话先减去免费秒数，再按分钟计费。仅修改 rules.ts。",
    "调整代码 fee.js。每次交易扣除手续费。",
    "修复计费。每次会话先减去免费秒数，再按分钟计费。只替换 rule.mjs 里的运算符。",
    "根据账单核算每次调用收取的费用。交付 invoice.json。",
  ])
    assert.equal(mayRequestProjectDefault(text), false, text);
});

test("uncertain instructions and mixed project defaults retain the memory decision", () => {
  for (const text of [
    "每次会话都使用这里。",
    "往后排班用我选的项目。",
    "每次都在这里交付 roster.json。",
    "以后每次会话都用这个目录，修复 fee.js。",
    "按顺序往后排。交付 agenda.csv。记住以后用这个项目。",
    "修复 fee.js。每次会话先减去免费秒数，往后改用这个项目。",
    "按顺序往后排，再切换到当前项目。交付 agenda.csv。",
    "每次会话先减去免费秒数。",
    "Use this workspace for future tasks. Generate summary.csv.",
    "Default to this project for invoices.",
  ])
    assert.equal(mayRequestProjectDefault(text), true, text);
});

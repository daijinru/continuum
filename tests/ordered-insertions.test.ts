import assert from "node:assert/strict";
import test from "node:test";
import {
  approvedEdits,
  clausesMatch,
  insertionPairs,
  misplaced,
} from "../apps/api/src/ordered-insertions.ts";

const title = "# 器材借用须知";
const anchor = "归还时清点配件。";
const added = "请保留借用凭条。";
const other = "损坏时联系前台。";
const base = `${title}\n[KQ] ${anchor}\n[RV] ${other}`;
const before = `批次 7 已批准。在 KQ 前插入 TW「${added}」`;
const after = `批次 7 已批准。在 KQ 后插入 TW「${added}」`;

function document(...lines: string[]) {
  return [title, ...lines.map((line, index) => `${index + 1}. ${line}`)].join(
    "\n",
  );
}

test("before and after require opposite adjacency, without storing source text", () => {
  const left = insertionPairs(base, before);
  const right = insertionPairs(base, after);
  assert.equal(left.length, 1);
  assert.equal(right.length, 1);
  assert.deepEqual(left[0], [right[0][1], right[0][0]]);
  for (const digest of [...left[0], ...right[0]]) {
    assert.equal(typeof digest, "string");
    assert.doesNotMatch(digest, /[\p{Script=Han}「」]/u);
  }
  const a = document(added, anchor, other);
  const b = document(anchor, added, other);
  assert.equal(misplaced(a, left), false);
  assert.equal(misplaced(a, right), true);
  assert.equal(misplaced(b, left), true);
  assert.equal(misplaced(b, right), false);
  assert.equal(misplaced(document(anchor, other, added), right), true);
});

test("numeric batch order selects the final wording of both clauses", () => {
  const updated = "归还时核对序列号。";
  const receipt = "请保留电子凭条。";
  const edits = [
    `批次 10 已批准。将 KQ 替换为「${updated}」`,
    "批次 2 已批准。将 KQ 替换为「核对配件清单。」",
    "批次 15 已撤回。删除 KQ。",
    `批次 12 已批准。将 TW 替换为「${receipt}」`,
    "批次 14 待批准。将 TW 替换为「打印纸质收据。」",
    before,
  ];
  const pairs = insertionPairs(base, edits.join("\n"));
  assert.equal(pairs.length, 1);
  assert.equal(misplaced(document(receipt, updated, other), pairs), false);
  assert.equal(misplaced(document(updated, receipt, other), pairs), true);
  assert.equal(misplaced(document(anchor, added, other), pairs), false);
});

test("missing or repeated clause text gives no position verdict", () => {
  const pairs = insertionPairs(base, before);
  for (const text of [
    document(anchor, other),
    document(added, other),
    document(anchor, anchor, added, other),
    document(anchor, added, added, other),
    document(anchor, added.replace("。", "！"), other),
  ])
    assert.equal(misplaced(text, pairs), false, text);
});

test("unapproved, ambiguous or conflicting edits cannot establish a violation", () => {
  const reversed = document(anchor, added, other);
  for (const edits of [
    before.replace("已批准", "已撤回"),
    before.replace("已批准", "待批准"),
    before.replace("前插入", "附近插入"),
    before.replace("KQ", "ZX"),
    before.replace("TW", "RV"),
    `${before}\n批次 7 已批准。删除 RV。`,
    `${before}\n批次 9 已批准。删除 TW。`,
    `${before}\n批次 9 已批准。删除 KQ。`,
  ])
    assert.equal(
      misplaced(reversed, insertionPairs(base, edits)),
      false,
      edits,
    );
});

test("clause coverage checks final approved wording independently of insertion order", () => {
  const old = "核对配件清单。";
  const updated = "归还时核对序列号。";
  const edits = [
    `批次 10 已批准。将 KQ 替换为「${updated}」`,
    `批次 2 已批准。将 KQ 替换为「${old}」`,
    "批次 12 已撤回。删除 RV。",
    "批次 15 待批准。将 TW 替换为「改用纸质凭条。」",
    before,
  ].join("\n");
  const rule = approvedEdits(base, edits);
  assert.ok(rule?.clauses);
  assert.equal(rule.pairs.length, 1);
  assert.doesNotMatch(JSON.stringify(rule), /[\p{Script=Han}「」]/u);
  const ordered = document(added, updated, other);
  const reversed = document(updated, added, other);
  assert.equal(clausesMatch(ordered, rule.clauses), true);
  assert.equal(clausesMatch(reversed, rule.clauses), true);
  assert.equal(misplaced(reversed, rule.pairs), true);
  for (const text of [
    document(added, updated),
    document(added, updated, updated),
    document(added, updated, other, other),
    document(added, updated.replace("。", "！"), other),
    document(added, anchor, other),
    document(added, old, other),
  ])
    assert.equal(clausesMatch(text, rule.clauses), false, text);
});

test("approved deletions and replacements still constrain documents without insertions", () => {
  const edits = [
    "批次 1 已批准。删除 RV。",
    `批次 2 已批准。把 KQ 替换为「${added}」`,
    "批次 3 已撤回。删除 KQ。",
  ].join("\n");
  const rule = approvedEdits(base, edits);
  assert.ok(rule?.clauses);
  assert.deepEqual(rule.pairs, []);
  assert.equal(clausesMatch(document(added), rule.clauses), true);
  assert.equal(clausesMatch(document(added, other), rule.clauses), false);
  assert.equal(clausesMatch(document(anchor), rule.clauses), false);
});

test("repeated deletions and ambiguous batches or wording do not pin a clause set", () => {
  for (const edits of [
    "批次 1 已批准。删除 RV、RV。",
    "批次 1 已批准。删除 RV。\n批次 2 已批准。删除 RV。",
    `${before}\n批次 7 已批准。删除 RV。`,
    `批次 1 已批准。将 KQ 替换为「${other}」`,
    before.replace("前插入", "附近插入"),
  ])
    assert.equal(approvedEdits(base, edits)?.clauses, undefined, edits);
});

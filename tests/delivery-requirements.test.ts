import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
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

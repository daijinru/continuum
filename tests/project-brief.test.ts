import assert from "node:assert/strict";
import test from "node:test";
import {
  assignmentIntro,
  initialProjectBrief,
} from "../apps/api/src/project-brief.ts";

const request = "请读取本地文档。\n验收条件\n按文档整理。";
const terms = "\n验收条件\n第一项和第二项。\n约束\n只在本机操作。\n附加说明";
const profile = "Bot: Analyst\n职责：审阅\n专属记忆：只在本地操作。\n";
const original = assignmentIntro + request + terms;
test("the same scoped request comes first, with all role and acceptance details retained once", () => {
  for (const text of [request, "@Analyst " + request]) {
    const result = initialProjectBrief(text, request, original, profile);
    assert.ok(result);
    assert.ok(result.startsWith(request + "\n\nContinuum 执行设置"));
    assert.equal(result.split(profile).length, 2);
    assert.equal(result.split(terms).length, 2);
    assert.equal(result.split(request).length, 2);
    assert.doesNotMatch(result, /登记步骤已完成/);
  }
});
test("do not reframe partial, altered or unverified assignments as the original user request", () => {
  for (const text of [
    undefined,
    "",
    request + "还有附件",
    "来自别处" + request,
  ]) {
    assert.equal(
      initialProjectBrief(text, request, original, profile),
      undefined,
    );
  }
  for (const value of [
    original.slice(1),
    assignmentIntro + "摘要\n" + request + terms,
    assignmentIntro + request + "其他要求" + terms,
  ]) {
    assert.equal(
      initialProjectBrief(request, request, value, profile),
      undefined,
    );
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { protectedTestPath } from "../apps/api/src/test-file-comparison.ts";

test("only the exact named sandbox test and an explicit preservation instruction can add a test file", () => {
  const path = "fare.test.mjs";
  const guard = "仅修改源码，不改测试。";
  const command = "验收命令是 node --test " + path;
  const pick = (text: string, argv = ["node", "--test", path]) =>
    protectedTestPath(text, argv);
  assert.equal(pick(guard + command + " 。"), path);
  assert.equal(pick("不得修改测试。" + command), path);
  assert.equal(
    pick("请不要修改测试文件。测试命令：node --test fare.test.mjs"),
    path,
  );
  assert.equal(
    pick(
      "Keep the test file unchanged.\nTest command: node --test fare.test.mjs",
    ),
    path,
  );
  for (const value of [
    command,
    guard,
    "是否不改测试？" + command,
    guard + "示例：\n" + command,
    guard + "> " + command,
    "“" + guard + command + "。”",
    "不要读取测试文件。" + guard + command,
    "不得读取测试文件。不得修改测试。" + command,
    guard + "修改测试。" + command,
    guard + command + "。" + command,
    guard + "验收命令是 node --test other.test.mjs",
    guard + command + " --watch",
    guard + "\n\x60\x60\x60\n" + command + "\n\x60\x60\x60",
  ])
    assert.equal(pick(value), undefined, value);
  for (const file of [
    "../fare.test.mjs",
    "/tmp/fare.test.mjs",
    "token.test.js",
    "dir/thing.test.js",
    "--require",
    "*.test.js",
    "unrelated.js",
    ".hidden.test.js",
    "file.test.mjs;pwd",
  ]) {
    const argv = ["node", "--test", file];
    assert.equal(
      pick(guard + "验收命令是 " + argv.join(" "), argv),
      undefined,
      file,
    );
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../apps/api/src/db.ts";
import { canMove, redact } from "../packages/agent-core/src/index.ts";
test("数据库迁移可重复打开，同时只允许一个服务持有数据目录", () => {
  const path = mkdtempSync(join(tmpdir(), "continuum-"));
  const db = new Store(path);
  assert.throws(() => new Store(path));
  db.close();
  const reopened = new Store(path);
  assert.equal(reopened.all("SELECT * FROM schema_migrations").length, 24);
  reopened.close();
});
test("终态和未知态转换，凭据脱敏", () => {
  assert.equal(canMove("succeeded", "running"), false);
  assert.equal(canMove("unknown", "succeeded"), true);
  assert.equal(redact("token=abcdef"), "token=[已隐藏]");
});

test("配置名查询在命令和 JSON 预览中保持可见，真实赋值仍然遮盖", () => {
  for (const quoted of ["'^EXAMPLE_TOKEN='", '"^EXAMPLE_TOKEN="', "'\"'\"'^EXAMPLE_TOKEN='\"'\"'"]) {
    const command = "rg -q " + quoted + " .env.local";
    for (const preview of [command, JSON.stringify({ command })]) {
      assert.equal(redact(preview), preview);
    }
    assert.equal(redact(command + " && echo token=fixture-value"), command + " && echo token=[已隐藏]");
  }
  for (const command of [
    "rg -q '^EXAMPLE_TOKEN=fixture-value' .env.local",
    "rg -q '^EXAMPLE_TOKEN='fixture-value .env.local",
    "rg -q '^EXAMPLE_TOKEN=' .env.local && rg -q '^OTHER_TOKEN=fixture-value' .env.local",
    "password=\"rg -q '^EXAMPLE_TOKEN=' fixture-value\"",
  ]) {
    assert.ok(!redact(command).includes("fixture-value"));
  }
});

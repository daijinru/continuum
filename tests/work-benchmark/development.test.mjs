import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { development } from "./development.mjs";

// Run only checked-in fixture text, never a model's candidate patch.
for (const task of development)
  test(
    task.id + " reproduces the defect and verifies the reference fix",
    (t) => {
      const path = mkdtempSync(join(tmpdir(), "ct-reference-"));
      t.after(() => rmSync(path, { recursive: true, force: true }));
      const [node, ...args] = task.check;
      assert.equal(node, "node");
      for (const [files, expected] of [
        [task.inputs, 1],
        [task.expected, 0],
      ]) {
        for (const [name, text] of Object.entries(files))
          writeFileSync(join(path, name), text);
        const run = spawnSync(process.execPath, args, {
          cwd: path,
          env: {},
          encoding: "utf8",
          timeout: 10000,
        });
        assert.equal(run.status, expected, run.stdout + run.stderr);
        if (expected) assert.match(run.stdout, /AssertionError/);
      }
    },
  );

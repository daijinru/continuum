import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { selectTasks } from "./catalog.mjs";

const files = ["policy.mjs", "service.mjs"];
const suite = "service.test.mjs";
// Run only the checked-in sources, reference fixes and original test suite.
// No candidate workspace, file name or command is accepted from a live run.
for (const id of ["36", "37", "38", "39", "40"]) {
  test(id + " reproduces both defects and needs both reference fixes", (t) => {
    const [task] = selectTasks(id);
    assert.deepEqual(task.check, ["node", "--test", suite]);
    assert.deepEqual(Object.keys(task.inputs).sort(), [...files, suite]);
    assert.deepEqual(Object.keys(task.expected).sort(), files);
    for (const fixed of [[], [files[0]], [files[1]], files]) {
      const cwd = mkdtempSync(join(tmpdir(), "ct-linked-repair-"));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      writeFileSync(join(cwd, suite), task.inputs[suite]);
      for (const name of files) {
        const source = fixed.includes(name) ? task.expected : task.inputs;
        writeFileSync(join(cwd, name), source[name]);
      }
      const run = spawnSync(process.execPath, ["--test", suite], {
        cwd,
        env: {},
        encoding: "utf8",
        timeout: 10000,
      });
      assert.ifError(run.error);
      const output =
        task.id +
        " with " +
        (fixed.join(" + ") || "no fixes") +
        "\n" +
        run.stdout +
        run.stderr;
      const complete = fixed.length === files.length;
      assert.equal(run.status, complete ? 0 : 1, output);
      if (!complete) assert.match(run.stdout, /AssertionError/, output);
    }
  });
}

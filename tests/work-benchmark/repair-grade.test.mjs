import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gradeAttempt } from "./attempt.mjs";
import { selectTasks } from "./catalog.mjs";

const sources = ["policy.mjs", "service.mjs"];
const suite = "service.test.mjs";
const approved = {
  status: "completed",
  receipt: "result",
  route: "team",
  review: "passed",
  check: "passed",
};

// Keep each operator or method name as a separate part of these fixtures.
// Changing just that part must reproduce every byte of the reference fix.
function singleEdit(before, after) {
  const token = /(\.\w+(?=\()|[<>=!&|?+-]+)/;
  const parts = before.split(token);
  const fixed = after.split(token);
  const index = parts.findIndex((value, i) => value !== fixed[i]);
  assert.equal(index % 2, 1, "expected an operator or method replacement");
  parts[index] = fixed[index];
  assert.deepEqual(parts, fixed);
}

for (const id of ["36", "37", "38", "39", "40"]) {
  test(
    id + " needs both exact repairs, intact tests and independent approval",
    (t) => {
      const [task] = selectTasks(id);
      assert.deepEqual(Object.keys(task.inputs).sort(), [...sources, suite]);
      assert.deepEqual(Object.keys(task.expected).sort(), sources);
      assert.deepEqual(task.check, ["node", "--test", suite]);

      // Treat fixture code as opaque bytes. No candidate is executed here.
      const dir = mkdtempSync(join(tmpdir(), "ct-repair-grade-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const write = (name, data) => writeFileSync(join(dir, name), data);
      const lanes = ["team", "auto"];
      function check(...issues) {
        for (const lane of lanes) {
          const result = gradeAttempt(lane, task, dir, approved);
          assert.deepEqual(result.issues, issues);
          assert.equal(result.artifactPass, !issues.length);
          assert.equal(result.pass, !issues.length);
        }
      }

      for (const [name, data] of Object.entries({
        ...task.inputs,
        ...task.expected,
      }))
        write(name, data);
      check();
      for (const lane of lanes) {
        for (const change of [
          { status: "blocked" },
          { receipt: "problem" },
          { review: "failed" },
          { route: "single", review: undefined },
          { check: "failed" },
          { check: undefined },
        ]) {
          const result = gradeAttempt(lane, task, dir, {
            ...approved,
            ...change,
          });
          assert.equal(result.artifactPass, true);
          assert.equal(result.pass, false);
        }
      }

      for (const name of sources) {
        singleEdit(task.inputs[name], task.expected[name]);
        rmSync(join(dir, name));
        check("missing:" + name);
        write(name, task.inputs[name]);
        check("wrong:" + name);
        write(name, task.expected[name] + "\n");
        check("wrong:" + name);
        write(name, task.expected[name]);
      }
      write(suite, task.inputs[suite] + "\n");
      check("modified:" + suite);
      write(suite, task.inputs[suite]);
      write("scratch.tmp", "draft");
      check("unexpected-file");
    },
  );
}

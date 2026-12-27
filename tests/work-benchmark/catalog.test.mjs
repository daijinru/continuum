import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { requestedOutputs } from "../../apps/api/src/delivery-requests.ts";
import { protectedNames } from "../../apps/api/src/protected-inputs.ts";
import { original, extended, selectTasks } from "./catalog.mjs";
import { development } from "./development.mjs";
import { grade, score } from "./grade.mjs";
import { office } from "./office.mjs";
import { operations } from "./operations.mjs";

test("only the original twenty tasks run by default and opt-ins follow catalog order", () => {
  const baseline = [...operations, ...office, ...development];
  assert.equal(original.length, 20);
  assert.equal(baseline.length, original.length);
  baseline.forEach((task, index) => assert.equal(original[index], task));
  assert.deepEqual(selectTasks(), original);
  assert.equal(extended.length, 20);
  const catalog = [...original, ...extended];
  catalog.forEach(({ id }, index) => {
    assert.match(id, /^\d\d-[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(id.slice(0, 2), String(index + 1).padStart(2, "0"));
  });
  for (const ids of ["03,22", "22,03"])
    assert.deepEqual(selectTasks(ids), [original[2], extended[1]]);
  assert.deepEqual(selectTasks("21"), [extended[0]]);
});

test("task selection rejects duplicate, empty, malformed and unknown IDs", () => {
  for (const ids of [
    "",
    " ",
    "03,",
    ",21",
    "03,,22",
    "03,03",
    "22,03,22",
    "3",
    "2a",
    "00",
    "03,99",
  ])
    assert.throws(() => selectTasks(ids), JSON.stringify(ids));
});

for (const { id, request, inputs, expected } of extended.filter(
  (task) => !task.check,
)) {
  test(
    id + " exposes only the declared outputs and protects every source",
    () => {
      const names = [...Object.keys(inputs), ...Object.keys(expected)];
      for (const name of names) assert.match(name, /^[a-z0-9_-]+\.[a-z]+$/i);
      assert.equal(
        new Set(names.map((name) => name.toLowerCase())).size,
        names.length,
      );
      const outputs = requestedOutputs(request);
      assert.deepEqual(outputs, Object.keys(expected));
      const protectedFiles = protectedNames(
        request + "\n保留其他文件原样。",
        outputs,
      );
      assert.deepEqual(new Set(protectedFiles), new Set(Object.keys(inputs)));
    },
  );
}

function changeNumber(name, value) {
  if (name.endsWith(".csv")) {
    return value.replace(
      /(^|,)("?)(-?\d+(?:\.\d+)?)\2(?=,|\r?$)/m,
      (_, separator, quote, n) => separator + quote + (Number(n) + 1) + quote,
    );
  }
  let changed = false;
  return JSON.stringify(value, (_, n) => {
    if (changed || typeof n !== "number") return n;
    changed = true;
    return n + 1;
  });
}

// The first expansion covers reconciliations with two independently graded files.
for (const task of extended.slice(0, 5)) {
  test(
    task.id +
      " needs correct JSON and CSV, unchanged sources and no scratch files",
    (t) => {
      const { inputs, expected } = task;
      const sources = Object.keys(inputs);
      const outputs = Object.keys(expected);
      assert.ok(sources.length >= 3);
      assert.deepEqual(outputs.map((name) => name.split(".").at(-1)).sort(), [
        "csv",
        "json",
      ]);
      const dir = mkdtempSync(join(tmpdir(), "ct-catalog-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const write = (name, value) =>
        writeFileSync(
          join(dir, name),
          typeof value === "string" ? value : JSON.stringify(value),
        );
      const check = (...issues) => {
        const actual = grade(task, dir);
        assert.deepEqual(actual, issues);
        const approved = {
          status: "completed",
          receipt: "result",
          review: "passed",
        };
        assert.equal(score("team", approved, actual).pass, !issues.length);
      };
      for (const name of sources) write(name, inputs[name]);
      write(outputs[0], expected[outputs[0]]);
      check("missing:" + outputs[1]);
      write(outputs[1], expected[outputs[1]]);
      check();
      for (const name of sources) {
        write(name, inputs[name] + "\n");
        check("modified:" + name);
        write(name, inputs[name]);
      }
      for (const name of outputs) {
        write(name, changeNumber(name, expected[name]));
        check("wrong:" + name);
        write(name, expected[name]);
      }
      write("scratch.tmp", "draft");
      check("unexpected-file");
    },
  );
}

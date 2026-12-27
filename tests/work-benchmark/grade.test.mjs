import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grade, score } from "./grade.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ct-grade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("a real delivery requires every output and a correct business value", (t) => {
  const dir = fixture(t);
  const task = {
    inputs: { "sku.csv": "A,10" },
    expected: { "order.json": { sku: "A", units: 10 }, "note.txt": "A" },
  };
  writeFileSync(join(dir, "sku.csv"), "A,10");
  writeFileSync(join(dir, "order.json"), '{"units":0,"sku":"A"}');
  assert.deepEqual(grade(task, dir), ["wrong:order.json", "missing:note.txt"]);
  writeFileSync(join(dir, "order.json"), '{"units":10,"sku":"A"}');
  writeFileSync(join(dir, "note.txt"), "A\r\n");
  assert.deepEqual(grade(task, dir), []);
});
test("rejects a substituted file, broken JSON and changed evidence", (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, "raw.txt"), "new");
  symlinkSync("raw.txt", join(dir, "copy.txt"));
  writeFileSync(join(dir, "items.json"), "oops");
  assert.deepEqual(
    grade(
      {
        inputs: { "raw.txt": "old" },
        expected: { "copy.txt": "new", "items.json": [] },
      },
      dir,
    ),
    ["modified:raw.txt", "invalid:copy.txt", "invalid:items.json"],
  );
});
test("a code fix must preserve surrounding whitespace", (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, "rule.mjs"), "  x();\n");
  assert.deepEqual(
    grade(
      { inputs: { "rule.mjs": "y();\n" }, expected: { "rule.mjs": "x();\n" } },
      dir,
    ),
    ["wrong:rule.mjs"],
  );
});
test("separate correct artifacts from blocked runs, negative reviews and missing project checks", () => {
  const run = { status: "completed", receipt: "result", review: "passed" };
  assert.deepEqual(score("team", run, []), { artifactPass: true, pass: true });
  for (const partial of [
    { status: "blocked" },
    { receipt: "problem" },
    { review: "flagged" },
    { review: "unconfirmed" },
    { check: "missing" },
  ])
    assert.deepEqual(score("team", { ...run, ...partial }, []), {
      artifactPass: true,
      pass: false,
    });
  assert.equal(score("team", run, ["wrong:file"]).pass, false);
  assert.equal(score("claude", { status: "completed" }, []).pass, true);
});

test("twenty unique assignments reject original inputs alone and accept known deliveries", async (t) => {
  const { operations } = await import("./operations.mjs");
  const { office } = await import("./office.mjs");
  const { development } = await import("./development.mjs");
  const cases = [...operations, ...office, ...development];
  assert.equal(cases.length, 20);
  cases.forEach((item, i) => {
    assert.equal(item.id.slice(0, 2), String(i + 1).padStart(2, "0"));
    const dir = fixture(t);
    const write = (files) => {
      for (const [name, data] of Object.entries(files)) {
        assert.match(name, /^(?:[a-z0-9_-]+\.)+[a-z]+$/i);
        writeFileSync(
          join(dir, name),
          typeof data === "string" ? data : JSON.stringify(data),
        );
      }
    };
    write(item.inputs);
    assert.ok(grade(item, dir).length > 0, item.id);
    write(item.expected);
    assert.deepEqual(grade(item, dir), [], item.id);
  });
});

test("Main Bot checks exactly the named outputs for all sixteen non-code requests", async () => {
  const { requestedOutputs } = await import(
    "../../apps/api/src/delivery-checks.ts"
  );
  const { operations } = await import("./operations.mjs");
  const { office } = await import("./office.mjs");
  for (const { id, request, expected } of [...operations, ...office])
    assert.deepEqual(requestedOutputs(request), Object.keys(expected), id);
});

test("automatic work needs a receipt and cannot skip required review", () => {
  const result = { status: "completed", route: "single", receipt: "result" };
  assert.equal(score("auto", result, []).pass, true);
  assert.equal(
    score("auto", { ...result, receipt: "problem" }, []).pass,
    false,
  );
  assert.equal(
    score("bot", { ...result, receipt: "question" }, []).pass,
    false,
  );
  assert.equal(score("auto", { ...result, route: "team" }, []).pass, false);
  assert.equal(
    score("auto", { ...result, check: "missing" }, [], true).pass,
    false,
  );
  assert.equal(
    score("auto", { ...result, route: "team", review: "passed" }, [], true)
      .pass,
    false,
  );
  assert.equal(
    score(
      "auto",
      { ...result, route: "team", check: "passed", review: "passed" },
      [],
      true,
    ).pass,
    true,
  );
});

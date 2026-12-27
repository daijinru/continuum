import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extended } from "./catalog.mjs";
import { grade, score } from "./grade.mjs";

function delivery(t, task) {
  const dir = mkdtempSync(join(tmpdir(), "ct-decisions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, data) =>
    writeFileSync(
      join(dir, name),
      typeof data === "string" ? data : JSON.stringify(data),
    );
  const check = (...issues) => {
    const result = grade(task, dir);
    assert.deepEqual(result, issues);
    const approved = {
      status: "completed",
      receipt: "result",
      review: "passed",
    };
    assert.deepEqual(score("team", approved, result), {
      artifactPass: !issues.length,
      pass: !issues.length,
    });
  };
  const files = { ...task.inputs, ...task.expected };
  for (const [name, data] of Object.entries(files)) write(name, data);
  check();
  return (name, value) => {
    if (value === undefined) rmSync(join(dir, name));
    else write(name, value);
    const reason =
      value === undefined
        ? "missing"
        : Object.hasOwn(task.inputs, name)
          ? "modified"
          : "wrong";
    check(reason + ":" + name);
    write(name, files[name]);
  };
}

// Reuse genuine but superseded, withdrawn or expired records for the same
// subject. Change the citations alone to isolate them from the decision.
const cases = [
  {
    number: 26,
    evidence: ["reviews.txt"],
    key: "store",
    subject: "K1",
    stale: ["R12"],
    privateText: "SEC-101",
  },
  {
    number: 27,
    evidence: ["signoff.csv", "freezes.txt"],
    key: "batch",
    subject: "D2",
    stale: ["S04", "S05"],
    privateText: "blue",
  },
  {
    number: 28,
    evidence: ["minutes.csv", "changes.csv"],
    key: "action",
    subject: "A1",
    stale: ["C1", "C3", "M1"],
    privateText: "INTERNAL-08",
  },
  {
    number: 29,
    evidence: ["drafts.csv"],
    key: "topic",
    subject: "K4",
    stale: ["N41"],
    privateText: "工单-X54",
  },
  {
    number: 30,
    evidence: ["replies.csv"],
    key: "seat",
    subject: "I05",
    stale: ["R05"],
    privateText: "紫杉预留组",
  },
];

for (const { number, evidence, key, subject, stale, privateText } of cases) {
  test(
    number +
      " requires ordered decisions, original evidence and a safe external copy",
    (t) => {
      const task = extended.find((item) => item.id.startsWith(number + "-"));
      assert.ok(task, "missing decision task " + number);
      const sources = Object.keys(task.inputs);
      assert.equal(sources.length, 3);
      const outputs = Object.keys(task.expected);
      assert.equal(outputs.length, 2);
      const [json, text] = outputs;
      assert.match(json, /\.json$/);
      assert.match(text, /\.txt$/);
      const record = task.expected[json];
      const field = Object.keys(record).find((key) =>
        Array.isArray(record[key]),
      );
      assert.ok(field, "expected a top-level decision array");
      const rows = record[field];
      assert.ok(rows.length >= 3);
      // Mentions inside notices or comments cannot establish a source ID.
      const ids = new Set(
        evidence.flatMap(
          (name) => task.inputs[name].match(/^[A-Z]\d+(?=[ ,])/gm) ?? [],
        ),
      );
      for (const row of rows) {
        assert.ok(Array.isArray(row.sources));
        for (const id of row.sources)
          assert.ok(ids.has(id), "source not found: " + id);
      }
      for (const id of stale)
        assert.ok(ids.has(id), "stale example not found: " + id);
      assert.ok(
        Object.values(task.inputs).some((input) => input.includes(privateText)),
      );
      assert.ok(!task.expected[text].includes(privateText));
      const reject = delivery(t, task);
      reject(json);
      const changeRows = (items) => reject(json, { ...record, [field]: items });
      changeRows(rows.toReversed());
      changeRows(rows.slice(1));
      const cited = rows.find((row) => row.sources.length > 1);
      assert.ok(cited);
      const replaceSources = (target, sources) =>
        changeRows(
          rows.map((row) => (row === target ? { ...row, sources } : row)),
        );
      replaceSources(cited, []);
      replaceSources(cited, cited.sources.slice(1));
      replaceSources(
        rows.find((row) => row[key] === subject),
        stale,
      );
      reject(text);
      const lines = task.expected[text].trimEnd().split("\n");
      assert.ok(lines.length > 1);
      reject(text, lines.slice(0, -1).join("\n"));
      lines[1] += " " + privateText;
      reject(text, lines.join("\n"));
      for (const name of sources) reject(name, task.inputs[name] + "\n");
    },
  );
}

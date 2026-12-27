import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { selectTasks } from "./catalog.mjs";
import { grade, score } from "./grade.mjs";

// Each mutation leaves the schema intact. Test each output separately so a
// rejected companion file cannot hide an unchecked assignment or ledger.
const violations = {
  31({ orders }, csv) {
    // L4 was frozen exactly at noon.
    const order = orders.find((o) => o.order === "O2");
    order.picks.push({ lot: "L4", qty: 1 });
    order.short = 0;
    return csv.replace("L4,7", "L4,6");
  },
  32({ classes }, csv) {
    // The lesson fits but the room closes five minutes before cleanup ends.
    Object.assign(
      classes.find((c) => c.id === "T5"),
      { room: "R3", free: "12:05" },
    );
    return csv.trimEnd() + "\nR3,11:00,11:50,12:05,T5\n";
  },
  33({ steps }, csv) {
    // A finishes at 08:40. G needs 135 minutes of lag, not 134.
    Object.assign(
      steps.find((s) => s.id === "G"),
      { start: "10:54", end: "11:19" },
    );
    return csv.replace("10:55,11:20,G", "10:54,11:19,G");
  },
  34({ accepted, declined }, csv) {
    // Same loads and revenue, wrong tie-break. Separately count parcels as orders.
    accepted[accepted.indexOf("P09")] = "P10";
    declined[declined.indexOf("P10")] = "P09";
    return csv.replace("L3,2,8,10", "L3,3,8,10");
  },
  35({ sessions }, csv) {
    // Ignore a cancellation exactly at the inclusive cutoff.
    Object.assign(
      sessions.find((s) => s.slot === "A"),
      { confirmed: 10, free: 0 },
    );
    return csv.replace("G06,A,1,cancelled,10:00", "G06,A,1,confirmed,09:04");
  },
};

for (const [id, violate] of Object.entries(violations)) {
  test(id + " rejects an incorrect plan or ledger despite approval", (t) => {
    const [task] = selectTasks(id);
    const sources = Object.keys(task.inputs);
    assert.equal(sources.length, 3);
    for (const name of sources) assert.match(name, /\.csv$/);
    const outputs = Object.keys(task.expected);
    assert.equal(outputs.length, 2);
    const json = outputs.find((name) => name.endsWith(".json"));
    const csv = outputs.find((name) => name.endsWith(".csv"));
    assert.ok(json && csv);
    const dir = mkdtempSync(join(tmpdir(), "ct-planning-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const write = (name, value) =>
      writeFileSync(
        join(dir, name),
        typeof value === "string" ? value : JSON.stringify(value),
      );
    const check = (...expected) => {
      const issues = grade(task, dir);
      assert.deepEqual(issues, expected);
      const approved = {
        status: "completed",
        receipt: "result",
        review: "passed",
      };
      const pass = !expected.length;
      assert.deepEqual(score("team", approved, issues), {
        artifactPass: pass,
        pass,
      });
    };
    for (const name of sources) write(name, task.inputs[name]);
    write(json, task.expected[json]);
    check("missing:" + csv);
    write(csv, task.expected[csv]);
    check();
    const wrong = structuredClone(task.expected[json]);
    const incorrectCsv = violate(wrong, task.expected[csv]);
    write(json, wrong);
    check("wrong:" + json);
    write(json, task.expected[json]);
    write(csv, incorrectCsv);
    check("wrong:" + csv);
    write(csv, task.expected[csv]);
    for (const name of sources) {
      write(name, task.inputs[name] + "\n");
      check("modified:" + name);
      write(name, task.inputs[name]);
    }
    write("draft.tmp", "intermediate");
    check("unexpected-file");
  });
}

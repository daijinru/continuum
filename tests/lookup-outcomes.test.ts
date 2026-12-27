import assert from "node:assert/strict";
import test from "node:test";
import { LookupOutcomes } from "../packages/claude-adapter/src/lookup-outcomes.ts";
test("file lookups confirm only a single unambiguous outcome and consume failed attempts", () => {
  const calls = new LookupOutcomes(["Read", "Grep"]);
  calls.record("sample", "Read");
  calls.record("ambiguous", "Grep");
  calls.record("ambiguous", "Read");
  calls.record("disabled", "Glob");
  calls.record("wrong", "Edit");
  calls.record("malformed", "Read");
  calls.record("late", "Read");
  const done = (id: string, is_error?: unknown) => ({
    type: "tool_result",
    tool_use_id: id,
    is_error,
    content: "SECRET",
  });
  assert.deepEqual(
    calls.finish([
      done("disabled"),
      done("wrong"),
      done("ambiguous"),
      done("malformed", "false"),
      done("sample", true),
    ]),
    [{ lookup: "Read", outcome: "failed" }],
  );
  assert.deepEqual(calls.finish([done("sample"), done("malformed")]), []);
  calls.clear();
  assert.deepEqual(calls.finish([done("late")]), []);
});
test("conflicting result blocks and oversized identifiers do not become activity", () => {
  const calls = new LookupOutcomes(["Read", "Glob"]);
  calls.record("same", "Read");
  calls.record("x".repeat(5000), "Read");
  calls.record("glob", "Glob");
  calls.record("glob", "Glob");
  assert.deepEqual(
    calls.finish([
      { type: "tool_result", tool_use_id: "x".repeat(5000) },
      { type: "tool_result", tool_use_id: "same" },
      { type: "tool_result", tool_use_id: "same", is_error: true },
      { type: "tool_result", tool_use_id: "glob", content: "not a path" },
    ]),
    [{ lookup: "Glob", outcome: "completed" }],
  );
});

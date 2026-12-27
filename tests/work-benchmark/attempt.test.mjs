import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gradeAttempt } from "./attempt.mjs";

test("successful grading still separates a correct artifact from a missing code review", (t) => {
  const path = mkdtempSync(join(tmpdir(), "ct-attempt-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const task = { inputs: {}, expected: {}, check: ["node", "--test"] };
  const result = { status: "completed", route: "single", receipt: "result" };
  assert.deepEqual(gradeAttempt("auto", task, path, result), {
    ...result,
    issues: [],
    artifactPass: true,
    pass: false,
  });
});

test("grading errors retain the actual route and measured work without exposing paths", () => {
  // Reading a directory below a regular file fails even when running as root.
  const path = join(import.meta.filename, "private-project");
  const measured = {
    route: "single",
    models: ["fixture"],
    calls: 1,
    tokens: 9,
    usage: [
      {
        provider: "codex",
        model: "fixture",
        role: "writer",
        actor: "main",
        input: 7,
        cachedInput: 3,
        output: 2,
        total: 9,
        ms: 42,
        retry: false,
        fallback: false,
      },
    ],
  };
  const result = {
    ...measured,
    status: "completed",
    reason: path,
    receipt: "result",
  };
  const task = { inputs: {}, expected: {} };
  assert.deepEqual(gradeAttempt("auto", task, path, result), {
    ...measured,
    artifactPass: false,
    pass: false,
    status: "error",
    reason: "Runner failure",
  });
});

test("failed grading leaves the direct CLI route and unknown tokens intact", () => {
  const result = { models: [], calls: 1, tokens: null, usage: [] };
  const record = {
    route: "direct",
    ...gradeAttempt(
      "claude",
      { inputs: {}, expected: {} },
      import.meta.filename,
      result,
    ),
  };
  assert.equal(record.route, "direct");
  assert.equal(record.tokens, null);
  assert.equal(record.pass, false);
  assert.equal(record.artifactPass, false);
});

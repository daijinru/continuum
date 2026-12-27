import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Store } from "../apps/api/src/db.ts";
import { structured } from "../apps/api/src/main-model.ts";
import { execMeter, execTrace, workspaceUsage } from "../apps/api/src/usage.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "ct-plan-usage-"));
  const db = new Store(home);
  t.after(() => {
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    db,
    meter: execMeter(db, null),
    calls: () =>
      db
        .all(
          "SELECT input_tokens, output_tokens, cached_input, total, outcome FROM model_calls ORDER BY seq",
        )
        .map((row) => ({ ...row })),
  };
}

test("Codex planning reads cached input from the CLI without counting it twice", async (t) => {
  const { db, meter, calls } = fixture(t);
  writeFileSync(
    join(db.home, "codex"),
    `#!/bin/sh
[ "$1" = "exec" ] || exit 1
echo '{}' > answer.json
echo '{"type":"turn.completed","usage":{"input_tokens":23,"cached_input_tokens":7,"output_tokens":4,"reasoning_output_tokens":1}}'
`,
    { mode: 0o700 },
  );
  const env = process.env;
  process.env = { ...env, PATH: db.home };
  try {
    const details = new Map();
    await execTrace.run(details, () =>
      structured(
        "private assignment",
        {},
        meter,
        (raw) => raw,
        "light",
        "plan",
      ),
    );
    assert.deepEqual([...details.values()], [{ purpose: "plan", attempt: 1 }]);
    assert.equal(execTrace.getStore(), undefined);
  } finally {
    process.env = env;
  }
  assert.deepEqual(calls(), [
    {
      input_tokens: 23,
      output_tokens: 4,
      cached_input: 7,
      total: 27,
      outcome: "succeeded",
    },
  ]);
  assert.equal(workspaceUsage(db).conversation.total, 27);
});

test("planning snapshots stay monotone and each retry keeps its own reported details", (t) => {
  const { db, meter, calls } = fixture(t);
  meter.begin({ model: "first" }, "light");
  meter({ input: 20, output: 4, cachedInput: 11, total: 24 });
  meter({ input: 21, output: 6, cachedInput: 13, total: 27 });
  meter({ input: 1, output: 2, cachedInput: 0, total: 3 });
  meter({ input: -1, output: 40, total: 39 });
  meter.end(false);
  meter.begin({ model: "retry" }, "light");
  meter({ input: 4, output: 3, total: 7 });
  meter.end(true);
  meter.begin({ model: "unreported" }, "light");
  meter.end(false);
  meter.begin({ model: "bad-cache" }, "light");
  meter({ input: 1, output: 2, cachedInput: 2, total: 3 });
  meter.end(true);
  meter.begin({ model: "zero-cache" }, "light");
  meter({ input: 2, output: 0, cachedInput: 0, total: 2 });
  meter.end(true);
  assert.deepEqual(calls(), [
    {
      input_tokens: 21,
      output_tokens: 6,
      cached_input: 13,
      total: 27,
      outcome: "failed",
    },
    {
      input_tokens: 4,
      output_tokens: 3,
      cached_input: null,
      total: 7,
      outcome: "succeeded",
    },
    {
      input_tokens: null,
      output_tokens: null,
      cached_input: null,
      total: null,
      outcome: "failed",
    },
    {
      input_tokens: 1,
      output_tokens: 2,
      cached_input: null,
      total: 3,
      outcome: "succeeded",
    },
    {
      input_tokens: 2,
      output_tokens: 0,
      cached_input: 0,
      total: 2,
      outcome: "succeeded",
    },
  ]);
  assert.equal(workspaceUsage(db).conversation.total, 39);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const suite = fileURLToPath(
  new URL("../scripts/test-suite.ts", import.meta.url),
);

for (const fail of [false, true]) {
  test(
    "suite removes only its temporary root after " +
      (fail ? "failure" : "success"),
    (t) => {
      const parent = realpathSync(
        mkdtempSync(join(tmpdir(), "ct-suite-check-")),
      );
      t.after(() => rmSync(parent, { recursive: true, force: true }));
      const cwd = join(parent, "work");
      mkdirSync(cwd);
      const sentinel = join(parent, "sentinel");
      writeFileSync(sentinel, "keep this file");
      const tiny = join(cwd, "tiny.test.mjs");
      const record = join(cwd, "locations.json");
      writeFileSync(
        tiny,
        `
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("isolated child", () => {
  const root = realpathSync(tmpdir());
  const leftover = mkdtempSync(join(root, "leftover-"));
  writeFileSync(join(leftover, "data"), "temporary");
  symlinkSync(${JSON.stringify(sentinel)}, join(leftover, "link"));
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({ root, cwd: process.cwd() }));
  console.log("tiny suite output");
  assert.equal(${fail}, false, "intentional child failure");
});
`,
      );
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        TMPDIR: parent,
        TEMP: parent,
        TMP: parent,
      };
      // Let the nested runner start normally despite this outer node:test process.
      delete env.NODE_TEST_CONTEXT;
      const child = spawnSync(process.execPath, [suite, tiny], {
        cwd,
        env,
        encoding: "utf8",
        timeout: 15000,
      });
      assert.ifError(child.error);
      assert.equal(child.status, fail ? 1 : 0, child.stderr + child.stdout);
      assert.match(child.stdout, /tiny suite output/);
      if (fail) assert.match(child.stdout, /intentional child failure/);
      const locations = JSON.parse(readFileSync(record, "utf8"));
      assert.equal(locations.cwd, cwd);
      assert.equal(dirname(locations.root), parent);
      assert.equal(existsSync(locations.root), false);
      assert.deepEqual(readdirSync(parent).sort(), ["sentinel", "work"]);
      assert.equal(existsSync(tiny), true);
      assert.equal(readFileSync(sentinel, "utf8"), "keep this file");
    },
  );
}

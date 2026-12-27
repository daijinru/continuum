// Own only this invocation's temporary root. A fresh parent also covers
// fixtures that are abandoned when an assertion fails before teardown.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(resolve(tmpdir()), "ct-test-"));
const created = lstatSync(root, { bigint: true });
try {
  const result = spawnSync(
    process.execPath,
    ["--test", ...process.argv.slice(2)],
    {
      env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  process.exitCode =
    result.status ??
    (result.signal ? 128 + constants.signals[result.signal] : 1);
} finally {
  const current = lstatSync(root, { bigint: true, throwIfNoEntry: false });
  if (current) {
    if (
      !current.isDirectory() ||
      current.dev !== created.dev ||
      current.ino !== created.ino
    )
      throw new Error(
        "Suite temporary directory changed. Refusing to remove it.",
      );
    rmSync(root, { recursive: true, maxRetries: 3 });
  }
}

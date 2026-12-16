// Run from a trusted checkout, with the project and exact command supplied
// independently of any project file or model response.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { realpathSync, writeFileSync } from "node:fs";
import { identity, receiptPath } from "../apps/api/src/desktop-test.ts";

const singleRun = process.argv[2] === "--single-run";
const [flag, home, path, separator, ...args] = process.argv.slice(
  singleRun ? 3 : 2,
);
if (
  flag !== "--trust-local-code" ||
  !home ||
  !path ||
  separator !== "--" ||
  !args.length
)
  throw Error(
    "Usage: node scripts/authorize-desktop-test.ts [--single-run] --trust-local-code DATA_DIR PROJECT_DIR -- COMMAND ARG...",
  );
const db = new DatabaseSync(join(home, "continuum.sqlite"), { readOnly: true });
try {
  const directory = identity(realpathSync(path));
  const argv = JSON.stringify(args);
  const row = db
    .prepare(
      `SELECT id FROM project_checks c WHERE directory=? AND argv=? AND desktop=1
    AND once_only=1 AND NOT EXISTS(SELECT 1 FROM team_checks WHERE check_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM check_retries WHERE grant_id=c.id)`,
    )
    .get(directory, argv);
  if (!row)
    throw Error(
      "No matching unused desktop test. Check the project and every argument in Settings.",
    );
  const id = String(row.id);
  writeFileSync(
    receiptPath(home, id),
    JSON.stringify({ id, directory, argv, ...(singleRun && { singleRun }) }),
    { mode: 0o600, flag: "wx" },
  );
  console.log(
    singleRun
      ? "Local desktop test authorized for a single launch."
      : "Local desktop test authorized for one development plan including one correction.",
    id,
  );
} finally {
  db.close();
}

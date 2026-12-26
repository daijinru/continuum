import { opendirSync } from "node:fs";
import type { Row, Store } from "./db.ts";
import { folderStamp, inspectProduct, productPath } from "./work-products.ts";
import { parseMessageFilePaths } from "../../../packages/contracts/src/parse-message-files.ts";

// No traversal or directory snapshot. A nonempty folder cannot prove a file
// is new, even if the assistant calls it a deliverable in the final reply.
export function emptyTaskFolder(
  db: Store,
  run: Row,
  team: boolean,
  root: string,
) {
  const workspace = db.runWorkspace(run.id);
  const privateFolder = team
    ? db.one("SELECT 1 FROM document_workspaces WHERE workspace=?", workspace)
    : db.one(
        "SELECT 1 FROM managed_commissions WHERE goal_id=? AND workspace_id=?",
        run.goal_id,
        workspace,
      );
  if (!privateFolder) return;
  const stamp = folderStamp(root);
  if (!stamp) return;
  try {
    const dir = opendirSync(root, { bufferSize: 1 });
    try {
      if (!dir.readSync() && stamp === folderStamp(root)) return stamp;
    } finally {
      dir.closeSync();
    }
  } catch {
    return;
  }
}

export function producedDocuments(
  db: Store,
  origin: string,
  run: string,
  root: string,
  emptyFolder: string,
  locate: (db: Store, run: string) => string | undefined,
) {
  if (folderStamp(root) !== emptyFolder) return [];
  const sources = origin.startsWith("plan:")
    ? db.all(
        `SELECT r.id FROM team_dispatch t JOIN agent_runs r ON r.key=t.dispatch_key
   JOIN run_workspaces w ON w.run_id=r.id
   WHERE t.root=? AND r.status='succeeded' AND w.workspace_id=?
   ORDER BY t.position DESC LIMIT 16`,
        origin.slice(5),
        db.runWorkspace(run),
      )
    : [{ id: run }];
  const names = new Set<string>();
  const add = (ref: unknown) => {
    const path = productPath(root, ref);
    if (
      !path ||
      /[:`]/u.test(path) ||
      !/\.(?:csv|tsv|txt|md|markdown|json|pdf|xlsx|docx|pptx)$/i.test(path)
    )
      return;
    if (names.size < 64) names.add(path);
  };
  for (const source of sources) {
    if (locate(db, source.id) !== root) continue;
    const final = db.one(
      `SELECT substr(title,1,24000) reply FROM raw_events
   WHERE run_id=? AND type='agent.message' AND coalesce(json_extract(payload,'$.phase'),'')<>'commentary'
   AND json_extract(payload,'$.followup') IS NULL
   ORDER BY seq DESC LIMIT 1`,
      source.id,
    );
    if (final?.reply.includes(".")) {
      try {
        for (const ref of parseMessageFilePaths(final.reply)) add(ref);
      } catch {
        /* A malformed reply cannot block a completed run. */
      }
    }
    for (const row of db.all(
      `SELECT json_extract(payload,'$.path') path FROM raw_events
   WHERE run_id=? AND type='file.changed' AND json_extract(payload,'$.status')='completed'
   ORDER BY seq DESC LIMIT 32`,
      source.id,
    ))
      add(row.path);
  }
  const results = [];
  for (const path of names) {
    if (inspectProduct(root, path).state === "available")
      results.push({ path, stamp: "absent" });
    if (results.length === 8) break;
  }
  return results;
}

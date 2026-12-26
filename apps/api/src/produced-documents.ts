import { opendirSync } from "node:fs";
import type { Row, Store } from "./db.ts";
import {
  completedChanges,
  folderStamp,
  inspectProduct,
  productPath,
} from "./work-products.ts";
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
    ? db.one("SELECT 1 FROM shared_output_folders WHERE workspace=?", workspace)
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

// A successful Codex command can write a document without an edit event.
// At final review only, consider simple literal paths from that same writer.
// Do not run or forward a command, expand variables or list the directory.
function commandDocuments(db: Store, run: string, add: (ref: string) => void) {
  const rows = db.all(
    `SELECT substr(json_extract(e.payload,'$.command'),1,8192) command
     FROM raw_events e JOIN agent_runs a ON a.id=e.run_id
     JOIN team_dispatch t ON t.dispatch_key=a.key
     LEFT JOIN bot_task_reads ro USING(task_key)
     WHERE e.run_id=? AND a.provider='codex' AND ro.task_key IS NULL
       AND e.type='tool.completed' AND json_extract(e.payload,'$.status')='completed'
       AND json_extract(e.payload,'$.exitCode')=0
       AND json_type(e.payload,'$.command')='text'
     ORDER BY e.seq DESC LIMIT 16`,
    run,
  );
  for (const { command } of rows) {
    for (const token of command.split(/[\s"'<>;()]+/u))
      if (/^(?:\.\/)?[\p{L}\p{N}_-][\p{L}\p{N}_./-]{0,239}$/u.test(token))
        add(token);
  }
}

export function producedDocuments(
  db: Store,
  origin: string,
  run: string,
  root: string,
  emptyFolder: string,
  locate: (db: Store, run: string) => string | undefined,
  review = false,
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
    if (
      names.size >= 64 ||
      typeof ref !== "string" ||
      !/\.(?:csv|tsv|txt|md|markdown|json|pdf|xlsx|docx|pptx)$/i.test(ref)
    )
      return;
    const path = productPath(root, ref);
    if (path && !/[:`]/u.test(path)) names.add(path);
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
    for (const row of completedChanges(db, source.id).slice(0, 32))
      add(row.path);
  }
  if (review && !names.size) {
    for (const source of sources)
      if (locate(db, source.id) === root) commandDocuments(db, source.id, add);
  }
  const results = [];
  for (const path of names) {
    if (inspectProduct(root, path).state === "available")
      results.push({ path, stamp: "absent" });
    if (results.length === 8) break;
  }
  return results;
}

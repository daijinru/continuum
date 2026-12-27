import { Problem, now, uid, type Row, type Store } from "./db.ts";
import { deliveryParticipant } from "./delivery-participants.ts";
import { post } from "./main-messages.ts";
import { folderStamp, inspectProduct } from "./work-products.ts";
import { say } from "./language.ts";

import {
  reviewPair,
  projectRepairPair,
  reviewScopeIntact,
  retainedOutputs,
  retainedIntact,
  queueRecheck,
} from "./reviewed-repairs.ts";
import { repairEvidenceIntact } from "./repair-evidence.ts";
import type { Defect } from "./delivery-format.ts";
export type Gap = {
  path: string;
  stamp: string;
  version?: string;
  defect?: Defect;
};
const fix = {
  blank: "Write non-blank text.",
  "bad-json": "Fix the JSON syntax.",
  "extra-blank": "Remove blank lines between entries.",
  "wrong-heading": "Use the exact first line requested for this file.",
  "wrong-header": "Use the requested header names in the specified order.",
  "wrong-array": "Check the requested JSON array name, type and allowed fields.",
  "wrong-selection": "Include each item below its safety stock exactly once. Remove duplicates and items that need no purchase.",
  "wrong-coverage": "Include each identifier from the original table exactly once. Remove duplicates and unknown identifiers.",
  "wrong-adjustment": "Check the matching rows in both source tables and recalculate the adjusted amounts using the requested status and cutoff.",
  "wrong-total": "Recalculate the requested integer totals from the JSON rows. Check the amounts and their signs.",
  "wrong-fields": "Include all and only the requested fields in every JSON item.",
  "wrong-order": "Sort the JSON rows by the requested field in ascending dictionary order.",
  "wrong-mask": "Check the masked column, asterisk count and visible suffix on each line.",
  "wrong-clauses": "Check for missing or repeated clauses and match the wording and punctuation after approved edits.",
  "wrong-position": "Check the inserted clause against the requested neighboring clause before renumbering.",
  "bad-table": "Check quoting and make the column counts consistent.",
  "bad-text": "Write readable UTF-8 text.",
} as const;

// A single-run repair can continue only on the sole public writer.
function ownerRun(db: Store, origin: string, run: string) {
  if (!origin.startsWith("plan:")) return run;
  return db.one(
    `SELECT r.id FROM team_dispatch t JOIN agent_runs r ON r.goal_id=t.root AND r.key=t.dispatch_key
 WHERE t.root=? AND t.goal_id=t.root AND NOT EXISTS(SELECT 1 FROM team_verifications WHERE root=t.root)
 AND NOT EXISTS(SELECT 1 FROM bot_tasks other WHERE other.root=t.root AND other.goal_id<>t.root
 AND NOT EXISTS(SELECT 1 FROM bot_task_reads ro WHERE ro.task_key=other.task_key))`,
    origin.slice(5),
  )?.id;
}

// Snapshot only genuine holes at delivery. An inaccessible file or a link
// never has a stamp. The visible receipt remains immutable.
export function offerRepair(
  db: Store,
  origin: string,
  run: string,
  root: string,
  gaps: Gap[],
) {
  const workspace = db.runWorkspace(run);
  const pair = reviewPair(db, origin, workspace) ??
    projectRepairPair(db, origin, workspace, run, root);
  const owner = pair?.owner ?? ownerRun(db, origin, run);
  const stamp = folderStamp(root);
  if (
    !owner ||
    !stamp ||
    deliveryParticipant(db, owner, workspace, pair ? "author" : "public")?.root !== root
  )
    return;
  if (pair) {
    const kept = retainedOutputs(db, origin, root);
    if (
      !kept ||
      deliveryParticipant(db, pair.reviewer, workspace, "reader")?.root !== root
    )
      return;
    db.run(
      "INSERT INTO reviewed_repairs(root,owner,reviewer,retained) VALUES(?,?,?,?)",
      pair.root,
      owner,
      pair.reviewer,
      kept,
    );
  }
  const source = db.must("SELECT key FROM agent_runs WHERE id=?", owner).key;
  const material =
    db.one("SELECT material FROM file_repairs WHERE message=?", source)
      ?.material ?? source;
  db.run(
    "INSERT INTO file_repairs(origin,owner,workspace,folder,gaps,material) VALUES(?,?,?,?,?,?)",
    origin,
    owner,
    workspace,
    stamp,
    JSON.stringify(gaps),
    material,
  );
}

function current(db: Store, repair: Row) {
  const review = db.one(
    "SELECT * FROM reviewed_repairs WHERE owner=?",
    repair.owner,
  );
  const owner = deliveryParticipant(
    db,
    repair.owner,
    repair.workspace,
    review ? "author" : "public",
  );
  if (
    review &&
    (!owner ||
      deliveryParticipant(db, review.reviewer, repair.workspace, "reader")?.root !==
        owner.root ||
      !reviewScopeIntact(db, {...review, message:repair.message}, repair.workspace) ||
      !retainedIntact(owner.root, review.retained) ||
      db.one(
        "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching')",
        review.root,
      ))
  )
    return;
  if (
    !owner ||
    folderStamp(owner.root) !== repair.folder ||
    db.one(
      "SELECT 1 FROM user_messages WHERE goal_id=? AND status IN ('queued','dispatching') AND id<>?",
      owner.goal_id,
      repair.message ?? "",
    )
  )
    return;
  if (!repairEvidenceIntact(db, repair.origin, repair.workspace, repair.owner, owner.root))
    return;
  const gaps: Gap[] = JSON.parse(repair.gaps);
  if (
    !gaps.every(({ path, stamp, version }) => {
      const file = inspectProduct(owner.root, path, true);
      return (
        "stamp" in file &&
        file.stamp === stamp &&
        (!version || ("version" in file && file.version === version))
      );
    })
  )
    return;
  return { owner, gaps, review };
}
const stale = () =>
  say(
    "Files or the assignment changed. Check the latest result before requesting a repair.",
  );

export function requestRepair(db: Store, id: string) {
  return db.tx(() => {
    const repair = db.one(
      `SELECT f.* FROM main_messages m JOIN file_repairs f USING(origin)
 WHERE m.id=? AND m.role='assistant' AND m.kind='problem'`,
      id,
    );
    if (repair?.message) return true;
    const active = repair && current(db, repair);
    if (!active) throw new Problem(stale(), 409);
    const { owner, gaps, review } = active;
    const key = uid();
    const request = [
      say(
        "Complete only these outstanding files using the original requirements. Leave other outputs alone and do not repeat external actions.",
      ),
      ...gaps.flatMap(({ path, defect }: Gap) => [
        say("Deliverable: {0}", path),
        ...(defect ? [say(fix[defect])] : []),
      ]),
    ].join("\n");
    post(
      db,
      "user",
      "message",
      request,
      [review?.root ?? owner.goal_id],
      "in:" + key,
      id,
      key,
    );
    db.run(
      "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run,project_id) VALUES(?,?,'goal',?,?,?,'queued',?,?)",
      key,
      owner.goal_id,
      owner.goal_id,
      request,
      now(),
      repair.owner,
      owner.project_id,
    );
    db.run(
      "UPDATE file_repairs SET message=? WHERE origin=?",
      key,
      repair.origin,
    );
    if (review) queueRecheck(db, review, repair, key, id);
    db.run(
      "INSERT OR REPLACE INTO conversation_changes(message_id) VALUES(?)",
      id,
    );
    return true;
  });
}

// Run again after the queue claim and before reserving a new run. A restart
// or a delayed dispatch must not turn an old click into fresh permission.
export function repairBlock(
  db: Store,
  key: string,
  goal: string,
  workspace: string,
  source?: string,
) {
  const recheck = db.one(
    `SELECT r.*,f.origin,f.message,f.workspace,f.folder,f.gaps FROM reviewed_repairs r JOIN file_repairs f USING(owner)
    WHERE r.recheck=?`,
    key,
  );
  if (recheck) {
    const reader = deliveryParticipant(
      db,
      recheck.reviewer,
      recheck.workspace,
      "reader",
    );
    if (
      !reader ||
      goal !== recheck.root ||
      source !== recheck.reviewer ||
      workspace !== recheck.workspace ||
      folderStamp(reader.root) !== recheck.folder ||
      !reviewScopeIntact(db,recheck,workspace) ||
      !retainedIntact(reader.root, recheck.retained) ||
      !repairEvidenceIntact(db, recheck.origin, workspace, recheck.owner, reader.root)
    )
      return stale();
    // Freeze the replacements too. A later edit cannot be certified by
    // a review that began with a different version of the file.
    const pinned = JSON.parse(recheck.retained);
    for (const { path } of JSON.parse(recheck.gaps) as Gap[]) {
      const file = inspectProduct(reader.root, path, true);
      pinned.push({
        path,
        version: file.state === "available" ? file.version : null,
      });
    }
    db.run(
      "UPDATE reviewed_repairs SET retained=? WHERE recheck=?",
      JSON.stringify(pinned),
      key,
    );
  }
  const repair = db.one("SELECT * FROM file_repairs WHERE message=?", key);
  if (
    repair &&
    (source !== repair.owner ||
      workspace !== repair.workspace ||
      current(db, repair)?.owner.goal_id !== goal)
  )
    return stale();
}

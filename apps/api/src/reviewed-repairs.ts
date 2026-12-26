import { type Row, type Store, now, uid } from "./db.ts";
import { type DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { folderStamp, inspectProduct } from "./work-products.ts";
import { say } from "./language.ts";

// Hidden team goals are never a general fallback. Only a one-off shared
// document directory with exactly one author and a later reader qualifies.
export function reviewPair(db: Store, origin: string, workspace: string, images = false) {
  if (!origin.startsWith("plan:")) return;
  return db.one(
    `SELECT a.root,writer.id owner,reader.id reviewer
   FROM team_dispatch a JOIN team_dispatch b ON b.root=a.root AND b.goal_id=b.root AND b.stage>a.stage
   JOIN public_goals g ON g.id=a.root
   JOIN bot_goals x ON x.goal_id=a.goal_id
   JOIN bot_goals y ON y.goal_id=b.goal_id AND y.bot_id<>x.bot_id
   JOIN agent_runs writer ON writer.goal_id=a.goal_id AND writer.key=a.dispatch_key
   JOIN agent_runs reader ON reader.goal_id=b.goal_id AND reader.key=b.dispatch_key
   JOIN bot_task_reads ro ON ro.task_key=b.task_key
   WHERE a.root=? AND (SELECT count(*) FROM bot_tasks WHERE root=a.root)=2
   AND EXISTS(SELECT 1 FROM shared_output_folders s WHERE s.root=a.root AND s.workspace=?
     AND EXISTS(SELECT 1 FROM image_workspaces i WHERE i.message=s.message)=?)
   AND NOT EXISTS(SELECT 1 FROM team_verifications WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM team_recoveries WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM reviewed_repairs WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM bot_task_reads WHERE task_key=a.task_key)`,
    origin.slice(5),
    workspace,
    Number(images),
  );
}
export function retainedOutputs(db: Store, origin: string, root: string) {
  const checks: DeliveryCheck[] = JSON.parse(
    db.must("SELECT receipt FROM delivery_checks WHERE origin=?", origin)
      .receipt,
  );
  const kept = [];
  for (const check of checks) {
    if (check.state !== "updated") continue;
    const file = inspectProduct(root, check.path, true);
    if (file.state !== "available" || !file.version) return;
    kept.push({ path: check.path, version: file.version });
  }
  return JSON.stringify(kept);
}

export function retainedIntact(root: string, retained: string) {
  return JSON.parse(retained).every(
    ({ path, version }: { path: string; version: string }) => {
      const file = inspectProduct(root, path, true);
      return file.state === "available" && file.version === version;
    },
  );
}

export function recheckFilesIntact(db: Store, row: Row) {
  try {
    const path = db.allowed(row.workspace);
    return (
      row.folder === folderStamp(path) && retainedIntact(path, row.retained)
    );
  } catch {
    return false;
  }
}

export function queueRecheck(
  db: Store,
  review: Row,
  repair: Row,
  writerKey: string,
  id: string,
) {
  const archive = "plan:original:" + review.root;
  // Move the checked versions together with the immutable original receipt.
  // Reuse the first baseline so the final check covers the entire assignment.
  db.run(
    "INSERT INTO delivery_checks SELECT ?,run_id,baseline,receipt FROM delivery_checks WHERE origin=?",
    archive,
    repair.origin,
  );
  db.run(
    "UPDATE delivery_downloads SET origin=? WHERE origin=?",
    archive,
    repair.origin,
  );
  db.run(
    "UPDATE file_repairs SET origin=? WHERE origin=?",
    archive,
    repair.origin,
  );
  db.run("UPDATE main_messages SET origin=? WHERE id=?", archive, id);
  db.run(
    "UPDATE delivery_checks SET receipt=NULL WHERE origin=?",
    repair.origin,
  );

  const old = db.must(
    "SELECT receipt FROM delivery_checks WHERE origin=?",
    archive,
  );
  const files: DeliveryCheck[] = JSON.parse(old.receipt);
  const recheck = uid();
  const request =
    say(
      "Recheck the original files and the new submission together. Read only. Do not repeat external actions.",
    ) +
    "\n" +
    JSON.stringify(files.map((f) => f.path)) +
    "\n重新打开实际文件核对原要求。在聊天回复末行必须单独写「验收结论：通过」「验收结论：不通过」或「验收结论：待核实」。";
  db.run(
    `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run)
 VALUES(?,?,'goal',?,?,?,'waiting',?)`,
    recheck,
    review.root,
    review.root,
    request,
    now(),
    review.reviewer,
  );
  // Keep the existing stage ordering and step budgets. The reviewer is not
  // eligible for the worker queue until the writer actually finishes.
  for (const [key, run] of [
    [writerKey, review.owner],
    [recheck, review.reviewer],
  ]) {
    db.run(
      `INSERT INTO review_answers SELECT ?,t.task_key,r.id FROM agent_runs r
   JOIN bot_tasks t ON t.goal_id=r.goal_id WHERE r.id=? AND t.root=?`,
      key,
      run,
      review.root,
    );
  }
  db.run(
    "UPDATE reviewed_repairs SET recheck=? WHERE root=?",
    recheck,
    review.root,
  );
}

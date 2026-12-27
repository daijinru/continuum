import { type Row, type Store, now, uid } from "./db.ts";
import { type DeliveryCheck } from "../../../packages/contracts/src/outputs.ts";
import { folderStamp, inspectProduct } from "./work-products.ts";
import { projectRequest, canReadProjectInput } from "./project-request.ts";
import { documentVerdictLine, reviewDecision } from "./team-verification.ts";
import { remainingAllocation } from "./team-budget.ts";
import { repairEvidence, repairEvidenceIntact } from "./repair-evidence.ts";
import { revisionFinding, revisionSourcesPinned } from "./project-revision.ts";
import { projectMemberIntact } from "./delivery-participants.ts";
import { say } from "./language.ts";

// A hidden team goal is never a general fallback. Each caller also needs
// either a one-off shared directory or an original selected-project receipt.
function solePair(db: Store, origin: string) {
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
   AND NOT EXISTS(SELECT 1 FROM team_verifications WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM team_recoveries WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM reviewed_repairs WHERE root=a.root)
   AND NOT EXISTS(SELECT 1 FROM bot_task_reads WHERE task_key=a.task_key)`,
    origin.slice(5),
  );
}

export function reviewPair(
  db: Store,
  origin: string,
  workspace: string,
  images = false,
) {
  const pair = solePair(db, origin);
  if (
    pair &&
    db.one(
      `SELECT 1 FROM shared_output_folders s WHERE s.root=? AND s.workspace=?
     AND EXISTS(SELECT 1 FROM image_workspaces i WHERE i.message=s.message)=?`,
      pair.root,
      workspace,
      Number(images),
    )
  )
    return pair;
}

// Only for user-requested file repairs. Do not widen revision or image access.
// A reviewer approval cannot override a deterministic finding about a file.
export function projectRepairPair(
  db: Store,
  origin: string,
  workspace: string,
  owner: string,
  root: string,
  revision = false,
) {
  const pair = solePair(db, origin);
  const request = pair && projectRequest(db, { id: owner });
  if (
    !pair ||
    owner !== pair.owner ||
    !request ||
    !projectRequest(db, { id: pair.reviewer }) ||
    !canReadProjectInput(db, pair.reviewer)
  )
    return;
  const reader = db.one(
    `SELECT e.title FROM delivery_reviews v JOIN raw_events e ON e.run_id=v.run_id
     WHERE v.origin=? AND v.run_id=? AND e.type='agent.message'
     AND coalesce(json_extract(e.payload,'$.phase'),'')!='commentary'
     AND NOT EXISTS(SELECT 1 FROM shared_output_folders WHERE root=?)
     AND NOT EXISTS(SELECT 1 FROM document_supplements WHERE root=?)
     ORDER BY e.seq DESC LIMIT 1`,
    origin,
    pair.reviewer,
    pair.root,
    pair.root,
  );
  if (
    revision
      ? !revisionFinding(reader?.title ?? "")
      : reviewDecision(documentVerdictLine(reader?.title ?? "")).decision !==
        "通过"
  )
    return;
  const evidence = repairEvidence(db, origin, workspace);
  if (
    !evidence?.sources?.length ||
    (revision &&
      (evidence.original.length !== 1 ||
        evidence.retained.length !== 1 ||
        !evidence.original[0].requirement ||
        !revisionSourcesPinned(
          request,
          evidence.original[0].path,
          evidence.sources,
        ) ||
        db.one(
          "SELECT 1 FROM bot_tasks t JOIN review_answers a USING(task_key) WHERE t.root=?",
          pair.root,
        ))) ||
    !evidence.original.every(
      (t) =>
        t.stamp === "absent" &&
        /\.(?:md|markdown|txt|csv|tsv|json)$/i.test(t.path),
    ) ||
    !repairEvidenceIntact(db, origin, workspace, owner, root)
  )
    return;
  if (!reviewScopeIntact(db, pair, workspace)) return;
  for (const run of [owner, pair.reviewer]) {
    const goal = db.must(
      "SELECT goal_id FROM agent_runs WHERE id=?",
      run,
    ).goal_id;
    if (remainingAllocation(db, goal)?.remaining == null) return;
  }
  return pair;
}

// Once a continuation starts, the original run is no longer the latest one.
// Validate both members against the frozen grants, without dispatching either.
export function reviewScopeIntact(db: Store, pair: Row, workspace: string) {
  if (
    db.one(
      "SELECT 1 FROM shared_output_folders WHERE root=? AND workspace=?",
      pair.root,
      workspace,
    )
  )
    return true;
  const requests = db.all(
    `SELECT m.project_id FROM main_refs ref JOIN main_messages m ON m.id=ref.message_id
     WHERE ref.goal_id=? AND m.role='user' AND m.id IS NOT ?`,
    pair.root,
    pair.message ?? null,
  );
  if (requests.length !== 1 || requests[0].project_id !== workspace)
    return false;
  return (
    projectMemberIntact(db, pair, workspace, "author") &&
    projectMemberIntact(db, pair, workspace, "reader")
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
      row.folder === folderStamp(path) &&
      reviewScopeIntact(db, row, row.workspace) &&
      retainedIntact(path, row.retained)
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

  // A revision must change the rejected file, even though the assignment
  // originally created it from scratch. The archived receipt stays intact.
  const [gap] = JSON.parse(repair.gaps);
  if (gap.priorDigest)
    db.run(
      "UPDATE delivery_checks SET baseline=json_set(baseline,'$[0].stamp',?,'$[0].priorDigest',?) WHERE origin=?",
      gap.stamp,
      gap.priorDigest,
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

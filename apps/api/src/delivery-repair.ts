import { statSync } from "node:fs";
import { Problem, now, uid, type Row, type Store } from "./db.ts";
import { goalAccess, goalBot } from "./bot-capabilities.ts";
import { runFolders } from "./bot-folders.ts";
import { executionBrief } from "./task-briefs.ts";
import { post } from "./main-messages.ts";
import { inspectProduct } from "./work-products.ts";
import { say } from "./language.ts";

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
  "bad-table": "Check quoting and make the column counts consistent.",
  "bad-text": "Write readable UTF-8 text.",
} as const;

// A plan's public owner can continue only if it was the sole writer. Never
// redirect the repair to a private step, a reviewer or a reporting thread.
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

function folderStamp(root: string) {
  try {
    const s = statSync(root, { bigint: true });
    return s.isDirectory() ? s.dev + "-" + s.ino : undefined;
  } catch {
    return;
  }
}
function writable(db: Store, run: string, workspace: string) {
  const owner = db.one(
    `SELECT r.goal_id,r.provider,r.key,w.workspace_id,w.project_id,
 coalesce(c.revision,0) revision,coalesce(b.version,0) version
 FROM agent_runs r JOIN run_workspaces w ON w.run_id=r.id JOIN public_goals g ON g.id=r.goal_id
 JOIN dispatchable_goals a ON a.id=r.goal_id JOIN main_run_scope s ON s.run_id=r.id
 LEFT JOIN run_capabilities c ON c.run_id=r.id LEFT JOIN run_briefs b ON b.run_id=r.id
 WHERE r.id=? AND r.status='succeeded' AND r.provider=g.provider AND s.constraints_json=g.constraints_json
 AND (w.project_id IS NOT NULL OR g.workspace_id=w.workspace_id)
 AND NOT EXISTS(SELECT 1 FROM bot_tasks t JOIN bot_task_reads ro USING(task_key) WHERE t.goal_id=g.id)
 AND NOT EXISTS(SELECT 1 FROM bot_tasks t JOIN bot_task_reports rp USING(task_key) WHERE t.goal_id=g.id)
 AND NOT EXISTS(SELECT 1 FROM agent_runs later WHERE later.goal_id=g.id AND later.rowid>r.rowid)`,
    run,
  );
  if (!owner || owner.workspace_id !== workspace) return;
  const goal = owner.goal_id;
  const access = goalAccess(db, goal);
  if (
    access.readOnly ||
    (owner.provider === "claude" && !access.claudeFiles) ||
    (goalBot(db, goal)?.revision ?? 0) !== owner.revision ||
    executionBrief(db, goal).version !== owner.version
  )
    return;
  try {
    const root = db.allowed(workspace);
    const folders = runFolders(db, goal, workspace);
    if (folders && !folders.some((f) => f.path === root && f.writable)) return;
    return {
      goal_id: goal as string,
      project_id: owner.project_id as string | null,
      root,
    };
  } catch {
    return;
  }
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
  const owner = ownerRun(db, origin, run);
  const workspace = db.runWorkspace(run);
  const stamp = folderStamp(root);
  if (!owner || !stamp || writable(db, owner, workspace)?.root !== root) return;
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
  const owner = writable(db, repair.owner, repair.workspace);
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
  return { owner, gaps };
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
    const { owner, gaps } = active;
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
    post(db, "user", "message", request, [owner.goal_id], "in:" + key, id, key);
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
  const repair = db.one("SELECT * FROM file_repairs WHERE message=?", key);
  if (
    repair &&
    (source !== repair.owner ||
      workspace !== repair.workspace ||
      current(db, repair)?.owner.goal_id !== goal)
  )
    return stale();
}

import type { Row, Store } from "./db.ts";
import { canReadProjectInput } from "./project-request.ts";
import { goalAccess, goalBot } from "./bot-capabilities.ts";
import { runFolders } from "./bot-folders.ts";
import { executionBrief } from "./task-briefs.ts";
import { remainingAllocation } from "./team-budget.ts";

// A scope check after dispatch may see the one explicitly queued continuation.
// It is never sufficient to authorize a new run.
export function projectMemberIntact(
  db: Store,
  pair: Row,
  workspace: string,
  role: "author" | "reader",
) {
  const writer = role === "author";
  const run = writer ? pair.owner : pair.reviewer;
  const current = participant(
    db,
    run,
    workspace,
    role,
    "inspect",
    writer ? pair.message : pair.recheck,
  );
  return (
    !!current && current.writable === writer && canReadProjectInput(db, run)
  );
}

export function deliveryParticipant(
  db: Store,
  run: string,
  workspace: string,
  role: "public" | "author" | "reader",
  mode: "resume" | "fresh" = "resume",
) {
  return participant(db, run, workspace, role, mode);
}

function participant(
  db: Store,
  run: string,
  workspace: string,
  role: "public" | "author" | "reader",
  mode: "resume" | "fresh" | "inspect",
  continuation?: string,
) {
  const owner = db.one(
    `SELECT r.goal_id,r.provider,r.key,w.workspace_id,w.project_id,
 coalesce(c.revision,0) revision,coalesce(b.version,0) version
 FROM agent_runs r JOIN run_workspaces w ON w.run_id=r.id JOIN goals g ON g.id=r.goal_id
 JOIN dispatchable_goals a ON a.id=r.goal_id JOIN main_run_scope s ON s.run_id=r.id
 LEFT JOIN run_capabilities c ON c.run_id=r.id LEFT JOIN run_briefs b ON b.run_id=r.id
 WHERE r.id=? AND r.status='succeeded' AND r.provider=g.provider AND s.constraints_json=g.constraints_json
 AND (w.project_id IS NOT NULL OR g.workspace_id=w.workspace_id)
 AND (? OR EXISTS(SELECT 1 FROM public_goals WHERE id=g.id))
 AND (?=0 OR length(r.thread_id)>0)
 AND ?=EXISTS(SELECT 1 FROM bot_tasks t JOIN bot_task_reads ro USING(task_key) WHERE t.goal_id=g.id)
 AND NOT EXISTS(SELECT 1 FROM bot_tasks t JOIN bot_task_reports rp USING(task_key) WHERE t.goal_id=g.id)
 AND NOT EXISTS(SELECT 1 FROM agent_runs later WHERE later.goal_id=g.id AND later.rowid>r.rowid AND later.key IS NOT ?)`,
    run,
    Number(role !== "public"),
    Number(role !== "public" && mode === "resume"),
    Number(role === "reader"),
    continuation ?? null,
  );
  if (!owner || owner.workspace_id !== workspace) return;
  const goal = owner.goal_id;
  const access = goalAccess(db, goal);
  if (
    (role !== "reader" && access.readOnly) ||
    (owner.provider === "claude" && !access.claudeFiles) ||
    (goalBot(db, goal)?.revision ?? 0) !== owner.revision ||
    executionBrief(db, goal).version !== owner.version
  )
    return;
  try {
    const root = db.allowed(workspace);
    const folders = runFolders(db, goal, workspace);
    if (
      role !== "public" &&
      (!folders || folders.length !== 1 || folders[0].path !== root)
    )
      return;
    if (
      role !== "reader" &&
      folders &&
      !folders.some((f) => f.path === root && f.writable)
    )
      return;
    if (role !== "public" && mode === "resume") {
      const allocation = remainingAllocation(db, goal);
      if (
        allocation &&
        (allocation.remaining == null ||
          allocation.remaining < (role === "reader" ? 48000 : 120000))
      )
        return;
    }
    return {
      goal_id: goal as string,
      project_id: owner.project_id as string | null,
      root,
      writable: folders?.[0].writable,
    };
  } catch {
    return;
  }
}

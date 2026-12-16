import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { now, type Store } from "./db.ts";
import type { MonitorSnapshot, WorkStatus } from "../../../packages/contracts/src/monitor.ts";

type Processes = NonNullable<MonitorSnapshot["processes"]>;
const exec = promisify(execFile);

export function processTree(
  text: string,
  root: number,
  sampler: number | undefined,
  runs: Map<number, string>,
): Processes | null {
  type Sample = { pid: number; cpu: number; rssMiB: number };
  const children = new Map<number, Sample[]>();
  let service: Sample | undefined;
  for (const line of text.trim().split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 4) continue;
    const [pid, ppid, cpu, rss] = fields.map(Number);
    if (
      pid === sampler ||
      ![pid, ppid, cpu, rss].every((n) => Number.isFinite(n) && n >= 0)
    )
      continue;
    const row = { pid, cpu, rssMiB: rss / 1024 };
    if (pid === root) service = row;
    else {
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid)!.push(row);
    }
  }
  if (!service) return null;
  const tree: Processes = [{ ...service, role: "service", runId: null }];
  for (const parent of tree) {
    for (const child of children.get(parent.pid) || []) {
      tree.push({
        ...child,
        role: runs.has(child.pid) ? "executor" : "helper",
        runId: runs.get(child.pid) ?? parent.runId,
      });
    }
  }
  return tree;
}

async function sample(runs: Map<number, string>) {
  const sampledAt = now();
  let processes: MonitorSnapshot["processes"] = null;
  if (process.platform === "darwin" || process.platform === "linux") {
    try {
      // No command lines, environment, paths or arguments. Exclude ps itself.
      const ps = exec("/bin/ps", ["-axo", "pid=,ppid=,pcpu=,rss="], {
        timeout: 1800,
        maxBuffer: 2_000_000,
        env: { LC_ALL: "C" },
      });
      processes = processTree(
        (await ps).stdout,
        process.pid,
        ps.child.pid,
        runs,
      );
    } catch {
      /* An unavailable sample is not an idle machine. */
    }
  }
  return { sampledAt, processes };
}

// Multiple tabs share the same short-lived sample, including in-flight reads.
export function processSampler(roots: () => Map<number, string>) {
  let previous: ReturnType<typeof sample> | undefined,
    expires = 0;
  return () => {
    if (!previous || Date.now() >= expires) {
      previous = sample(roots());
      expires = Date.now() + 3000;
    }
    return previous;
  };
}

// Read only the current run. Prefer the executor’s explanation to the
// command events it produces while carrying out that same step.
export function conversationRunProgress(db: Store) {
  return db.all(`
    SELECT r.id runId, t.root teamRoot, p.name member, CASE WHEN t.task_key IS NOT NULL
      THEN '@' || p.name || ' · ' || g.description ELSE g.title END title, coalesce(
      (SELECT substr(e.title,1,240) FROM raw_events e WHERE e.run_id=r.id
       AND e.type='agent.message' AND trim(e.title)!=''
       AND coalesce(json_extract(e.payload,'$.delivery'),'')!='async'
       AND coalesce(json_extract(e.payload,'$.phase'),'')!='final_answer'
       AND json_extract(e.payload,'$.followup') IS NULL ORDER BY e.seq DESC LIMIT 1),
      (SELECT CASE e.type WHEN 'tool.started' THEN '正在执行命令'
         WHEN 'tool.completed' THEN '命令已结束' WHEN 'file.changed' THEN '已修改文件'
         ELSE substr(e.title,1,240) END FROM raw_events e WHERE e.run_id=r.id
       AND e.type IN ('plan.updated','tool.started','tool.completed','file.changed','test.completed','team.activity')
       ORDER BY e.seq DESC LIMIT 1),
      CASE WHEN r.status='starting' THEN '正在启动' WHEN t.task_key IS NOT NULL THEN substr(g.description,1,240) ELSE '执行中' END
    ) detail
    FROM agent_runs r JOIN goals g ON g.id=r.goal_id
    LEFT JOIN team_dispatch t ON t.dispatch_key=r.key AND t.goal_id=r.goal_id
    LEFT JOIN bot_profiles p ON p.goal_id=t.goal_id
    WHERE r.finished IS NULL AND r.status IN ('starting','running') AND g.state='active'
    ORDER BY r.created,r.rowid`).map(({teamRoot, member, ...row}) =>
      teamRoot ? {...row, teamRoot, member} : row);
}

export function conversationWorkStatus(db: Store, watching: ReadonlyMap<string, unknown>): WorkStatus {
  const decisions = db.all(`
    SELECT id, goal_id FROM inbox_items i WHERE status IN ('pending','deferred')
      AND (allow_for_run=0 AND masked_command=0 OR
        EXISTS(SELECT 1 FROM main_messages WHERE origin='inbox:'||i.id))
    ORDER BY created, rowid`);
  if (decisions.length) {
    const count = new Set(decisions.map(item => item.goal_id)).size;
    return { kind: "decision", count, targetId: count === 1 ? decisions[0].id : null };
  }

  const active = new Set(watching.keys());
  // Only the root is listed in My assignments and owns the team overview.
  for (const run of db.all(`SELECT coalesce(t.root,r.goal_id) goal_id
    FROM agent_runs r LEFT JOIN bot_tasks t ON t.goal_id=r.goal_id
    WHERE r.finished IS NULL AND r.status IN ('starting','running')`)) {
    active.add(run.goal_id);
  }
  if (!active.size) return null;
  return { kind: "working", count: active.size, targetId: active.size === 1 ? [...active][0] : null };
}

export function monitorTasks(
  db: Store,
  watching: ReadonlyMap<string, unknown>,
) {
  // One row per commission even with multiple queued messages or legacy schedules.
  const rows = db.all(`
    WITH queued AS (SELECT DISTINCT goal_id FROM user_messages WHERE status IN('queued','dispatching')),
    schedules AS (SELECT goal_id, MIN(next_at) next_at FROM schedule_jobs WHERE state='enabled' GROUP BY goal_id)
    SELECT g.id,g.title,CASE WHEN g.state='active' AND h.notice_id IS NOT NULL THEN 'blocked' ELSE g.state END state,
      g.provider,r.id runId,r.status, q.goal_id queued,
      COALESCE(t.next_at, j.next_at) nextAt
    FROM goals g
    LEFT JOIN agent_runs r ON r.goal_id=g.id AND r.finished IS NULL
    LEFT JOIN main_tasks t ON t.goal_id=g.id
    LEFT JOIN schedules j ON j.goal_id=g.id
    LEFT JOIN queued q ON q.goal_id=g.id
    LEFT JOIN directory_holds h ON h.goal_id=g.id AND h.resolved_at IS NULL
    WHERE g.state IN('active','paused','blocked') OR r.id IS NOT NULL OR t.mode='trending'
    ORDER BY g.updated DESC`);
  return rows
    .filter(
      (r) =>
        ["active", "paused", "blocked"].includes(r.state) ||
        r.runId ||
        watching.has(r.id),
    )
    .map((r) => ({
      id: r.id,
      title: r.title,
      runId: r.runId,
      demo: r.provider === "demo",
      nextAt: r.state === "active" ? r.nextAt : null,
      // Pausing future schedules does not interrupt work already in flight.
      state:
        r.status ??
        (watching.has(r.id)
          ? "watching"
          : r.state !== "active"
            ? r.state
            : r.queued
              ? "queued"
              : r.nextAt
                ? "scheduled"
                : "idle"),
    }));
}

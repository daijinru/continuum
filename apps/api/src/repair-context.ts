import { isAbsolute, normalize, relative, sep } from "node:path";
import type { Row, Store } from "./db.ts";
import { checkEvidence, reviewDecision } from "./team-verification.ts";

// Use the same receipt selection as the final gate. The digest is only a
// navigation aid. Neither a report nor an old CLI session can grant access.
function excerpt(text: string) {
  return text.length <= 560
    ? text
    : text.slice(0, 280) + "…[节选]…" + text.slice(-260);
}

export function repairContext(db: Store, tasks: Row[], gate: Row, key: string) {
  const step = (id: string) => tasks.find((t) => t.task_key === id)!;
  const dev = step(gate.developer);
  const review = step(gate.reviewer);
  const fix = key === gate.recheck ? step(gate.repair) : undefined;
  const current = fix ?? dev;
  const requiredId = db.one(
    "SELECT check_id FROM team_checks WHERE root=?",
    gate.root,
  )?.check_id;
  const evidence = checkEvidence(
    db,
    current.run,
    fix && dev.run,
    requiredId,
    gate.root,
  );
  // Prefer unresolved failures and owner checks to routine successes. Never
  // present a clipped command as executable, or merge distinct argv by prefix.
  const priority = (c: Row) =>
    (c.passed ? 0 : 4) +
    (c.requiredId ? 2 : 0) +
    (c.checkType === "test" ? 1 : 0);
  const ordered = evidence.checks.sort(
    (a, b) => priority(b) - priority(a) || b.seq - a.seq,
  );
  const checks: Row[] = [];
  let remaining = 3800;
  for (const c of ordered) {
    const item = {
      receipt: c.seq,
      command: c.command?.length >= 480 ? undefined : c.command,
      owner: !!c.requiredId,
      baseline: c.baseline,
      status: c.blocked
        ? "受阻"
        : !c.passed || c.exitCode !== 0
          ? "失败"
          : c.seq <= evidence.lastChange || c.run !== current.run
            ? "旧通过"
            : "通过",
      exitCode: c.exitCode,
      ...(!c.passed && c.failure && { failure: excerpt(c.failure) }),
    };
    const size = JSON.stringify(item).length;
    if (size > remaining) continue;
    remaining -= size;
    checks.push(item);
  }
  return {
    defect: reviewDecision(review.reply).detail,
    implementation: excerpt(dev.reply),
    ...(fix && { repair: excerpt(fix.reply) }),
    ...observedFiles(db, current.run, fix && dev.run),
    checks,
    omitted: ordered.length - checks.length,
    unresolved: ordered.filter((c) => !c.passed || c.exitCode !== 0).length,
  };
}

// Paths are run-scoped pointers, never an inventory or permission to read.
// Resolve names lexically without opening project files on the host.
export function observedFiles(db: Store, run: string, previous?: string) {
  const root = db.must(
    `SELECT w.path FROM agent_runs r JOIN goals g ON r.goal_id=g.id
     JOIN workspaces w ON w.id=g.workspace_id WHERE r.id=?`,
    run,
  ).path;
  const files = db.all(
    `SELECT path,max(seq) AS latest FROM (
    SELECT seq,coalesce(json_extract(payload,'$.path'),
      CASE WHEN title LIKE '文件变更 · %' THEN substr(title,length('文件变更 · ')+1) END) path
    FROM raw_events WHERE run_id IN (?,?) AND type='file.changed'
      AND json_extract(payload,'$.status')='completed'
    ) WHERE path IS NOT NULL GROUP BY path ORDER BY latest DESC LIMIT 13`,
    run,
    previous ?? null,
  );
  const paths: string[] = [];
  let remaining = 1500;
  for (const { path } of files.slice(0, 12)) {
    if (typeof path !== "string" || !path || /[\r\n\0]/.test(path)) continue;
    const name = isAbsolute(path) ? relative(root, path) : normalize(path);
    if (
      !name ||
      name === "." ||
      name === ".." ||
      name.startsWith(".." + sep) ||
      isAbsolute(name) ||
      name.length > remaining ||
      paths.includes(name)
    )
      continue;
    paths.push(name);
    remaining -= name.length;
  }

  return { paths, morePaths: files.length > paths.length };
}

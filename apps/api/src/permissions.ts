import type { Store } from "./db.ts";
import { now } from "./db.ts";
import type { Service } from "./service.ts";
import { desktopReceipt } from "./desktop-test.ts";
import { recoveryView } from "./check-retries.ts";
import { botTasks } from "./bot-tasks.ts";

export function projectSettings(db: Store) {
  return db.projects().map((w) => {
    const check = db.one(
      `SELECT id,argv,desktop,once_only,
      (EXISTS(SELECT 1 FROM team_checks t WHERE t.check_id=c.id)
        OR EXISTS(SELECT 1 FROM check_retries WHERE grant_id=c.id)) claimed,
      (EXISTS(SELECT 1 FROM check_retries WHERE grant_id=c.id AND state!='running') OR EXISTS(SELECT 1 FROM team_checks t JOIN team_receipts m ON m.origin='plan:'||t.root
        WHERE t.check_id=c.id)) finished
      FROM project_checks c WHERE workspace_id=?`,
      w.id,
    );
    if (check?.desktop)
      check.trusted = desktopReceipt(db.home, check.id, w.path, check.argv);
    return { ...w, check };
  });
}

// Approval details (including any masked command) stay in their existing
// version-checked review flow. This index only needs origin and scope.
export function permissions(db: Store, service: Service) {
  const pending = db.all(
    `SELECT i.id,i.status,i.created,i.expires,i.masked_command masked,
    g.title,w.name project,w.id workspace FROM inbox_items i JOIN goals g ON g.id=i.goal_id
    JOIN agent_runs r ON r.id=i.run_id JOIN run_workspaces rw ON rw.run_id=r.id JOIN workspaces w ON w.id=rw.workspace_id
    WHERE i.kind='approval' AND i.status IN ('pending','deferred') AND r.finished IS NULL
    AND (i.expires IS NULL OR i.expires>?) ORDER BY i.created`,
    now(),
  );
  const grants =
    db.all(`SELECT a.goal_id target,a.source,g.title,w.name project,w.id workspace,'assignment' scope,
    EXISTS(SELECT 1 FROM active_masked_command_grants m WHERE m.goal_id=g.id) masked
    FROM active_goal_approval_grants a JOIN goals g ON g.id=a.goal_id JOIN workspaces w ON w.id=a.workspace_id`);
  for (const [target, source] of service.activeRunGrants()) {
    const grant = db.one(
      `SELECT g.title,w.name project,w.id workspace FROM agent_runs r JOIN goals g ON g.id=r.goal_id
      JOIN run_workspaces rw ON rw.run_id=r.id JOIN workspaces w ON w.id=rw.workspace_id
      WHERE r.id=? AND r.finished IS NULL AND r.status!='unknown'`,
      target,
    );
    if (grant) grants.push({ ...grant, source, target, scope: "run" });
  }
  const folders =
    db.all(`SELECT b.id,b.name,f.writable,w.id workspace,w.path,w.enabled FROM bot_folders f
   JOIN custom_bots b ON b.id=f.bot_id JOIN workspaces w ON w.id=f.workspace_id ORDER BY b.name,f.position`);
  const blocked = db
    .all(
      `SELECT v.root,g.title FROM team_verifications v JOIN goals g ON g.id=v.root
    WHERE v.state='blocked' AND g.state='active' ORDER BY g.updated DESC`,
    )
    .flatMap(({ root, title }) => {
      const recovery = recoveryView(db, root, botTasks(db, root));
      return recovery?.checks.length ? [{ root, title, recovery }] : [];
    });
  return {
    pending,
    grants,
    folders,
    blocked,
    projects: projectSettings(db),
    home: db.home,
  };
}

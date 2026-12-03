import type { Store } from "./db.ts";

export type DesktopNotice = {
  kind: "succeeded" | "failed" | "interrupted";
  target: string;
  assignment: string;
};

// This queue belongs to the desktop service connection. Inserts roll back with
// the work that caused them, and starting the service never replays history.
export function watchDesktopNotices(db: Store, deliver: (notice: DesktopNotice) => void) {
  let wake: ReturnType<typeof setImmediate> | undefined;
  const flush = () => {
    wake = undefined;
    const notices = db.all(`SELECT n.kind,n.target,g.title AS assignment
      FROM desktop_notices n JOIN goals g ON g.id=n.goal_id ORDER BY n.rowid`);
    db.run("DELETE FROM desktop_notices");
    for (const { kind, target, assignment } of notices) deliver({ kind, target, assignment });
  };
  db.db.function("wake_desktop", () => {
    wake ??= setImmediate(flush);
    return null;
  });
  db.db.exec(`
    CREATE TEMP TABLE desktop_notices(kind TEXT, target TEXT, goal_id TEXT);
    CREATE TEMP TRIGGER desktop_run_finished AFTER UPDATE OF finished ON agent_runs
    WHEN OLD.finished IS NULL AND NEW.finished IS NOT NULL BEGIN
      INSERT INTO desktop_notices VALUES(NEW.status, NEW.id, NEW.goal_id);
    END;
    CREATE TEMP TRIGGER desktop_wake AFTER INSERT ON desktop_notices BEGIN
      SELECT wake_desktop();
    END;
  `);
  return () => {
    if (wake) clearImmediate(wake);
  };
}

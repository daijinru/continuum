import type { Store } from "./db.ts";

export type DesktopNotice = {
  kind: "succeeded" | "failed" | "interrupted" | "approval" | "input" | "decision" | "reminder";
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
    CREATE TEMP TRIGGER desktop_reminder AFTER INSERT ON main_refs
    WHEN (SELECT kind FROM main_messages WHERE id=NEW.message_id)='reminder' BEGIN
      INSERT INTO desktop_notices VALUES('reminder', NEW.goal_id, NEW.goal_id);
    END;
    -- The service posts an inbox question only if explicit input is required.
    -- A previously authorized command can have an inbox row without a question.
    CREATE TEMP TRIGGER desktop_question AFTER INSERT ON main_messages
    WHEN NEW.origin GLOB 'inbox:*' BEGIN
      INSERT INTO desktop_notices SELECT kind,id,goal_id FROM inbox_items
        WHERE id=substr(NEW.origin,7) AND kind IN ('approval','input') AND status='pending';
    END;
    CREATE TEMP TRIGGER desktop_verification AFTER INSERT ON inbox_items
    WHEN NEW.kind='decision' AND NEW.status='pending' BEGIN
      INSERT INTO desktop_notices VALUES(NEW.kind, NEW.id, NEW.goal_id);
    END;
    CREATE TEMP TRIGGER desktop_request_closed AFTER UPDATE OF status ON inbox_items
    WHEN OLD.status='pending' AND NEW.status!='pending' BEGIN
      DELETE FROM desktop_notices WHERE target=NEW.id AND kind=NEW.kind;
    END;
    CREATE TEMP TRIGGER desktop_wake AFTER INSERT ON desktop_notices BEGIN
      SELECT wake_desktop();
    END;
  `);
  return () => {
    if (wake) clearImmediate(wake);
  };
}

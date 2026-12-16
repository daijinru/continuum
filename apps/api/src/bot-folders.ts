import { relative, isAbsolute } from "node:path";
import { directory, Problem, type Row, type Store } from "./db.ts";
import { say } from "./language.ts";
import type { BotFolder } from "../../../packages/contracts/src/bots.ts";

export function botFolders(db: Store, id: string) {
  return db
    .all(
      `SELECT w.id,w.path,f.writable FROM bot_folders f JOIN workspaces w ON w.id=f.workspace_id
    WHERE f.bot_id=? ORDER BY f.position`,
      id,
    )
    .map((r) => ({
      id: r.id as string,
      path: r.path as string,
      writable: !!r.writable,
    }));
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
}

export function canWriteTeamProject(folders: BotFolder[], project: string) {
  return folders.some(f => f.writable) &&
    !folders.some(f => !f.writable && (contains(f.path, project) || contains(project, f.path)));
}

// The single queue worker reserves a run before considering the next entry.
// Include secondary roots and nested paths across separate team assignments.
export function teamFolderBusy(db: Store, key: string) {
  const scope = `SELECT w.path,f.folders,ro.task_key reader
    FROM team_dispatch t JOIN goals g ON g.id=t.goal_id JOIN workspaces w ON w.id=g.workspace_id
    LEFT JOIN bot_goal_folders f ON f.goal_id=g.id
    LEFT JOIN bot_task_reads ro ON ro.task_key=t.task_key`;
  const next = db.one(scope + " WHERE t.dispatch_key=?", key);
  if (!next) return false;
  const paths = (row: Row): string[] => [
    row.path, ...(JSON.parse(row.folders ?? "[]") as BotFolder[]).map(f => f.path),
  ];
  const incoming = paths(next);
  const active = db.all(scope + ` JOIN agent_runs r ON r.goal_id=t.goal_id AND r.key=t.dispatch_key
    WHERE r.finished IS NULL AND (? IS NULL OR ro.task_key IS NULL)`, next.reader);
  return active.some(row => paths(row).some(path =>
    incoming.some(other => contains(path, other) || contains(other, path))));
}

export function saveFolders(
  db: Store,
  id: string,
  provider: string,
  folders: BotFolder[],
) {
  validateFolderAccess(provider, folders);
  writeFolders(db, id, folders);
}

export function validateFolderAccess(provider: string, folders: BotFolder[]) {
  const mixed =
    folders.some((f) => f.writable) && folders.some((f) => !f.writable);
  if (mixed && provider === "claude")
    throw new Problem(
      say("Claude Code needs the same access for all folders."),
    );
  if (mixed && !folders[0].writable)
    throw new Problem(
      say("Choose a writable primary folder for mixed access."),
    );
}

function writeFolders(db: Store, id: string, folders: BotFolder[]) {
  const paths: string[] = [];
  db.run("DELETE FROM bot_folders WHERE bot_id=?", id);
  for (const folder of folders) {
    const existing = db.one(
      "SELECT id FROM workspaces WHERE path=?",
      folder.path,
    );
    const path = existing ? db.allowed(existing.id) : directory(folder.path);
    if (paths.some((other) => contains(path, other) || contains(other, path)))
      throw new Problem(
        say("Choose separate folders without duplicates or nesting."),
      );
    // Local additions belong only to this Bot. Never reactivate a disabled project.
    const workspace =
      db.one("SELECT id FROM workspaces WHERE path=?", path) ??
      db.workspace(path, undefined, false);
    db.allowed(workspace.id);
    db.run(
      "INSERT INTO bot_folders VALUES(?,?,?,?)",
      id,
      paths.length,
      workspace.id,
      Number(folder.writable),
    );
    paths.push(path);
  }
}

function destinationError(
  folders: ReturnType<typeof botFolders>,
  workspace?: string,
) {
  if (!folders.length) return;
  const target = workspace
    ? folders.find((f) => f.id === workspace)
    : folders[0];
  if (!target) return say("Select a folder assigned to this Bot.");
  if (!target.writable && folders.some((f) => f.writable))
    return say("Choose a writable primary folder for mixed access.");
}

export function canUseProject(db: Store, botId: string, project: string) {
  return !destinationError(botFolders(db, botId), project);
}

export function checkDestination(
  folders: ReturnType<typeof botFolders>,
  workspace?: string,
) {
  const error = destinationError(folders, workspace);
  if (error) throw new Problem(error);
}

// Never expand an existing CLI session's access when the Bot is edited.
// Recheck both the primary and all secondary paths immediately before dispatch.
export function runFolders(db: Store, goal: string, workspace: string) {
  const snapshot = db.one(
    `SELECT g.bot_id,s.folders FROM bot_goal_folders s JOIN bot_goals g ON g.goal_id=s.goal_id WHERE s.goal_id=?`,
    goal,
  );
  if (!snapshot) return;
  const [scope] = JSON.parse(snapshot.folders);
  if (scope?.scopeRevision !== undefined) {
    const current = db.one("SELECT revision FROM custom_bots WHERE id=?", snapshot.bot_id);
    if (current?.revision !== scope.scopeRevision || workspace !== scope.id || db.allowed(workspace) !== scope.path)
      throw new Problem(say("Bot folders changed. Start a new assignment."));
    return [{ path: scope.path as string, writable: scope.writable === true }];
  }
  const folders = botFolders(db, snapshot.bot_id);
  if (JSON.stringify(folders) !== snapshot.folders)
    throw new Problem(say("Bot folders changed. Start a new assignment."));
  checkDestination(folders, workspace);
  for (const f of folders) db.allowed(f.id);
  return folders.map(({ path, writable }) => ({ path, writable }));
}

// Private chats have no public assignment card on which to resolve a directory
// hold. Fail the pending message in place so a disabled folder cannot lock edits.
export function checkPrivateFolders(db: Store) {
  for (const message of db.all(`SELECT u.id,g.id goal,g.workspace_id FROM bot_goal_folders f
    JOIN bot_goals b ON b.goal_id=f.goal_id JOIN goals g ON g.id=b.goal_id
    JOIN user_messages u ON u.goal_id=g.id
    WHERE b.chat_revision IS NOT NULL AND u.status IN ('queued','dispatching')
    AND NOT EXISTS(SELECT 1 FROM agent_runs r WHERE r.goal_id=g.id AND r.key=u.id)`)) {
    try {
      runFolders(db, message.goal, message.workspace_id);
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      db.tx(() => {
        db.run(
          "INSERT INTO bot_folder_errors VALUES(?,?)",
          message.id,
          e.message,
        );
        db.run(
          "UPDATE user_messages SET status='failed' WHERE id=?",
          message.id,
        );
      });
    }
  }
}

import { say } from "./language.ts";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  chmodSync,
} from "node:fs";
import { resolve, basename, isAbsolute, relative } from "node:path";
import { randomUUID } from "node:crypto";
export type Row = Record<string, any>;
export const uid = randomUUID;
export const now = () => new Date().toISOString();
export class Problem extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 422) {
    super(message);
    this.statusCode = statusCode;
  }
}
// An unavailable stored location can be recovered before dispatch. A disabled
// workspace is a separate user decision and must never enter this retry path.
export class DirectoryUnavailable extends Problem {}
export function directory(path: string) {
  if (!isAbsolute(path) || path.split("/").includes(".."))
    throw new Problem(say("Enter an absolute directory path without parent traversal."));
  try {
    const real = realpathSync(path);
    if (!statSync(real).isDirectory()) throw Error();
    accessSync(real, constants.R_OK | constants.X_OK);
    return real;
  } catch {
    throw new DirectoryUnavailable(say("Project folder missing or inaccessible"));
  }
}
export function verifiedFile(root: string, path: string) {
  try {
    const actual = realpathSync(resolve(root, path));
    const rel = relative(root, actual);
    if (
      rel &&
      !rel.startsWith("../") &&
      rel !== ".." &&
      !isAbsolute(rel) &&
      statSync(actual).isFile()
    )
      return actual;
  } catch {
    /* claimed artifact may not exist */
  }
  return null;
}
export class Store {
  db: DatabaseSync;
  lock: DatabaseSync;
  home: string;
  constructor(home = process.env.CONTINUUM_DATA || ".local") {
    this.home = resolve(home);
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    this.lock = new DatabaseSync(resolve(this.home, "owner.lock.sqlite"));
    try {
      this.lock.exec("BEGIN EXCLUSIVE");
    } catch {
      this.lock.close();
      throw new Problem(say("A service is already using this data directory."), 409);
    }
    this.db = new DatabaseSync(resolve(this.home, "continuum.sqlite"));
    chmodSync(resolve(this.home, "continuum.sqlite"), 0o600);
    this.db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000",
    );
    for (const [index, file] of [
      "001_initial.sql",
      "002_goal_limits.sql",
      "003_checks.sql",
      "004_inbox_kinds.sql",
      "005_message_context.sql",
      "006_managed_commissions.sql",
      "007_main_conversation.sql",
      "008_token_usage.sql",
      "009_project_authorizations.sql",
      "010_directory_holds.sql",
      "011_run_approvals.sql",
      "012_goal_approval_grants.sql",
      "013_command_review.sql",
      "014_conversation_changes.sql",
      "015_main_reply_goal.sql",
      "016_followup_questions.sql",
      "017_conversation_log.sql",
      "018_model_routing.sql",
      "019_conversation_images.sql",
      "020_single_use_approvals.sql",
      "021_task_language.sql",
      "022_assignment_images.sql",
      "023_chat_memory.sql",
      "024_assignment_memory.sql",
      "025_chat_memory_requests.sql",
      "026_personal_reporting_default.sql",
      "027_project_choice_patterns.sql",
      "028_followup_clarifications.sql",
      "029_followup_answer_kind.sql",
      "030_run_withdrawals.sql",
      "031_followup_answer_text.sql",
      "032_memory_project_questions.sql",
      "033_prestart_material.sql",
      "034_run_projects.sql",
      "035_chat_project_selection.sql",
      "036_quoted_records.sql",
      "037_connectors.sql",
      "038_connector_storage.sql",
      "039_github_accounts.sql",
      "040_gitlab_accounts.sql",
      "041_gitlab_settings.sql",
      "042_twice_daily.sql",
      "043_incident_project_memories.sql",
      "044_project_memory_uses.sql",
      "045_project_choice_timestamps.sql",
      "046_claude.sql",
      "047_bots.sql",
      "048_bot_routing.sql",
      "049_bot_tasks.sql",
      "050_bot_limits.sql",
      "051_bot_avatars.sql",
      "052_bot_folders.sql",
      "053_main_bot.sql",
      "054_one_executor.sql",
      "055_bot_folder_errors.sql",
      "056_bot_history.sql",
      "057_bot_conversations.sql",
      "058_bot_team_briefs.sql",
      "059_bot_task_reads.sql",
      "060_team_reports.sql",
      "061_run_token_details.sql",
      "062_team_budgets.sql",
      "063_team_verifications.sql",
      "064_team_corrections.sql",
      "065_project_checks.sql",
      "066_check_retries.sql",
      "067_team_reserves.sql",
      "068_team_evidence.sql",
      "069_team_recoveries.sql",
      "070_bot_groups.sql",
      "071_bot_capabilities.sql",
      "072_bot_connector_revocation.sql",
      "073_shared_skills.sql",
      "074_bot_tools.sql",
      "075_unread_replies.sql",
      "076_manual_unread.sql",
      "077_task_briefs.sql",
      "078_private_notes.sql",
      "079_participation.sql",
      "080_routines.sql",
      "081_private_reviews.sql",
      "082_bot_learning.sql",
      "083_context_volunteers.sql",
      "084_bot_study.sql",
      "085_bot_watches.sql",
      "086_claude_supplements.sql",
      "087_assignment_documents.sql",
      "088_delivery_checks.sql",
      "089_document_teams.sql",
      "090_file_repairs.sql",
      "091_document_workspaces.sql",
      "092_delivery_downloads.sql",
      "093_reviewed_repairs.sql",
      "094_document_revisions.sql",
      "095_document_supplements.sql",
      "096_image_team_steps.sql",
      "097_image_workspaces.sql",
      "098_project_comparisons.sql",
      "099_comparison_reviews.sql",
      "100_delivery_reviews.sql",
      "101_image_revisions.sql",
      "102_bot_chat_starters.sql",
      "103_bot_skill_history.sql",
    ].entries()) {
      const version = index + 1;
      const migrated =
        this.one(
          "SELECT 1 FROM sqlite_master WHERE name='schema_migrations'",
        ) &&
        this.one("SELECT 1 FROM schema_migrations WHERE version=?", version);
      if (migrated) continue;
      this.tx(() => {
        // Two historical branches used version 30. A profile that already
        // has the answer column still needs the other branch's worker tables.
        const legacyAnswerColumn = file === "031_followup_answer_text.sql" &&
          this.one(`SELECT 1 FROM pragma_table_info('followup_questions')
            WHERE name='answer_text' AND type='TEXT' AND NOT EXISTS (
              SELECT 1 FROM sqlite_schema WHERE name IN ('run_withdrawals','codex_turn_dispatch')
            )`);
        const pendingFile = legacyAnswerColumn ? "030_run_withdrawals.sql" : file;
        if (file === "045_project_choice_timestamps.sql" &&
          !this.one("SELECT 1 FROM pragma_table_info('project_choice_patterns') WHERE name='last_choice'")) {
          this.db.exec("ALTER TABLE project_choice_patterns ADD COLUMN last_choice TEXT NOT NULL DEFAULT ''");
        }
        if (file === "076_manual_unread.sql" &&
          !this.one("SELECT 1 FROM pragma_table_info('unread_replies') WHERE name='manual'")) {
          this.db.exec("ALTER TABLE unread_replies ADD COLUMN manual INTEGER NOT NULL DEFAULT 0 CHECK(manual IN (0,1))");
        }
        if (file === "038_connector_storage.sql") this.upgradeConnectorStorage();
        // Older profile recovery can replay migrations over intact model calls.
        else if (file !== "061_run_token_details.sql" || !this.one(
          "SELECT 1 FROM pragma_table_info('model_calls') WHERE name='cached_input'",
        )) this.applyMigration(pendingFile);
        this.run("INSERT INTO schema_migrations VALUES(?,?)", version, now());
      });
    }
  }
  private applyMigration(file: string) {
    this.db.exec(readFileSync(new URL("../../../migrations/" + file, import.meta.url), "utf8"));
  }
  private upgradeConnectorStorage() {
    // Two layouts shipped with the v37 stamp. Only rebuild the earlier layout.
    const hasSecret = this.one("SELECT 1 FROM pragma_table_info('connector_connections') WHERE name='has_secret'");
    const hasFilter = this.one("SELECT 1 FROM pragma_table_info('connector_decisions') WHERE name='expected_filter'");
    if (hasSecret && hasFilter && this.one("SELECT 1 FROM sqlite_schema WHERE name='connector_live_source'")) return;

    if (!hasSecret) this.db.exec(`
      ALTER TABLE connector_connections ADD COLUMN has_secret INTEGER NOT NULL DEFAULT 0;
      UPDATE connector_connections SET has_secret=-1 WHERE state!='disconnected';
    `);
    if (!hasFilter) this.db.exec(`
      ALTER TABLE connector_decisions ADD COLUMN expected_filter TEXT NOT NULL DEFAULT '';
      UPDATE connector_decisions AS d SET expected_filter=COALESCE((
        SELECT filter FROM connector_subscriptions WHERE id=d.subscription_id AND revision=d.revision
      ), '');
    `);
    this.db.exec(`
      ALTER TABLE connector_connections RENAME TO connections_v37;
      ALTER TABLE connector_subscriptions RENAME TO subscriptions_v37;
      ALTER TABLE connector_events RENAME TO events_v37;
      ALTER TABLE connector_decisions RENAME TO decisions_v37;
      DROP INDEX IF EXISTS connector_rules;
      DROP INDEX IF EXISTS connector_live_source;
    `);
    this.applyMigration("037_connectors.sql");
    this.applyMigration("038_connector_storage.sql");
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args);
  }
  one(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...args);
  }
  all(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...args);
  }
  must(sql: string, ...args: SQLInputValue[]): Row {
    const row = this.one(sql, ...args);
    if (!row) throw new Problem(say("Record not found"), 404);
    return row;
  }
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  workspace(path: string, name?: string, authorize = true) {
    const real = directory(path);
    this.run(
      "INSERT INTO workspaces VALUES(?,?,?,1) ON CONFLICT(path) DO UPDATE SET enabled=1, name=coalesce(?,workspaces.name)",
      uid(),
      name || basename(real),
      real,
      name || null,
    );
    const workspace = this.must("SELECT * FROM workspaces WHERE path=?", real);
    if (authorize)
      this.run(
        "INSERT OR IGNORE INTO authorized_projects VALUES(?)",
        workspace.id,
      );
    return workspace;
  }
  projects() {
    return this
      .all(`SELECT w.*, (SELECT count(*) FROM goals g WHERE g.workspace_id=w.id
      AND g.state NOT IN ('completed','archived')) affected
      FROM authorized_projects p JOIN workspaces w ON w.id=p.workspace_id ORDER BY w.name,w.path`);
  }
  runWorkspace(run: string) {
    return this.must("SELECT workspace_id FROM run_workspaces WHERE run_id=?", run).workspace_id as string;
  }
  enabledWorkspace(id: string) {
    const w = this.must("SELECT * FROM workspaces WHERE id=?", id);
    if (!w.enabled) throw new Problem(say("Project disabled. Re-enable it in Settings first."));
    return w;
  }
  allowed(id: string) {
    const w = this.enabledWorkspace(id);
    if (directory(w.path) !== w.path)
      throw new DirectoryUnavailable(say("The project folder now points to a different location"));
    return w.path as string;
  }
  close() {
    this.db.close();
    this.lock.close();
  }
}

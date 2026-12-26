import { checkPrivateFolders, teamFolderBusy } from "../../api/src/bot-folders.ts";
import { checkUpdates } from "../../api/src/bot-updates.ts";
import { processStudy } from "../../api/src/bot-study.ts";
import { deriveInsights } from "../../api/src/main-model.ts";
import { processRoutines } from "../../api/src/routines.ts";
import { advancePlans } from "../../api/src/bot-tasks.ts";
import { post } from "../../api/src/main-messages.ts";
import { say } from "../../api/src/language.ts";
import { DirectoryUnavailable, now, uid, type Row } from "../../api/src/db.ts";
import type { Service } from "../../api/src/service.ts";
import { checkRestoredDirectories } from "../../api/src/directory-recovery.ts";
import { generate } from "../../../packages/briefing/src/index.ts";
export class Worker {
  service: Service;
  timer?: ReturnType<typeof setInterval>;
  busy = false;
  derive = deriveInsights;
  studying?: Promise<void>;
  active?: Promise<void>;
  lastTick: string | null = null;
  error: string | null = null;
  nextReconcile = 0;
  nextUpdate = 0;
  checking?: Promise<void>;
  constructor(service: Service) {
    this.service = service;
  }
  start() {
    this.timer = setInterval(() => {
      if (!this.busy)
        this.active = this.tick().catch(() => {
          this.error = "调度检查失败";
        });
    }, 1000);
  }
  async stop() {
    clearInterval(this.timer);
    await this.active;
    await this.studying;
    await this.checking;
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    const s = this.service,
      db = s.db;
    try {
      const stamp = now(),
        cfg = s.config(),
        today = new Date(),
        day = today.toLocaleDateString("sv-SE"),
        time = today.toTimeString().slice(0, 5);
      if (time >= cfg.dailyTime && day !== cfg.lastDaily) {
        generate(db);
        db.run(
          "UPDATE settings SET config=?",
          JSON.stringify({ ...cfg, lastDaily: day }),
        );
      }
      if (Date.now() >= this.nextReconcile) {
        this.nextReconcile = Date.now() + 60000;
        for (const row of db.all("SELECT run_id FROM run_withdrawals"))
          await s.interruptWithdrawn(row.run_id);
        for (const run of db.all(
          `SELECT r.id FROM agent_runs r WHERE r.status='unknown' AND r.provider='codex' AND
            (r.turn_id IS NOT NULL OR EXISTS (SELECT 1 FROM codex_turn_dispatch d JOIN run_withdrawals w USING(run_id)
              WHERE d.run_id=r.id AND d.attempted=0)) LIMIT 10`,
        )) {
          await s.reconcile(run.id).catch(() => {});
        }
      }
      for (const item of db.all(
        "SELECT * FROM inbox_items WHERE expires<=? AND status IN('pending','deferred')",
        stamp,
      )) {
        await s.expire(item);
      }
      for (const r of db.all(
        "SELECT * FROM agent_runs WHERE status IN('running','waiting_approval') AND provider!='demo'",
      )) {
        const limits = this.limits(r.goal_id);
        if (Date.now() - Date.parse(r.created) > limits.maxMinutes * 60000)
          await s.adapters[r.provider].interrupt(r.id).catch(() => {});
      }
      checkRestoredDirectories(db);
      await s.applyApprovalGrants();
      checkPrivateFolders(db);
      processRoutines(s,stamp);
      if (Date.now() >= this.nextUpdate && !this.checking) {
        this.nextUpdate = Date.now()+60000;
        this.checking = checkUpdates(s)
          .catch(()=>{this.error="检查项目动态失败";})
          .finally(()=>{this.checking=undefined;});
      }
      advancePlans(db);
      // Slow model calls must not hold up normal dispatch or approval expiry.
      if (!this.studying && db.one("SELECT 1 FROM study_inputs WHERE pending=1 LIMIT 1"))
        this.studying = processStudy(db,this.derive)
          .catch(()=>{this.error="归纳私聊失败";})
          .finally(()=>{this.studying=undefined;});
      for (const msg of db.all(
        `SELECT m.* FROM user_messages m JOIN dispatchable_goals g ON g.id=m.goal_id WHERE m.status IN('queued','dispatching') AND NOT EXISTS (
            SELECT 1 FROM team_dispatch t WHERE t.goal_id=g.id AND t.dispatch_key<>m.id
            AND NOT EXISTS(SELECT 1 FROM main_messages WHERE origin='plan:'||t.root)
          ) AND (NOT EXISTS(SELECT 1 FROM bot_conversation_goals WHERE goal_id=m.goal_id)
            OR (NOT EXISTS(SELECT 1 FROM user_messages earlier WHERE earlier.goal_id=m.goal_id
                  AND earlier.status IN ('queued','dispatching') AND earlier.rowid<m.rowid)
              AND NOT EXISTS(SELECT 1 FROM agent_runs live WHERE live.goal_id=m.goal_id
                  AND live.finished IS NULL AND live.key<>m.id)))
          ORDER BY m.created,m.rowid LIMIT 20`,
      )) {
        const previous = db.one(
          "SELECT * FROM agent_runs WHERE goal_id=? AND key=?",
          msg.goal_id,
          msg.id,
        );
        if (previous) {
          db.run(
            "UPDATE user_messages SET status='sent',run_id=? WHERE id=?",
            previous.id,
            msg.id,
          );
          continue;
        }
        if (
          db.one(
            "SELECT 1 FROM agent_runs WHERE goal_id=? AND finished IS NULL",
            msg.goal_id,
          )
        )
          continue;
        if (teamFolderBusy(db, msg.id)) continue;
        if(db.one(`SELECT 1 FROM check_retries r JOIN goals g ON g.id=? WHERE r.state='running'
          AND r.workspace_id=coalesce(?,g.workspace_id)`,msg.goal_id,msg.project_id??null))continue;
        const selectedProject = msg.project_id ?? (msg.source_run && db.one(
          "SELECT workspace_id FROM run_projects WHERE run_id=?", msg.source_run,
        )?.workspace_id);
        if (selectedProject) {
          try {
            db.allowed(selectedProject);
          } catch (error) {
            post(db, "assistant", "problem", say("The selected project is unavailable. Work will continue when it is available again. {0}", (error as Error).message),
              [msg.goal_id], "queued-project:" + msg.id);
            continue;
          }
        }
        // An earlier dispatch in this batch may have yielded while the user disabled the project.
        // A follow-up may have been queued before its predecessor even started.
        const claimed = db.run(
          `UPDATE user_messages SET status='dispatching',
           source_run=CASE WHEN id IN (SELECT message FROM routine_runs) THEN NULL
             WHEN goal_id IN (SELECT goal_id FROM bot_conversation_goals)
             THEN (SELECT CASE WHEN thread_id IS NOT NULL THEN id END FROM agent_runs
                   WHERE goal_id=user_messages.goal_id AND NOT EXISTS
                     (SELECT 1 FROM routine_runs WHERE message=agent_runs.key)
                   ORDER BY rowid DESC LIMIT 1)
             ELSE source_run END
           WHERE id=? AND status IN('queued','dispatching')
           AND goal_id IN (SELECT id FROM dispatchable_goals)`,
          msg.id,
        );
        if (!claimed.changes) continue;
        try {
          const run = await s.start(
            msg.goal_id,
            msg.id,
            msg.content,
            false,
            "queue",
          );
          db.run(
            "UPDATE user_messages SET status='sent',run_id=? WHERE id=?",
            run.id,
            msg.id,
          );
        } catch (e) {
          db.run(
            "UPDATE user_messages SET status=? WHERE id=?",
            e instanceof DirectoryUnavailable ? "queued" : "failed",
            msg.id,
          );
        }
      }
      const jobs = db.all(
        "SELECT j.* FROM schedule_jobs j JOIN dispatchable_goals g ON g.id=j.goal_id WHERE j.state='enabled' AND j.next_at<=? AND (j.lease_until IS NULL OR j.lease_until<=?) ORDER BY j.next_at LIMIT 10",
        stamp,
        stamp,
      );
      for (const job of jobs) await this.process(job);
      this.lastTick = now();
      this.error = null;
    } finally {
      this.busy = false;
    }
  }
  limits(id: string) {
    const db = this.service.db;
    return {
      ...this.service.config(),
      ...JSON.parse(
        db.one("SELECT config FROM goal_limits WHERE goal_id=?", id)?.config ||
          "{}",
      ),
    };
  }
  async process(job: Row) {
    const s = this.service,
      db = s.db,
      stamp = now(),
      owner = uid();
    const claimed = db.run(
      `UPDATE schedule_jobs SET lease=?,lease_until=? WHERE id=? AND state='enabled' AND next_at=?
       AND (lease_until IS NULL OR lease_until<=?) AND goal_id IN (SELECT id FROM dispatchable_goals)`,
      owner,
      new Date(Date.now() + 120000).toISOString(),
      job.id,
      job.next_at,
      stamp,
    );
    if (!claimed.changes) return;
    const key = "job:" + job.id + ":" + job.next_at;
    try {
      if (
        !db.one(
          "SELECT 1 FROM agent_runs WHERE goal_id=? AND key=?",
          job.goal_id,
          key,
        )
      ) {
        const limits = this.limits(job.goal_id);
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        const count = db.must(
          "SELECT count(*) n FROM agent_runs WHERE goal_id=? AND created>=?",
          job.goal_id,
          day.toISOString(),
        ).n;
        const recent = db.one(
          "SELECT finished FROM agent_runs WHERE goal_id=? ORDER BY created DESC LIMIT 1",
          job.goal_id,
        );
        if (
          count >= limits.budget ||
          (recent &&
            (!recent.finished ||
              Date.now() - Date.parse(recent.finished) <
                limits.cooldown * 60000))
        ) {
          db.run(
            "UPDATE schedule_jobs SET lease=NULL,lease_until=?,last_error=? WHERE id=? AND lease=?",
            new Date(Date.now() + 60000).toISOString(),
            "等待运行额度或冷却时间",
            job.id,
            owner,
          );
          return;
        }
        await s.start(job.goal_id, key, job.instruction, false, "schedule");
      }
      db.run(
        "UPDATE schedule_jobs SET state=?,next_at=?,lease=NULL,lease_until=NULL,attempts=0,last_error=NULL,last_run=? WHERE id=? AND lease=? AND state='enabled'",
        job.kind === "interval" ? "enabled" : "disabled",
        new Date(Date.now() + job.minutes * 60000).toISOString(),
        stamp,
        job.id,
        owner,
      );
    } catch (e) {
      if (e instanceof DirectoryUnavailable) {
        db.run(
          "UPDATE schedule_jobs SET lease=NULL,lease_until=NULL WHERE id=? AND lease=?",
          job.id,
          owner,
        );
        return;
      }
      const issued = !!db.one(
        "SELECT 1 FROM agent_runs WHERE goal_id=? AND key=?",
        job.goal_id,
        key,
      );
      const attempts = job.attempts + 1;
      db.run(
        "UPDATE schedule_jobs SET state=?,attempts=?,last_error=?,lease=NULL,lease_until=? WHERE id=? AND lease=?",
        issued || attempts >= 3 ? "paused" : "enabled",
        attempts,
        (e as Error).message,
        new Date(Date.now() + 2 ** attempts * 1000).toISOString(),
        job.id,
        owner,
      );
    }
  }
}

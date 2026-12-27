import { insufficientBudget, remainingAllocation } from "./team-budget.ts";
import { createHash } from "node:crypto";
import type {
  Context,
  Observation,
} from "../../../packages/agent-core/src/index.ts";
import { runProjectCheck } from "./standalone-check.ts";
import { checkKind } from "../../../packages/codex-adapter/src/check.ts";
import { checksAllowed, goalAccess, goalBot } from "./bot-capabilities.ts";
import { botTasks } from "./bot-tasks.ts";
import { runFolders } from "./bot-folders.ts";
import { now, Problem, uid, type Row, type Store } from "./db.ts";
import { say } from "./language.ts";
import { post } from "./main-messages.ts";
import { desktopReceipt } from "./desktop-test.ts";
import { projectGrant } from "./project-checks.ts";
import { availableMember, eligible, reserveStep } from "./team-correction.ts";
import {
  assess,
  checkEvidence,
  reviewGuide,
  saveVerdict,
} from "./team-verification.ts";

// Claude has no command tool. Only the final host-managed sandbox test
// from the current writer can defer review. A failed assertion, baseline,
// auxiliary command or a check predating the last edit is not a retry.
export function holdReview(
  dev: Row,
  required: string | undefined,
  evidence: ReturnType<typeof checkEvidence>,
) {
  if (
    !evidence.blocked ||
    !evidence.blockedChecks.length ||
    !evidence.blockedChecks.every((c) => /^[a-f0-9]{64}$/.test(c.checkId))
  )
    return false;
  if (dev.provider === "codex")
    return evidence.blockedChecks.every((c) =>
      ["test", "validation"].includes(c.checkType),
    );
  const [check] = evidence.blockedChecks;
  return (
    dev.provider === "claude" &&
    !!required &&
    !evidence.failed &&
    evidence.blockedChecks.length === 1 &&
    check.run === dev.run &&
    check.seq > evidence.lastChange &&
    check.managedCheck === true &&
    check.blocked === true &&
    check.requiredId === required &&
    check.checkType === "test" &&
    check.environment === "sandbox" &&
    check.desktop === false &&
    check.passed === false
  );
}

function plan(db: Store, root: string, current?: ReturnType<typeof botTasks>) {
  const gate = db.one(
    `SELECT v.*,c.repair,c.recheck,t.check_id FROM team_verifications v
    LEFT JOIN team_corrections c USING(root) LEFT JOIN team_checks t USING(root)
    WHERE v.root=? AND v.state='blocked'`,
    root,
  );
  if (!gate) return;
  const tasks = current ?? botTasks(db, root);
  const task = (key: string) => tasks.find((t) => t.task_key === key);
  const dev = task(gate.repair ?? gate.developer);
  if (!dev?.run || dev.readOnly) return;
  const reviewer = task(gate.recheck ?? gate.reviewer);
  if (
    dev.provider !== "codex" &&
    (dev.provider !== "claude" ||
      !gate.check_id ||
      dev.status !== "succeeded" ||
      reviewer?.status !== "waiting" ||
      !reviewer.readOnly)
  )
    return;
  const project = db.runWorkspace(dev.run);
  const evidence = checkEvidence(
    db,
    dev.run,
    gate.repair ? task(gate.developer)?.run : undefined,
    gate.check_id,
    root,
  );
  return {
    gate,
    tasks,
    dev,
    project,
    evidence,
    reviewer,
  };
}

function available(db: Store, project: string) {
  const grant = db.one(
    `SELECT * FROM project_checks p WHERE workspace_id=? AND
    (once_only=0 OR (NOT EXISTS(SELECT 1 FROM team_checks WHERE check_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM check_retries WHERE grant_id=p.id)))`,
    project,
  );
  if (
    grant?.desktop &&
    !desktopReceipt(
      db.home,
      grant.id,
      db.must("SELECT path FROM workspaces WHERE id=?", project).path,
      grant.argv,
    )
  )
    return;
  return (
    grant && {
      id: grant.id as string,
      desktop: !!grant.desktop,
      hash: createHash("sha256").update(grant.argv).digest("hex"),
    }
  );
}

type Recovery = NonNullable<ReturnType<typeof plan>>;

// A replacement grant with identical arguments must not take over a Claude
// assignment. The author's original project and tool permissions still apply.
function retryGrant(db: Store, info: Recovery) {
  const { dev, gate, project, evidence } = info;
  const grant = available(db, project);
  if (!grant || !checksAllowed(db, dev.goal_id, grant.desktop)) return;
  if (dev.provider === "codex") return grant;
  if (
    grant.desktop ||
    grant.id !== gate.check_id ||
    !holdReview(dev, gate.check_id, evidence) ||
    grant.hash !== evidence.blockedChecks[0].checkId ||
    !goalAccess(db, dev.goal_id).claudeFiles ||
    !availableMember(db, dev)
  )
    return;
  const owner = goalBot(db, dev.goal_id);
  const revision =
    db.one("SELECT revision FROM run_capabilities WHERE run_id=?", dev.run)
      ?.revision ?? 0;
  if (!owner || owner.revision !== revision) return;
  try {
    const path = db.allowed(project);
    const folders = runFolders(db, dev.goal_id, project);
    const test = projectGrant(db, grant.id, project, gate.root).authorize(path);
    if (
      test &&
      !test.desktop &&
      checkKind(test.argv) === "test" &&
      folders?.some((f) => f.writable && f.path === path)
    )
      return grant;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
  }
}

export function recoveryView(
  db: Store,
  root: string,
  tasks: ReturnType<typeof botTasks>,
) {
  const info = plan(db, root, tasks);
  if (!info) return;
  const last = db.one(
    "SELECT id,state,title,review FROM check_retries WHERE root=? ORDER BY rowid DESC LIMIT 1",
    root,
  );
  const grant = retryGrant(db, info);
  return {
    last,
    project: db.must("SELECT name FROM workspaces WHERE id=?", info.project)
      .name,
    ...(info.dev.provider === "claude" && { originalSandboxOnly: true }),
    checks: info.evidence.blockedChecks.map((c) => ({
      source: c.seq,
      command: c.command,
      test: c.checkType === "test",
      validation: c.checkType === "validation",
      run: c.run,
      ...(grant &&
        c.checkId === grant.hash && {
          grant: grant.id,
          desktop: !!grant.desktop,
        }),
    })),
  };
}

function refresh(db: Store, root: string) {
  db.run(
    `INSERT OR REPLACE INTO conversation_changes(message_id)
    SELECT message_id FROM main_refs JOIN main_messages ON main_messages.id=message_id
    WHERE goal_id=? AND kind='ack'`,
    root,
  );
}

export class CheckRetries {
  private db: Store;
  private active = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();
  execute = runProjectCheck;
  constructor(db: Store) {
    this.db = db;
    // Earlier versions could interrupt a reviewer without persisting the
    // developer's blocked checks. Restore the recovery action only. Neither
    // the original problem message nor the interrupted run is replayed.
    for (const gate of db.all(`SELECT v.*,c.repair,c.recheck FROM team_verifications v
      LEFT JOIN team_corrections c USING(root)
      JOIN goals g ON g.id=v.root AND g.state='active'
      JOIN team_receipts m ON m.origin='plan:'||v.root AND m.kind='problem'
      JOIN agent_runs r ON r.key=coalesce(c.recheck,v.reviewer)
      WHERE v.state IS NULL AND r.status='interrupted'`)) {
      const verdict = assess(db, gate, botTasks(db, gate.root));
      if (verdict.state === "blocked") saveVerdict(db, gate.root, verdict);
    }
    db.run(
      "UPDATE check_retries SET state='interrupted',title=? WHERE state='running'",
      say("Check interrupted. No automatic replay."),
    );
  }
  start(root: string, source: number, grantId: string, last: string | null) {
    const db = this.db;
    const { id, workspace, test, validReceipt } = db.tx(() => {
      const info = plan(db, root);
      if (!info)
        throw new Problem(
          say("The project test changed. Refresh Settings."),
          409,
        );
      const { dev, project, evidence } = info;
      const grant = retryGrant(db, info);
      const check = evidence.blockedChecks.find((c) => c.seq === source);
      if (
        (db.one(
          "SELECT id FROM check_retries WHERE root=? ORDER BY rowid DESC LIMIT 1",
          root,
        )?.id ?? null) !== last ||
        !check ||
        !grant ||
        grant.id !== grantId ||
        grant.hash !== check.checkId ||
        db.one(
          "SELECT 1 FROM check_retries WHERE workspace_id=? AND state='running'",
          project,
        ) ||
        db.one(
          "SELECT 1 FROM agent_runs r JOIN run_workspaces w ON r.id=w.run_id WHERE w.workspace_id=? AND r.finished IS NULL",
          project,
        )
      )
        throw new Problem(
          say(
            "Check unavailable. Verify the project grant and wait for running work.",
          ),
          409,
        );
      const workspace = db.allowed(project);
      const test = projectGrant(db, grantId, project, root);
      const validate = () => {
        const folders = runFolders(db, dev.goal_id, project);
        const active = dev.provider === "claude" ? plan(db, root) : info;
        if (
          !db.one("SELECT 1 FROM goals WHERE id=? AND state='active'", root) ||
          !checksAllowed(db, dev.goal_id, test.desktop) ||
          (dev.provider === "claude" &&
            (!active ||
              active.dev.run !== dev.run ||
              active.evidence.blockedChecks[0]?.seq !== source ||
              retryGrant(db, active)?.id !== grantId)) ||
          (test.desktop && folders?.filter((f) => f.writable).length !== 1) ||
          !folders?.some((f) => f.path === workspace && f.writable) ||
          !test.authorize(workspace)
        )
          throw new Problem(
            say(
              "Check unavailable. Verify the project grant and wait for running work.",
            ),
            409,
          );
      };
      validate();
      const id = uid();
      db.run(
        `INSERT INTO check_retries(id,root,source,workspace_id,grant_id,state,title,created)
        VALUES(?,?,?,?,?,'running',?,?)`,
        id,
        root,
        source,
        project,
        grantId,
        say("Running the authorized check…"),
        now(),
      );
      refresh(db, root);
      return {
        id,
        workspace,
        validReceipt: (e: Observation) => {
          if (dev.provider === "codex") return true;
          try {
            validate();
          } catch (error) {
            if (error instanceof Problem) return false;
            throw error;
          }
          return (
            e.type === "team.activity" &&
            e.data?.managedCheck === true &&
            !e.data.baselineCheck &&
            !e.data.diagnostic &&
            e.data.environment === "sandbox" &&
            e.data.desktop === false &&
            e.data.checkId === check.checkId &&
            e.data.checkType === "test" &&
            typeof e.data.passed === "boolean"
          );
        },
        test: {
          ...test,
          authorize: (path: string, launch?: boolean) => {
            validate();
            return test.authorize(path, launch);
          },
        },
      };
    });
    const controller = new AbortController();
    let receipt: Observation | undefined;
    const ctx: Context = {
      id,
      workspace,
      requiredTest: test,
      reference() {},
      instruction: "",
      withdrawalRequested: () => controller.signal.aborted,
      emit(e) {
        if (e.data?.managedCheck && e.data.requiredId === grantId) receipt = e;
      },
    };
    const done = Promise.resolve()
      .then(() =>
        controller.signal.aborted
          ? undefined
          : this.execute(ctx, controller.signal),
      )
      .catch(() => {})
      .then(() => {
        const state =
          controller.signal.aborted || !receipt || !validReceipt(receipt)
            ? "interrupted"
            : receipt.data?.blocked
              ? "blocked"
              : receipt.data?.exitCode === 0 && receipt.data.passed
                ? "passed"
                : "failed";
        db.tx(() => {
          db.run(
            "UPDATE check_retries SET state=?,title=? WHERE id=?",
            state,
            state === "interrupted"
              ? say("Check interrupted. No automatic replay.")
              : receipt!.title,
            id,
          );
          if (state === "passed" || state === "failed")
            afterRetry(db, root, id);
          refresh(db, root);
        });
      })
      .catch(() => {
        db.run(
          "UPDATE check_retries SET state='interrupted',title=? WHERE id=?",
          say("Check interrupted. No automatic replay."),
          id,
        );
        refresh(db, root);
      })
      .finally(() => {
        this.active.delete(id);
      });
    this.active.set(id, { controller, done });
    return { id };
  }
  cancel(id: string) {
    this.active.get(id)?.controller.abort();
  }
  async close() {
    for (const entry of this.active.values()) entry.controller.abort();
    await Promise.allSettled([...this.active.values()].map((a) => a.done));
  }
}

function afterRetry(db: Store, root: string, id: string) {
  const info = plan(db, root);
  if (!info) return;
  const { tasks, evidence } = info;
  const source = info.reviewer;
  const allocation = source && remainingAllocation(db,source.goal_id);
  const reviewer: Row | undefined = source && {
    ...source,
    budget: allocation?.remaining == null ? 0 : source.tokens + allocation.remaining,
  };
  if (evidence.blocked) {
    saveVerdict(db, root, {
      state: "blocked",
      reason: say("Some checks still need permission."),
    });
    return;
  }
  // Nothing was spent on a deferred reviewer. Re-open the original
  // queue rather than funding a duplicate review goal.
  if (source?.status==="waiting" && !evidence.failed && evidence.tested) {
    db.run("UPDATE team_receipts SET origin=? WHERE origin=?", "check-hold:"+id, "plan:"+root);
    db.run("UPDATE team_verifications SET state=NULL,reason=NULL WHERE root=?",root);
    return;
  }
  if (
    evidence.failed ||
    !evidence.tested ||
    !reviewer?.readOnly ||
    !eligible(db, reviewer)
  ) {
    saveVerdict(
      db,
      root,
      evidence.failed
        ? { state: "failed", reason: say("The repeated check failed.") }
        : {
            state: "missing",
            reason: reviewer && insufficientBudget(reviewer)
              ? say("Check passed. Too little budget remains for independent recheck.")
              : say("Check passed. Independent review is still required."),
          },
    );
    return;
  }
  const review = reserveStep(
    db,
    reviewer,
    tasks.length,
    tasks.at(-1)!.stage + 1,
    "仅独立复核补测结果与当前代码，不修改文件。",
  );
  db.run("UPDATE check_retries SET review=? WHERE id=?", review, id);
  db.run(
    `INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status)
    SELECT task_key,g.id,'goal',g.id,g.description,?,'queued' FROM bot_tasks t JOIN goals g ON t.goal_id=g.id WHERE task_key=?`,
    now(),
    review,
  );
  saveVerdict(db, root, {
    state: "blocked",
    reason: say("Check passed. Independent review queued."),
  });
}

export function retryHandoff(db: Store, key: string) {
  const record = db.one(`SELECT r.root FROM check_retries r JOIN team_verifications v USING(root)
    LEFT JOIN team_corrections c USING(root)
    WHERE r.review=? OR (r.state='passed' AND r.review IS NULL AND coalesce(c.recheck,v.reviewer)=?)`, key,key);
  if (!record) return "";
  const receipts = db.all(
    `SELECT json_extract(e.payload,'$.command') command,r.title,r.state FROM check_retries r
    JOIN raw_events e ON r.source=e.seq WHERE r.root=? AND r.state='passed'`,
    record.root,
  );
  return (
    reviewGuide +
    "以下是权限恢复后的最新补测记录，仅替代同一命令原先的环境阻断。核对当前代码和未解决问题。" +
    JSON.stringify(receipts)
  );
}

export function finishRetryReviews(db: Store) {
  for (const row of db.all(
    "SELECT * FROM check_retries WHERE review IS NOT NULL AND reviewed=0",
  )) {
    const info = plan(db, row.root);
    const qa = info?.tasks.find((t) => t.task_key === row.review);
    if (
      !info ||
      !qa ||
      !["succeeded", "failed", "interrupted"].includes(qa.status)
    )
      continue;
    db.tx(() => {
      const verdict =
        qa.status === "succeeded"
          ? assess(db, { ...info.gate, recheck: row.review }, info.tasks)
          : {
              state: "missing",
              reason: say(
                "Check passed. Independent review is still required.",
              ),
            };
      db.run("UPDATE check_retries SET reviewed=1 WHERE id=?", row.id);
      saveVerdict(db, row.root, verdict);
      post(
        db,
        "assistant",
        verdict.state === "passed" ? "result" : "problem",
        [verdict.reason, qa.reply].filter(Boolean).join("\n\n"),
        [row.root],
        "check-review:" + row.id,
      );
    });
  }
}

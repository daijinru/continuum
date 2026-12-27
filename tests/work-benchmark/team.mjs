import { firstDelivery } from "./revision.mjs";
import { finalUsage } from "./usage.mjs";
import { execTrace } from "../../apps/api/src/usage.ts";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../../apps/api/src/server.ts";
import { botTasks } from "../../apps/api/src/bot-tasks.ts";
import { modelName } from "./solo.mjs";
import {
  checkEvidence,
  requiredCheckProgress,
  documentReview,
  documentVerdictLine,
  reviewDecision,
} from "../../apps/api/src/team-verification.ts";

// A single Bot may run the requested test in the sandbox. This observation
// is never a substitute for a reserved owner check or an independent verdict.
export function singleCheck(db, run, argv) {
  const id = createHash("sha256").update(JSON.stringify(argv)).digest("hex");
  const { lastChange, checks } = checkEvidence(db, run);
  const latest = checks.find((c) => c.run === run && c.checkId === id);
  if (
    !latest ||
    latest.seq <= lastChange ||
    latest.managedCheck !== true ||
    latest.diagnostic ||
    latest.checkType !== "test"
  )
    return "missing";
  if (latest.blocked) return "blocked";
  if (
    !lastChange ||
    latest.environment !== "sandbox" ||
    !Number.isInteger(latest.exitCode)
  )
    return "missing";
  return latest.passed === true && latest.exitCode === 0
    ? "observed-pass"
    : "failed";
}

// Also usable on a retained run. This reads the persisted receipt and never
// asks a model to judge its own answer again.
export function evidence(db, root, rows, check) {
  const gate = db.one(
    "SELECT * FROM team_verifications LEFT JOIN team_corrections USING(root) WHERE root=?",
    root,
  );
  const reader = rows.findLast(
    (r) => r.readOnly && !r.reportOnly && r.stage > 0,
  );
  const verdict = reviewDecision(
    documentVerdictLine(reader?.reply ?? ""),
  ).decision;
  const review =
    gate?.state ??
    (documentReview(rows)
      ? "flagged"
      : verdict === "通过"
        ? "passed"
        : "unconfirmed");
  const delivery = db.one(
    "SELECT receipt FROM delivery_checks WHERE origin=?",
    "plan:" + root,
  );
  return {
    review,
    ...(check
      ? { check: (gate && requiredCheckProgress(db, gate, rows)) || "missing" }
      : {
          fileChecks: JSON.parse(delivery?.receipt ?? "[]").map((c) => c.state),
        }),
  };
}

// The database is private to one attempt. Keep all invocations, including
// failed planners and corrections. A follow-up evidence request is a new
// step, not a retry of the original check.
export function invocation(c, step, rows) {
  if (c.source.startsWith("exec:")) {
    const info = execTrace.getStore()?.get(c.source);
    return {
      purpose: info?.purpose ?? "unknown",
      attempt: info?.attempt ?? null,
      retry: info ? info.attempt > 1 : null,
    };
  }
  let purpose = "write";
  if (c.file_repair) purpose = "repair";
  else if (c.file_recheck) purpose = "recheck";
  else if (step?.interrupted_run && step.run === c.source)
    purpose =
      c.previous_status === "succeeded" ? "verdict-confirmation" : "recovery";
  else if (step?.evidence)
    purpose = step.evidence === "supply" ? "evidence" : "verify-evidence";
  else if (step?.reportOnly) purpose = "summary";
  else if (step?.correction) purpose = step.readOnly ? "recheck" : "repair";
  else if (step?.retryReview) purpose = "recheck";
  else if (step?.readOnly)
    purpose = rows.some((r) => !r.readOnly && r.stage < step.stage)
      ? "review"
      : "research";
  return { purpose, attempt: 1, retry: false };
}

export function metrics(db, rows, writerId, observedAt) {
  const main = db.must(
    "SELECT b.id,b.provider FROM bots b JOIN main_bot m ON b.id=m.bot_id",
  );

  const usage = db
    .all(
      `SELECT c.*, r.goal_id, r.provider, g.bot_id,prev.status previous_status,
    EXISTS(SELECT 1 FROM file_repairs WHERE message=r.key) file_repair,
    EXISTS(SELECT 1 FROM reviewed_repairs WHERE recheck=r.key) file_recheck,
    coalesce(r.finished,c.finished) ended, coalesce(r.status,c.outcome) status
    FROM model_calls c LEFT JOIN agent_runs r ON r.id=c.source
    LEFT JOIN team_recoveries x ON x.recovery=r.key LEFT JOIN agent_runs prev ON prev.id=x.source_run
    LEFT JOIN bot_goals g ON g.goal_id=r.goal_id ORDER BY c.seq`,
    )
    .map((c) => {
      const step = rows.find((r) => r.goal_id === c.goal_id);
      const planner = c.source.startsWith("exec:");
      const detail = invocation(c, step, rows);
      // Count provider notifications within this run, not additional calls.
      const retries = c.provider === "claude" && !planner
        ? db.one(
            "SELECT count(*) providerRetries, max(json_extract(payload,'$.quietMs')) longestRetryGapMs " +
              "FROM raw_events WHERE run_id=? AND type IN ('team.activity','agent.activity') " +
              "AND json_type(payload,'$.providerRetry')='true' AND json_type(payload,'$.quietMs')='integer' " +
              "AND json_extract(payload,'$.quietMs')>=0",
            c.source,
          )
        : undefined;
      const role = planner
        ? "planner"
        : step?.evidence || step?.reportOnly || detail.purpose === "research"
          ? "other"
          : step?.readOnly
            ? "reviewer"
            : c.bot_id === writerId || c.bot_id === main.id
              ? "writer"
              : "other";
      return {
        role,
        provider: c.provider ?? main.provider,
        ...(role === "writer" && {
          actor: c.bot_id === main.id ? "main" : "bot",
        }),
        model: modelName(c.model) ? c.model : null,
        effort: c.effort,
        input: c.input_tokens,
        output: c.output_tokens,
        cachedInput: c.cached_input,
        total: c.total,
        ms: c.ended
          ? Date.parse(c.ended) - Date.parse(c.started)
          : observedAt == null
            ? null
            : observedAt - Date.parse(c.started),
        fallback: !!c.fallback,
        ...detail,
        ...retries,
        status: c.status,
      };
    });
  const writers = usage.filter((c) => c.role === "writer");
  const distinct = (key) =>
    writers.length && writers.every((w) => w[key] === writers[0][key])
      ? writers[0][key]
      : null;
  return {
    writer: distinct("provider"),
    writerActor: distinct("actor"),
    models: [...new Set(usage.map((c) => c.model).filter(Boolean))],
    tokens:
      usage.length && usage.every((c) => c.total != null)
        ? usage.reduce((n, c) => n + c.total, 0)
        : null,
    calls: usage.length,
    usage,
  };
}

export function team(input, open = createServer) {
  return execTrace.run(new Map(), () => runTeam(input, open));
}

async function runTeam(
  {
    home,
    path,
    prompt,
    timeout,
    writer,
    check,
    provider: lane = "team",
    drill,
  },
  open = createServer,
) {
  if (
    drill &&
    (lane !== "team" || check || drill.id !== "08-dispatch-revision-drill")
  )
    throw Error("The revision drill requires the synthetic dispatch team");
  let first,
    revisionRequested = false;
  const { app, db, worker, token, s } = await open({
    home,
    seed: false,
    worker: false,
  });
  const start = Date.now();
  const reviewer = writer === "codex" ? "claude" : "codex";
  const ids = [];
  let lastRows = [];
  let route = "none";
  async function post(url, payload) {
    const res = await app.inject({
      url: "/api/v1" + url,
      method: "POST",
      payload,
      headers: { "x-continuum-token": token },
    });
    if (res.statusCode !== 200) throw new Error(url + " " + res.statusCode);
    return res.json().data;
  }
  function result(status, reason, rows = []) {
    return finalUsage({
      status,
      reason,
      route,
      configuredWriter: writer,
      ...(drill && { first, revisionRequested }),
      members: rows.map((r) => [
        r.provider,
        r.status,
        r.readOnly ? "read" : "write",
      ]),
      ...metrics(db, rows, ids[0], Date.now()),
    });
  }
  try {
    // Keep worker model selection at the same tier as the direct CLIs.
    // Do not change routing, permissions, budgets or the planner.
    for (const provider of [writer, reviewer]) {
      const adapter = s.adapters[provider];
      const run = adapter.start.bind(adapter);
      adapter.start = (context) => run({ ...context, workload: "standard" });
    }
    for (const [name, provider, role, readOnly] of [
      [
        "执行员",
        writer,
        check
          ? "负责实际开发，修复代码并核对规则。"
          : "负责处理业务资料，计算并写入指定成果文件。",
        false,
      ],
      [
        "复核员",
        reviewer,
        "独立只读复核，打开实际文件核对原始输入和交付，指出具体错误。",
        true,
      ],
    ]) {
      ids.push(
        await post("/bots", {
          name,
          provider,
          role,
          automatic: true,
          folders: [{ path, writable: !readOnly }],
          access: { readOnly },
        }),
      );
    }
    const workspaceId = db.workspace(path).id;
    if (check)
      await post("/workspaces/" + workspaceId + "/check", {
        argv: check,
        once: true,
      });
    const control =
      lane === "bot"
        ? "@执行员 "
        : lane === "team"
          ? "请安排团队先后协作。先由执行员" +
            (check
              ? "开发修复源码，使用系统预设验收测试。"
              : "按要求实际写文件。") +
            "随后由复核员只读打开原始资料和交付文件，独立核实并在回复末行明确写出验收结论。\n"
          : "";
    const { id } = await post("/conversation/messages", {
      key: randomUUID(),
      workspaceId,
      text: control + prompt,
    });
    const goals = db.all(
      `SELECT m.goal_id,g.bot_id,t.root
      FROM main_refs m LEFT JOIN bot_goals g USING(goal_id)
      LEFT JOIN bot_tasks t USING(goal_id) WHERE m.message_id=?`,
      id,
    );
    if (goals.length !== 1)
      return result(
        "blocked",
        goals.length ? "multiple-goals" : "no-assignment",
      );
    const { root, goal_id: goal, bot_id: bot } = goals[0];
    route = root ? "team" : "single";
    if (lane === "team" && !root) return result("blocked", "no-team");
    if (lane === "bot" && (root || bot !== ids[0]))
      return result("blocked", "wrong-bot");
    while (Date.now() - start < timeout) {
      await worker.tick();
      if (!root) {
        const run = db.one(
          `SELECT r.*,m.kind,d.receipt FROM agent_runs r
          LEFT JOIN main_messages m ON m.origin='run:'||r.id
          LEFT JOIN delivery_checks d ON d.origin='run:'||r.id
          WHERE r.goal_id=? ORDER BY r.created DESC LIMIT 1`,
          goal,
        );
        if (run?.status === "waiting_approval" || run?.kind === "question")
          return result("blocked", "needs-input");
        if (run?.finished || run?.status === "unknown") {
          const ok = run.status === "succeeded";
          return {
            ...result(
              ok ? "completed" : "error",
              ok ? undefined : "member-failed",
            ),
            receipt: run.kind,
            fileChecks: JSON.parse(run.receipt ?? "[]").map((c) => c.state),
            ...(check && { check: singleCheck(db, run.id, check) }),
          };
        }
        await wait(200);
        continue;
      }
      const rows = botTasks(db, root);
      lastRows = rows;
      const receipt = db.one(
        "SELECT id,kind FROM main_messages WHERE origin=?",
        "plan:" + root,
      );
      if (rows.some((r) => r.question || r.status === "waiting_approval"))
        return result("blocked", "needs-input", rows);
      if (receipt) {
        if (rows.some((r) => r.status !== "succeeded"))
          return result("error", "member-failed", rows);
        if (
          rows[0]?.provider !== writer ||
          rows[0].readOnly ||
          !rows.some(
            (r) =>
              r.provider === reviewer &&
              r.readOnly &&
              !r.reportOnly &&
              r.stage > rows[0].stage &&
              r.reply,
          )
        )
          return result("blocked", "missing-handoff", rows);
        const completed = {
          ...result("completed", undefined, rows),
          receipt: receipt.kind,
          ...evidence(db, root, rows, check),
        };
        if (drill && !first) {
          first = firstDelivery(drill, path, completed, Date.now() - start);
          const offer = db.one(
            "SELECT json_extract(f.gaps,'$[0].path') path FROM file_repairs f JOIN main_messages m USING(origin) " +
              "WHERE m.id=? AND f.message IS NULL AND json_extract(f.gaps,'$[0].priorDigest') IS NOT NULL",
            receipt.id,
          );
          if (
            first.reproduced &&
            !first.artifactPass &&
            first.receipt === "problem" &&
            first.review === "flagged" &&
            offer?.path === "result.json"
          ) {
            await post(
              "/conversation/messages/" + receipt.id + "/repair-files",
              { revise: offer.path },
            );
            revisionRequested = true;
            continue;
          }
          return { ...completed, first };
        }
        return completed;
      }
      await wait(200);
    }
    return result("timeout", "deadline", root ? botTasks(db, root) : []);
  } catch (error) {
    if (/^\/[\w/-]+ \d{3}$/.test(error.message))
      return result("error", error.message, lastRows);
    throw error;
  } finally {
    await app.close();
  }
}

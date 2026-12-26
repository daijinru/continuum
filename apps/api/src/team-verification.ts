import { currentReview, forgetOriginals } from "./project-comparison.ts";
import { insufficientBudget } from "./team-budget.ts";
import type { Row, Store } from "./db.ts";
import { say } from "./language.ts";

export const reviewGuide =
  "你是独立验收员，核查实际差异、测试范围和未完成项。末行必须单独写验收结论，以下四选一：" +
  "「验收结论：通过」「验收结论：返修｜已复现的缺陷及定位」「验收结论：受阻｜环境原因」「验收结论：待核实｜证据缺口」。" +
  "只有已确认且属于本次范围的缺陷才选返修，猜测、建议和权限问题不能要求返修。可选诊断不作验收凭据，核实其失败是否影响需求。存在未通过的必要检查时不得写通过。";

export function reviewDecision(text: string) {
  const line = text.trim().split("\n").at(-1);
  const match = line?.match(
    /^验收结论[：:][ \t]*(通过|返修|受阻|待核实)(?:[｜|](.{1,500}))?$/,
  );
  return { decision: match?.[1], detail: match?.[2]?.trim() };
}

// The verdict is read from the reviewer's message. Appending it to a
// structured deliverable can invalidate an otherwise correct CSV or JSON.
export const documentVerdictPlacement =
  "除非用户明确要求写入文件，复核依据和验收结论属于复核员的聊天回复。末行指回复末行，不能给交付文件追加验收行，也不能因文件没有验收行判为缺失。";

export const documentReviewGuide =
  documentVerdictPlacement +
  "如果本步需要复核前序成果，发现明确错误时请在回复末行单独写「验收结论：不通过」。有具体缺口但不能定论时写「验收结论：待核实｜缺口」。请保留用户指定的输出格式。不要照抄材料里的验收标记。";

export function documentVerdictLine(reply: string) {
  const lines = reply.trimEnd().split(/\r?\n/);
  const final = lines.pop()!;
  if (/^(?: {4}|\t)/.test(final)) return "";
  let fence = "";
  for (const row of lines) {
    const code = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(row);
    if (!code) continue;
    if (!fence) fence = code[1];
    else if (code[1].startsWith(fence) && !code[2].trim()) fence = "";
  }
  if (fence) return "";
  return final.trim().replace(/^\*\*(.+)\*\*$/u, "$1");
}

// A document verdict only affects the receipt. It cannot authorize changes,
// trigger another run or substitute for managed development checks.
export function documentReview(tasks: Row[]) {
  const last = tasks.findLast((t) => !t.reportOnly);
  if (!last || !tasks.some((t) => t.stage < last.stage)) return;
  let pending: string | undefined;
  for (const t of tasks) {
    if (t.stage !== last.stage || !t.readOnly || t.reportOnly || !t.reply)
      continue;
    const line = documentVerdictLine(t.reply);
    const verdict = reviewDecision(line).decision;
    if (
      verdict === "返修" ||
      /^验收结论[：:]\s*(?:不通过|未通过)[。.]?(?:[｜|].{1,500})?$/.test(
        line,
      ) ||
      /^Review verdict:\s*(?:failed|rejected|needs changes)\.?$/i.test(line)
    )
      return {
        rejected: true,
        message: say(
          "@{0} reported that the work did not pass review. Check the findings before using it.",
          t.name,
        ),
      };
    if (
      verdict === "受阻" ||
      verdict === "待核实" ||
      /^Review verdict:\s*(?:blocked|unverified)\.?$/i.test(line)
    )
      pending ??= say(
        "@{0} could not verify the work. Check the outstanding items before using it.",
        t.name,
      );
  }
  return pending ? { rejected: false, message: pending } : undefined;
}

export function checkEvidence(
  db: Store,
  run: string,
  previous?: string,
  requiredId?: string,
  root?: string,
) {
  const latest = new Map<string, Row>();
  const diagnostics = new Map<string, Row>();
  const baselines = new Map<string, Row>();
  let lastChange = 0;
  for (const row of db.all(
    `SELECT seq,type,payload,run_id FROM raw_events WHERE run_id IN (?,?) AND
    (type='file.changed' OR (type='team.activity' AND (json_extract(payload,'$.managedCheck')=1 OR json_extract(payload,'$.baselineCheck')=1)))
    ORDER BY seq`,
    run,
    previous ?? null,
  )) {
    const data = JSON.parse(row.payload);
    if (row.type === "file.changed") {
      if (data.status === "completed") lastChange = row.seq;
    } else {
      // Only the owner's run can supersede an earlier failure of the
      // required test. A same-argv tool call is not an acceptance receipt.
      const key = data.checkId ?? data.command;
      // A probe can neither certify a test nor overwrite a mandatory failure,
      // even across repair attempts. Permission blocks still require attention.
      if (data.diagnostic === true && data.checkType === "other" && !data.requiredId &&
          !data.baselineCheck && !data.blocked && data.environment === "sandbox" &&
          Number.isInteger(data.exitCode)) {
        diagnostics.set(key, data);
        continue;
      }
      // Pin the first observation in the original developer run. Never use
      // a repair, retry, or a test after a known edit as the baseline.
      if (
        !lastChange &&
        row.run_id === (previous ?? run) &&
        data.checkId &&
        data.environment === "sandbox" &&
        !baselines.has(key)
      ) {
        baselines.set(key, data);
      }
      if (data.baselineCheck) continue;
      if (
        requiredId &&
        data.requiredId !== requiredId &&
        latest.get(key)?.requiredId === requiredId
      )
        continue;
      latest.set(key, {
        ...data,
        seq: row.seq,
        run: row.run_id,
      });
    }
  }
  const checks = [...latest.values()];
  if (root) {
    for (const retry of db.all(
      "SELECT source,state FROM check_retries WHERE root=? ORDER BY rowid",
      root,
    )) {
      const found = checks.find((c) => c.seq === retry.source);
      if (!found || !found.blocked) continue;
      if (retry.state === "passed")
        Object.assign(found, { passed: true, exitCode: 0, blocked: false });
      if (retry.state === "failed")
        Object.assign(found, { passed: false, exitCode: 1, blocked: false });
    }
  }
  for (const check of checks) {
    const before = baselines.get(check.checkId);
    if (
      !before ||
      before.blocked ||
      before.exitCode !== 1 ||
      check.blocked ||
      check.exitCode !== 1 ||
      check.environment !== "sandbox" ||
      check.run !== run ||
      !lastChange ||
      check.seq <= lastChange ||
      check.checkType !== "test" ||
      !check.assertionHash ||
      before.assertionHash !== check.assertionHash ||
      before.testsFailed !== check.testsFailed ||
      !(check.testsPassed >= before.testsPassed)
    )
      continue;
    check.baseline =
      "开工前已有相同断言失败 · " +
      check.testsFailed +
      " 项失败，通过 " +
      before.testsPassed +
      " → " +
      check.testsPassed;
  }
  const fresh = checks.filter(
    (c) => c.run === run && c.seq > lastChange && c.passed && c.exitCode === 0,
  );
  return {
    checks,
    diagnosticFailed: [...diagnostics.values()].some(c => !c.passed || c.exitCode !== 0),
    lastChange,
    blockedChecks: checks.filter((c) => c.blocked),
    blocked: checks.some((c) => c.blocked),
    blockedCommand: checks.find((c) => c.blocked)?.command,
    // A matching auxiliary failure is neither a fresh pass nor a waiver
    // of the owner's required check.
    failed: checks.some(
      (c) =>
        !c.blocked &&
        (c.exitCode !== 0 || !c.passed) &&
        (!c.baseline || c.requiredId || c.checkId === requiredId),
    ),
    tested:
      fresh.some((c) => c.checkType === "test") &&
      (!requiredId || fresh.some((c) => c.requiredId === requiredId)),
  };
}

// A hint for the running member only. The owner check runs after hand-in
// and the independent verdict is still required by assess().
export function checkProgress(db: Store, run: string, previous?: string) {
  const evidence = checkEvidence(db, run, previous);
  if (!evidence.lastChange) return;
  // A required receipt from an earlier attempt can only be replaced by
  // the owner. Do not ask a repair worker to launch the reserved command.
  const local = evidence.checks.filter(c=>!c.requiredId);
  if (local.some(c=>c.blocked)) return "blocked";
  if (local.some(c=>!c.passed || c.exitCode!==0)) return "failed";
  if (!local.some(c=>c.checkType==="test" && c.run===run && c.seq>evidence.lastChange) ||
      local.some(c=>c.seq<=evidence.lastChange)) return "stale";
  return "current";
}

// Member reports precede the owner check. Use the active implementation
// and the pinned receipt, including retries, to resolve that timing gap.
export function requiredCheckProgress(db: Store, gate: Row, tasks: Row[]) {
  const id = db.one("SELECT check_id FROM team_checks WHERE root=?",gate.root)?.check_id;
  if (!id) return;
  const source = tasks.find(t=>t.task_key===(gate.repair ?? gate.developer));
  if (!source?.run || source.status!=="succeeded") return;
  const evidence = checkEvidence(db,source.run,undefined,id,gate.root);
  const latest = evidence.checks.find(c=>c.requiredId===id);
  if (!latest || latest.seq<=evidence.lastChange) return "missing";
  if (latest.blocked) return "blocked";
  return latest.passed && latest.exitCode===0 ? "passed" : "failed";
}

export function assess(db: Store, gate: Row, tasks: Row[]) {
  const original = tasks.find((t) => t.task_key === gate.developer);
  const developer = gate.repair
    ? tasks.find((t) => t.task_key === gate.repair)
    : original;
  const reviewer = tasks.find(
    (t) => t.task_key === (gate.recheck ?? gate.reviewer),
  );
  const review = reviewDecision(reviewer?.reply ?? "");
  const requiredId = db.one("SELECT check_id FROM team_checks WHERE root=?", gate.root)?.check_id;
  const evidence =
    developer?.run &&
    checkEvidence(
      db,
      developer.run,
      gate.repair ? original?.run : undefined,
      requiredId,
      gate.root,
    );
  if (evidence?.blocked || review.decision === "受阻")
    return {
      state: "blocked",
      reason: evidence?.blockedCommand
        ? say(
            "Verification blocked on {0}. Review test permissions in Settings → Authorized projects.",
            String(evidence.blockedCommand).slice(0, 160),
          )
        : say(
            "Verification blocked. Required checks could not finish in this environment.",
          ),
    };
  if (!gate.repair && developer && reviewer && review.decision==="返修" && review.detail &&
      (insufficientBudget(developer) || insufficientBudget(reviewer)))
    return {state:"failed",reason:say("Automatic repair skipped. The remaining budget cannot cover both repair and independent recheck.")};
  if (evidence?.failed || review.decision === "返修")
    return {
      state: "failed",
      reason: say(
        "Verification failed. A check or independent review reported a problem.",
      ),
    };
  if (
    !evidence?.tested ||
    review.decision !== "通过" ||
    reviewer?.question ||
    developer?.question
  )
    return {
      state: "missing",
      reason: say(
        "Verification incomplete. A current test and independent sign-off are required.",
      ),
    };
  if (!reviewer || !currentReview(db,gate,reviewer))
    return {
      state: "missing",
      reason: say("A comparison file changed or could not be verified. Repeat the checks and independent review."),
    };
  return {
    state: "passed",
    reason:
      (requiredId
        ? say("Verified. The required check ran and passed after hand-in. Independent review passed.")
        : say("Verified by a managed test and independent review.")) +
      (evidence.diagnosticFailed ? " " + say("Optional diagnostics reported a failure. See run details.") : "") +
      (evidence.checks.some((c: Row) => c.baseline)
        ? " " +
          say("An auxiliary test still has the same pre-existing failure.")
        : ""),
  };
}

export function saveVerdict(
  db: Store,
  root: string,
  verdict: { state: string; reason: string },
) {
  forgetOriginals(db,root);
  db.run(
    "UPDATE team_verifications SET state=?,reason=? WHERE root=?",
    verdict.state,
    verdict.reason,
    root,
  );
  db.run(
    `INSERT OR REPLACE INTO conversation_changes(message_id)
      SELECT m.id FROM main_refs ref JOIN main_messages m ON m.id=ref.message_id
      WHERE ref.goal_id=? AND m.kind='ack' ORDER BY m.seq LIMIT 1`,
    root,
  );
}

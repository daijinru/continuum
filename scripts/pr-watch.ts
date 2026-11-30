import { setTimeout as delay } from "node:timers/promises";

type Check = {
  name?: string;
  conclusion?: string;
  detailsUrl?: string;
  // Legacy status contexts use a different shape from Actions check runs.
  context?: string;
  state?: string;
  targetUrl?: string;
  status?: string;
};
type Snapshot = {
  number: number;
  url: string;
  state: string;
  baseRefName: string;
  headRefOid: string;
  headRefName: string;
  isCrossRepository: boolean;
  isDraft: boolean;
  autoMergeRequest: object | null;
  mergeCommit: { oid: string } | null;
  mergeStateStatus: string;
  reviewDecision: string;
  statusCheckRollup: Check[];
};

export const watchFields =
  "number,url,state,baseRefName,headRefOid,headRefName,isCrossRepository,isDraft,autoMergeRequest,mergeCommit,mergeStateStatus,reviewDecision,statusCheckRollup";
const bad = new Set([
  "FAILURE",
  "ERROR",
  "CANCELLED",
  "TIMED_OUT",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
  "STALE",
]);

function assess(p: Snapshot) {
  if (p.baseRefName !== "main" || p.isCrossRepository)
    return {
      outcome: "wrong_target",
      next: "Check the PR number. The watcher follows PRs into main in this repository.",
    };
  if (p.state === "MERGED" && p.mergeCommit?.oid) return { outcome: "merged" };
  if (p.state === "CLOSED")
    return { outcome: "closed", next: "The PR closed without merging. Check the reason." };
  if (p.isDraft)
    return { outcome: "draft", next: "The PR is a draft. Confirm its intended delivery stage." };
  if (p.mergeStateStatus === "DIRTY")
    return {
      outcome: "conflicts",
      next: "Merge the latest origin/main into the original work branch, resolve conflicts, verify, and push.",
    };
  if (p.mergeStateStatus === "BEHIND")
    return {
      outcome: "behind",
      next: "Sync the work branch with origin/main, verify, push, and resume watching.",
    };
  const failures = p.statusCheckRollup
    .filter((c) => bad.has(c.conclusion || c.state || ""))
    .map((c) => ({
      name: c.name ?? c.context,
      result: c.conclusion || c.state,
      url: c.detailsUrl || c.targetUrl,
    }));
  if (failures.length)
    return {
      outcome: "checks_failed",
      failures,
      next: "Read the failed job logs. Fix and verify on the same branch, then push. For a confirmed transient failure, rerun the failed job.",
    };
  if (["CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(p.reviewDecision))
    return { outcome: "review", next: "Address review feedback or wait for the required approval." };
  if (p.state === "OPEN" && !p.autoMergeRequest)
    return {
      outcome: "auto_merge_off",
      next: "Check why auto-merge was disabled. To continue delivery, run pr submit --issue N on the original branch with the linked issue number.",
    };
  // Checks can be absent, green before merge, or attached to a new head.
  return { outcome: "waiting" };
}

export async function watchPr(
  read: () => Snapshot,
  report: (message: string) => void,
  wait = (ms: number) => delay(ms),
  now = Date.now,
) {
  let last = "",
    changedAt = now(),
    readErrors = 0;
  for (;;) {
    let pr: Snapshot;
    try {
      pr = read();
      readErrors = 0;
    } catch (err) {
      if (++readErrors >= 3) throw err;
      report(`Could not read the PR. Retrying in ${readErrors * 15} seconds.`);
      await wait(readErrors * 15_000);
      continue;
    }
    const { statusCheckRollup, ...receipt } = pr;
    const result = assess(pr);
    if (result.outcome !== "waiting") return { ...receipt, ...result };
    const checks = statusCheckRollup
      .map(
        (c) => `${c.name ?? c.context}: ${c.conclusion || c.state || c.status}`,
      )
      .join(", ");
    const line = `PR #${pr.number} ${pr.headRefOid.slice(0, 8)} · ${pr.mergeStateStatus} · ${checks || "waiting for checks to register"} · waiting for GitHub to confirm merge`;
    if (line !== last) {
      report(line);
      last = line;
      changedAt = now();
    } else if (now() - changedAt >= 30 * 60_000) {
      return {
        ...receipt,
        outcome: "stalled",
        next: "No progress for 30 minutes. Inspect missing checks, rules, or the merge queue and resume watching by PR number.",
      };
    }
    await wait(15_000);
  }
}

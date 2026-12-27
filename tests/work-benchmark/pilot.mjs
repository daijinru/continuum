import { compare, readRuns } from "./compare.mjs";
import { development } from "./development.mjs";
import { office } from "./office.mjs";
import { operations } from "./operations.mjs";

const tasks = [...operations, ...office, ...development].filter(({ id }) =>
  ["01", "05", "09", "12", "14", "20"].includes(id.slice(0, 2)),
);
const lanes = ["codex", "claude", "bot", "team", "auto"];
const trials = [1, 2, 3];
const assigned = (id) => (Number(id.slice(0, 2)) % 2 ? "codex" : "claude");

function inspect(row, check, models, blockers) {
  const { id, trial, lane, route, usage = [] } = row;
  const fail = (reason) => blockers.push({ id, trial, lane, reason });
  const direct = lane === "codex" || lane === "claude";
  const writer = direct ? lane : assigned(id);
  const planned = lane === "team" || lane === "auto";
  const team =
    lane === "team" || (lane === "auto" && (check || route === "team"));
  if (
    !/^[a-f0-9]{40}$/.test(row.revision ?? "") ||
    !/^[a-f0-9]{64}$/.test(row.fingerprint ?? "")
  )
    fail("unidentified-input-or-build");
  if (row.requiresCheck != null && row.requiresCheck !== check)
    fail("check-requirement");
  if (route !== (direct ? "direct" : team ? "team" : "single"))
    fail("unexpected-route");
  if (row.status !== "completed" || (!direct && row.receipt !== "result"))
    fail("incomplete-delivery");
  if (team && row.review !== "passed") fail("missing-approval");
  if (team && check && row.check !== "passed") fail("missing-check");
  if (row.pass && !row.artifactPass) fail("inconsistent-score");

  const roles = new Map([["writer", writer]]);
  if (planned) roles.set("planner", "codex");
  if (team) roles.set("reviewer", writer === "codex" ? "claude" : "codex");
  for (const role of roles.keys()) {
    if (
      !usage.some(
        (c) => c.role === role && (!c.status || c.status === "succeeded"),
      )
    )
      fail("missing-" + role);
  }
  if (row.calls != null && row.calls !== usage.length) fail("missing-call");
  for (const c of usage) {
    if (
      c.provider !== roles.get(c.role) ||
      (c.role === "writer" && (direct ? c.actor != null : c.actor !== "bot"))
    )
      fail("unexpected-" + c.role);
    if (
      !c.model?.trim() ||
      c.fallback !== false ||
      (c.provider === "codex" && !c.effort?.trim())
    )
      fail("unverified-" + c.role);
    // Check model choice between repeats too, including every retry.
    const key = c.provider + "/" + c.role;
    const signature = JSON.stringify([c.model, c.effort]);
    if (!models.has(key)) models.set(key, signature);
    if (models.get(key) !== signature) fail("changed-" + c.role);
  }
}

function counts(group) {
  return {
    observed: group.length,
    artifactPass: group.filter((r) => r.artifactPass).length,
    pass: group.filter((r) => r.pass).length,
  };
}

export function pilot(rows) {
  const blockers = [];
  const models = new Map();
  const report = rows.length ? compare(rows) : null;
  for (const { reason, id } of report?.conflicts ?? [])
    blockers.push({ reason, id });
  for (const pair of report?.pairs ?? []) {
    const { id, trial, left, right, reason } = pair;
    if (reason && !["mixed-scope", "missing-run"].includes(reason))
      blockers.push({ id, trial, left, right, reason });
  }
  const checks = new Map(tasks.map((t) => [t.id, !!t.check]));
  for (const row of rows) {
    const { id, trial, lane } = row;
    if (!checks.has(id) || !trials.includes(trial))
      blockers.push({ id, trial, lane, reason: "unexpected-slot" });
    else inspect(row, checks.get(id), models, blockers);
  }
  const outcomes = [];
  for (const { id } of tasks) {
    const group = rows.filter((row) => row.id === id);
    for (const lane of lanes)
      for (const trial of trials) {
        if (!group.some((r) => r.lane === lane && r.trial === trial))
          blockers.push({ id, lane, trial, reason: "missing-slot" });
      }
    const results = Object.fromEntries(
      lanes.map((l) => [l, counts(group.filter((r) => r.lane === l))]),
    );
    const writer = assigned(id);
    outcomes.push({ id, writer, results });
    if (lanes.some((l) => results[l].observed !== trials.length)) continue;
    for (const lane of ["team", "auto"]) {
      if (!results[lane].pass)
        blockers.push({ id, lane, reason: "no-success" });
    }
    for (const metric of ["artifactPass", "pass"]) {
      for (const lane of ["team", "auto"]) {
        const against =
          lane === "team" ? [writer, "bot"] : [writer, "bot", "team"];
        for (const baseline of against)
          if (results[lane][metric] < results[baseline][metric])
            blockers.push({
              id,
              lane,
              baseline,
              metric,
              reason: "quality-loss",
            });
      }
    }
  }
  const expected = tasks.length * lanes.length * trials.length;
  const matched = report?.matched?.all;
  const comparable =
    rows.length === expected &&
    matched?.pairs === tasks.length * trials.length &&
    !report.pairs.some((p) => p.reason) &&
    blockers.every((b) => ["quality-loss", "no-success"].includes(b.reason));
  const meanMs = comparable ? matched.auto.meanMs : null;
  const tokenReductionPct = comparable ? matched.tokenReductionPct : null;
  return {
    ready: comparable && !blockers.length,
    expected,
    observed: rows.length,
    blockers,
    outcomes,
    performance: {
      meanMs,
      tokenReductionPct,
      timeTargetMet: meanMs == null ? null : meanMs <= 45000,
      tokenTargetMet:
        tokenReductionPct == null ? null : tokenReductionPct >= 30,
    },
  };
}

if (import.meta.main) {
  const report = pilot(readRuns(process.argv.slice(2)));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ready) process.exitCode = 1;
}

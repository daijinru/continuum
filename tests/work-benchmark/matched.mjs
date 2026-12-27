// Keep elapsed time and token completeness independent. Never convert the
// runner's last partial observation into the total cost of an unfinished call.
function observation(row) {
  if (!row) return null;
  const roles = new Set(row.usage.map((call) => call.role));
  const expected =
    row.route === "team"
      ? ["planner", "writer", "reviewer"]
      : ["planner", "writer"];
  const accounted =
    row.usage.length > 0 &&
    row.usage.every((c) => c.total != null) &&
    row.usage.reduce((sum, c) => sum + c.total, 0) === row.tokens;
  return {
    route: row.route,
    status: row.status ?? null,
    artifactPass: row.artifactPass,
    pass: row.pass,
    ms: row.ms ?? null,
    tokens: accounted ? row.tokens : null,
    check: row.check ?? null,
    review: row.review ?? null,
    unobserved: expected.filter((role) => !roles.has(role)),
  };
}

function totals(rows) {
  const sum = (key) =>
    rows.length && rows.every((r) => r[key] != null)
      ? rows.reduce((n, r) => n + r[key], 0)
      : null;
  const ms = sum("ms");
  return {
    artifactPass: rows.filter((r) => r.artifactPass).length,
    pass: rows.filter((r) => r.pass).length,
    meanMs: ms == null ? null : ms / rows.length,
    tokens: sum("tokens"),
    missingTokens: rows.filter((r) => r.tokens == null).length,
    missingTimes: rows.filter((r) => r.ms == null).length,
  };
}

function reduction(a, b) {
  return a > 0 && b != null ? (100 * (a - b)) / a : null;
}
function summarize(pairs) {
  const team = totals(pairs.map((pair) => pair.team));
  const auto = totals(pairs.map((pair) => pair.auto));
  return {
    pairs: pairs.length,
    team,
    auto,
    timeReductionPct: reduction(team.meanMs, auto.meanMs),
    tokenReductionPct: reduction(team.tokens, auto.tokens),
  };
}

// Reuse the comparator's decision for each task and trial. A failed
// handoff may never reach its planned reviewer. Preserve the failure and
// report the unobserved role rather than discarding that pair.
export function matchedWork(groups, pairs) {
  const slots = pairs
    .filter((p) => p.left === "team" && p.right === "auto")
    .map((pair) => {
      const { id, trial, reason } = pair;
      const { team, auto } = groups.get(id + "/" + trial);
      return {
        id,
        trial,
        excluded: reason ?? null,
        requiresCheck:
          team?.requiresCheck ??
          auto?.requiresCheck ??
          (team?.check || auto?.check ? true : null),
        team: observation(team),
        auto: observation(auto),
      };
    });
  const included = slots.filter((s) => !s.excluded);
  return {
    all: summarize(included),
    single: summarize(included.filter((s) => s.auto.route === "single")),
    team: summarize(included.filter((s) => s.auto.route === "team")),
    slots,
  };
}

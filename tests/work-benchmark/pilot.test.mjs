import assert from "node:assert/strict";
import test from "node:test";
import { development } from "./development.mjs";
import { office } from "./office.mjs";
import { operations } from "./operations.mjs";
import { pilot } from "./pilot.mjs";

const tasks = [...operations, ...office, ...development].filter(({ id }) =>
  ["01", "05", "09", "12", "14", "20"].includes(id.slice(0, 2)),
);
const lanes = ["codex", "claude", "bot", "team", "auto"];

function call(provider, role, total) {
  return {
    provider,
    role,
    model: "fixture-" + provider,
    effort: provider === "codex" ? "medium" : null,
    purpose: { writer: "write", reviewer: "review", planner: "plan" }[role],
    attempt: 1,
    fallback: false,
    retry: false,
    input: total - 2,
    output: 2,
    cachedInput: 1,
    total,
    ms: 100,
  };
}

function row({ id, check, expected }, trial, lane) {
  const prefix = id.slice(0, 2);
  const direct = lane === "codex" || lane === "claude";
  const writer = direct ? lane : Number(prefix) % 2 ? "codex" : "claude";
  const reviewer = writer === "codex" ? "claude" : "codex";
  const team =
    lane === "team" || (lane === "auto" && (prefix === "14" || check));
  const usage = [call(writer, "writer", 15)];
  if (!direct) {
    usage[0].actor = "bot";
    if (lane !== "bot") usage.unshift(call("codex", "planner", 10));
    if (team) usage.push(call(reviewer, "reviewer", 75));
    for (const c of usage) c.status = "succeeded";
  }
  return {
    id,
    trial,
    lane,
    revision: "a".repeat(40),
    fingerprint: prefix.repeat(32),
    route: direct ? "direct" : team ? "team" : "single",
    requiresCheck: !!check,
    status: "completed",
    artifactPass: true,
    pass: true,
    issues: [],
    ...(!direct && {
      writer,
      configuredWriter: writer,
      writerActor: "bot",
      receipt: "result",
      members: team
        ? [
            [writer, "succeeded", "write"],
            [reviewer, "succeeded", "read"],
          ]
        : [],
      ...(team && { review: "passed" }),
      ...(check
        ? { check: team ? "passed" : "missing" }
        : { fileChecks: Object.keys(expected).map(() => "updated") }),
    }),
    ms: lane === "auto" ? 1000 : 2000,
    calls: usage.length,
    usage,
    models: [...new Set(usage.map((c) => c.model))],
    tokens: usage.reduce((sum, c) => sum + c.total, 0),
  };
}

function fixture() {
  return tasks.flatMap((task) =>
    [1, 2, 3].flatMap((trial) => lanes.map((lane) => row(task, trial, lane))),
  );
}

function slot(rows, prefix, lane = "auto") {
  return rows.find(
    (r) => r.id.startsWith(prefix) && r.lane === lane && r.trial === 3,
  );
}

function blocked(rows) {
  const report = pilot(rows);
  assert.equal(report.ready, false);
  assert.ok(report.blockers.length && report.blockers.every((b) => b.reason));
  return report;
}

test("pilot accepts the six assignments across all five lanes and three trials", () => {
  const report = pilot(fixture());
  assert.deepEqual(report.blockers, []);
  assert.equal(report.ready, true);
  assert.equal(report.expected, 90);
  assert.equal(report.observed, 90);
  assert.equal(report.performance.meanMs, 1000);
  assert.equal(report.performance.tokenReductionPct, 50);
  assert.equal(report.performance.timeTargetMet, true);
  assert.equal(report.performance.tokenTargetMet, true);
});

test("pilot detects an entirely absent assignment even when all observed rows pair", () => {
  const report = blocked(fixture().filter((r) => !r.id.startsWith("12")));
  assert.equal(report.expected, 90);
  assert.equal(report.observed, 75);
});

for (const [name, mutate] of Object.entries({
  "missing result receipt": (rows) => delete slot(rows, "01").receipt,
  "missing pinned test": (rows) => delete slot(rows, "20").check,
  "missing approval": (rows) => delete slot(rows, "14").review,
  "missing reviewer call despite a passing verdict": (rows) => {
    const r = slot(rows, "20", "team");
    r.tokens -= r.usage.pop().total;
    r.calls--;
  },
  "main Bot writing in place of the nominated writer": (rows) => {
    const r = slot(rows, "01");
    r.writerActor = r.usage.find((c) => c.role === "writer").actor = "main";
  },
  "changed writer model across trials despite consistent within-trial pairs": (
    rows,
  ) => {
    for (const lane of lanes) {
      const r = slot(rows, "01", lane);
      for (const c of r.usage)
        if (c.role === "writer" && c.provider === "codex")
          c.model = "other-model";
      r.models = [...new Set(r.usage.map((c) => c.model))];
    }
  },
})) {
  test("pilot blocks " + name, () => {
    const rows = fixture();
    mutate(rows);
    blocked(rows);
  });
}

test("an improvement on a different task cannot mask a drop in automatic delivery quality", () => {
  const rows = fixture();
  for (const lane of lanes) {
    const r = slot(rows, lane === "auto" ? "01" : "05", lane);
    r.pass = r.artifactPass = false;
    r.issues = ["wrong:result.json"];
  }
  blocked(rows);
});

test("incomplete measured usage suppresses only the token target", () => {
  const rows = fixture();
  const r = slot(rows, "01");
  r.tokens = r.usage[0].total = null;
  const report = pilot(rows);
  assert.equal(report.ready, true);
  assert.equal(report.performance.timeTargetMet, true);
  assert.equal(report.performance.tokenReductionPct, null);
  assert.equal(report.performance.tokenTargetMet, null);
});

test("missing elapsed time does not erase measured token savings", () => {
  const rows = fixture();
  slot(rows, "01").ms = null;
  const report = pilot(rows);
  assert.equal(report.ready, true);
  assert.equal(report.performance.meanMs, null);
  assert.equal(report.performance.timeTargetMet, null);
  assert.equal(report.performance.tokenTargetMet, true);
});

test("performance thresholds are inclusive and missing them does not block quality", () => {
  for (const extra of [0, 1]) {
    const rows = fixture();
    for (const r of rows.filter((r) => r.lane === "auto")) {
      r.ms = 45000 + extra;
      r.usage[0].input += 20 + extra;
      r.usage[0].total += 20 + extra;
      r.tokens += 20 + extra;
    }
    const report = pilot(rows);
    assert.equal(report.ready, true);
    assert.equal(report.performance.tokenReductionPct, 30 - extra);
    assert.equal(report.performance.timeTargetMet, !extra);
    assert.equal(report.performance.tokenTargetMet, !extra);
  }
});

test("the pilot retains failed direct observations and uses the nominated provider", () => {
  const rows = fixture();
  const direct = slot(rows, "01", "claude");
  direct.pass = direct.artifactPass = false;
  direct.issues = ["wrong:result.json"];
  assert.equal(pilot(rows).ready, true);
  const automatic = slot(rows, "01");
  automatic.pass = automatic.artifactPass = false;
  const report = blocked(rows);
  assert.ok(
    report.blockers.some(
      (b) =>
        b.lane === "auto" &&
        b.baseline === "codex" &&
        b.metric === "artifactPass",
    ),
  );
  assert.ok(!report.blockers.some((b) => b.baseline === "claude"));
});

test("an equally unsuccessful task across all routes cannot justify expansion", () => {
  const rows = fixture();
  for (const r of rows.filter((r) => r.id.startsWith("09")))
    r.pass = r.artifactPass = false;
  blocked(rows);
});

test("a substituted trial or a changed input cannot provide performance evidence", () => {
  const rows = fixture();
  const r = slot(rows, "12", "bot");
  r.trial = 4;
  assert.equal(blocked(rows).performance.timeTargetMet, null);
  r.trial = 3;
  r.fingerprint = "b".repeat(64);
  assert.equal(blocked(rows).performance.tokenTargetMet, null);
  assert.throws(() => pilot([...rows, r]), /Duplicate slot/);
});

test("a passing check from an older row still needs project review", () => {
  const rows = fixture();
  for (const row of rows) delete row.requiresCheck;
  assert.equal(pilot(rows).ready, true);
  const r = slot(rows, "20");
  r.route = "single";
  r.usage.pop();
  r.calls--;
  delete r.review;
  blocked(rows);
});

test("a timed-out writer with interim counters cannot pass the pilot or meet a token target", () => {
  const rows = fixture();
  const r = slot(rows,"01");
  r.status = "timeout";
  r.pass = r.artifactPass = false;
  r.usage.at(-1).status = "running";
  const report = pilot(rows);
  assert.equal(report.ready,false);
  assert.equal(report.performance.tokenTargetMet,null);
  assert.ok(report.blockers.some(b=>b.reason==="incomplete-delivery"));
});

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compare } from "./compare.mjs";

const writer = {
  role: "writer",
  provider: "codex",
  actor: "bot",
  model: "fixture-code",
  effort: "high",
  input: 9,
  cachedInput: 3,
  output: 1,
  total: 10,
  ms: 12,
  fallback: false,
  retry: false,
};
const reader = {
  ...writer,
  actor: undefined,
  role: "reviewer",
  provider: "claude",
  model: "fixture-review",
  effort: null,
};
const d = {
  id: "01-fixture",
  lane: "team",
  trial: 1,
  route: "team",
  revision: "rev",
  fingerprint: "inputs",
  artifactPass: true,
  pass: true,
  ms: 39,
  tokens: 20,
  usage: [writer, reader],
};
const e = { ...d, lane: "auto", route: "single", ms: 21, tokens: 10, usage: [writer] };

test("pair by task and trial and keep failures in the measured sample", () => {
  const retry = { ...writer, retry: true };
  const row = {
    ...e,
    trial: 2,
    usage: [writer, retry],
    pass: false,
    status: "error",
    reason: "Member failed",
    tokens: 20,
    ms: 48,
  };
  const report = compare([row, d, e, { ...d, trial: 2 }]);
  assert.deepEqual(report.teamVsAuto, {
    comparable: 2,
    unpaired: 0,
    passDelta: -1,
    artifactDelta: 0,
    msDelta: -9,
    tokenDelta: -10,
  });
  const auto = report.lanes.auto;
  assert.deepEqual([auto.runs, auto.artifactPass, auto.pass, auto.meanMs, auto.tokens], [2, 2, 1, 34.5, 30]);
  assert.deepEqual(auto.failures, [{ id: d.id, trial: 2, status: "error", reason: "Member failed" }]);
  assert.deepEqual(auto.routes, { single: 2 });
  assert.deepEqual(auto.byModel, [
    {
      provider: "codex",
      model: writer.model,
      effort: "high",
      role: "writer",
      input: 27,
      cachedInput: 9,
      output: 3,
      calls: 3,
      tokens: 30,
      ms: 36,
      retries: 1,
      fallbacks: 0,
    },
  ]);
  assert.equal(report.lanes.team.byModel.length, 2);
  assert.equal(report.lanes.bot.missing, 2);
  assert.equal(report.lanes.bot.tokens, null);
});

test("do not pool mismatched settings, missing models or changes of role", () => {
  for (const [changes, reason] of [
    [{ revision: "other" }, "revision"],
    [{ fingerprint: "new" }, "fingerprint"],
    [{ usage: [] }, "missing-writer"],
    [{ usage: [{ ...writer, actor: null }] }, "writer-unknown-actor"],
    [{ usage: [{ ...writer, model: null }] }, "writer-unknown-model"],
    [{ usage: [{ ...writer, effort: null }] }, "writer-unknown-effort"],
    [{ usage: [{ ...writer, provider: "claude" }] }, "writer-provider"],
    [{ usage: [{ ...writer, model: "new" }] }, "writer-model"],
    [{ usage: [{ ...writer, effort: "low" }] }, "writer-effort"],
    [{ usage: [{ ...writer, fallback: true }] }, "writer-fallback"],
    [{ usage: [{ ...writer, actor: "main" }] }, "writer-actor"],
    [{ usage: [writer, { ...writer, retry: true, model: "changed" }] }, "writer-model"],
    [{ usage: [writer, { ...reader, model: "new" }] }, "reviewer-model"],
  ]) {
    const report = compare([d, { ...e, ...changes }]);
    assert.equal(report.teamVsAuto.comparable, 0);
    assert.equal(report.teamVsAuto.passDelta, null);
    assert.equal(report.pairs.find((p) => p.left === "team" && p.right === "auto").reason, reason);
  }
  assert.equal(compare([d, { ...e, usage: [writer, reader] }]).teamVsAuto.comparable, 1);
  assert.equal(compare([d,e].map(r=>({...r,revision:"rev-dirty"}))).teamVsAuto.comparable,0);
  assert.equal(compare([d,e].map((r,i)=>({...r,usage:[...r.usage,{...writer,role:"planner",model:"planner"+i}]}))).teamVsAuto.comparable,0);
});

test("unknown usage stays unknown and missing slots remain visible", () => {
  const report = compare([
    d,
    { ...e, usage: [{ ...writer, cachedInput: null, total: null }], tokens: null },
    { ...d, trial: 2 },
  ]);
  assert.equal(report.lanes.auto.tokens, null);
  assert.equal(report.lanes.auto.byModel[0].cachedInput, null);
  assert.equal(report.lanes.auto.missingTokens, 1);
  assert.equal(report.lanes.auto.missing, 1);
  assert.equal(report.teamVsAuto.tokenDelta, null);
  assert.equal(report.teamVsAuto.unpaired, 1);
  assert.ok(
    report.pairs.some((p) => p.trial === 2 && p.left === "team" && p.right === "auto" && p.reason === "missing-run"),
  );
  assert.throws(() => compare([d, { ...d, revision: "later" }]), /Duplicate slot/);
  assert.throws(() => compare([]), /No benchmark rows/);
});

test("offline CLI merges JSONL files and pairs the matching direct baseline", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ct-comparison-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = join(dir, "a.jsonl"),
    b = join(dir, "b.jsonl");
  const direct = { ...e, lane: "codex", route: "direct", usage: [{ ...writer, actor: undefined }] };
  writeFileSync(a, JSON.stringify(direct) + "\r\n" + JSON.stringify(e) + "\n");
  writeFileSync(b, JSON.stringify(d) + "\n");
  const script = fileURLToPath(new URL("./compare.mjs", import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, [script, a, b], { encoding: "utf8" }));
  assert.equal(report.lanes.codex.pass, 1);
  assert.equal(report.pairs.find((p) => p.left === "codex" && p.right === "team").tokenDelta, 10);
  assert.equal(report.teamVsAuto.comparable, 1);
  writeFileSync(b, JSON.stringify({ ...d, revision: "another build" }) + "\n");
  const mixed = spawnSync(process.execPath, [script, a, b], { encoding: "utf8" });
  assert.equal(mixed.status, 1);
  assert.match(mixed.stderr, /Separate revisions/);
  assert.equal(JSON.parse(mixed.stdout).lanes, null);
});

test("legacy rows stay distinct from traced correction and retry counts", () => {
  const usage = [
    { ...writer, role: "planner", purpose: "plan", attempt: 1 },
    { ...writer, role: "planner", purpose: "plan", attempt: 2, retry: true },
    { ...writer, role: "planner", purpose: "team-correction", attempt: 1 },
    { ...writer, retry: null },
  ];
  const lane = compare([{ ...e, usage }]).lanes.auto;
  assert.deepEqual(lane.byPurpose.map(({purpose, calls, retries}) => [purpose,calls,retries]),
    [["plan",2,1],["team-correction",1,0],["unknown",1,null]]);
});

test("opposing changes on distinct builds or different inputs cannot cancel across trials", () => {
  for (const [key, replacement] of [
    ["revision", "next"],
    ["fingerprint", "changed"],
  ]) {
    const second = (row) => ({ ...row, trial: 2, [key]: replacement });
    const rows = [
      d,
      { ...e, pass: false },
      second({ ...d, pass: false }),
      second({ ...e, tokens: 30 }),
    ];
    const mixed = compare(rows);
    assert.equal(mixed.lanes, null);
    assert.ok(mixed.conflicts.some((c) => c.reason === key));
    assert.equal(mixed.teamVsAuto.comparable, 0);
    assert.equal(mixed.teamVsAuto.passDelta, null);
    assert.equal(mixed.teamVsAuto.tokenDelta, null);
    const pairs = mixed.pairs.filter(
      (p) => p.left === "team" && p.right === "auto",
    );
    assert.equal(pairs.length, 2);
    assert.deepEqual(
      pairs.map((p) => p[key]),
      [d[key], replacement],
    );
    assert.ok(pairs.every((p) => p.reason === "mixed-scope"));
    for (const [trial, delta] of [
      [1, -1],
      [2, 1],
    ]) {
      const separate = compare(rows.filter((r) => r.trial === trial));
      assert.equal(separate.teamVsAuto.passDelta, delta);
      assert.equal(separate.teamVsAuto.tokenDelta, 10 * delta);
    }
  }
});

test("each task has its own stable fingerprint and all lanes belong to the same scope", () => {
  const other = { ...e, id: "02-other", fingerprint: "other inputs" };
  const report = compare([d, e, other]);
  assert.deepEqual(report.conflicts, []);
  assert.equal(report.lanes.auto.runs, 2);
  const matched = report.pairs.find((p) => p.left === "team" && !p.reason);
  assert.equal(matched.revision, d.revision);
  assert.equal(matched.fingerprint, d.fingerprint);
  assert.ok(
    report.pairs.some((p) => p.id === other.id && p.reason === "missing-run"),
  );
  assert.equal(
    compare([d, e, { ...other, revision: "different" }]).lanes,
    null,
  );
  assert.equal(compare([d, e, { ...other, revision: null }]).lanes, null);
  assert.equal(
    compare([d, e, { ...d, trial: 2, fingerprint: null }]).lanes,
    null,
  );
});

test("matched cost denominators include failures and split solo dispatch from retained review", () => {
  const code = {
    ...d,
    trial: 2,
    ms: 61,
    requiresCheck: true,
    check: "passed",
    review: "passed",
  };
  const failed = {
    ...code,
    lane: "auto",
    ms: 79,
    pass: false,
    review: "missing",
    status: "error",
  };
  const unequal = { ...e, trial: 3, usage: [{ ...writer, actor: "main" }] };
  const { matched, teamVsAuto } = compare([
    d,
    e,
    code,
    failed,
    { ...d, trial: 3 },
    unequal,
  ]);
  assert.equal(matched.all.pairs, teamVsAuto.comparable);
  assert.equal(matched.all.pairs, 2);
  assert.equal(matched.single.pairs, 1);
  assert.equal(matched.team.pairs, 1);
  assert.equal(matched.team.auto.pass, 0);
  assert.equal(matched.all.team.pass, 2);
  assert.equal(matched.all.auto.artifactPass, 2);
  assert.equal(matched.all.auto.pass, 1);
  assert.equal(matched.all.team.meanMs, 50);
  assert.equal(matched.all.auto.meanMs, 50);
  assert.equal(matched.all.timeReductionPct, 0);
  assert.equal(matched.all.team.tokens, 40);
  assert.equal(matched.all.auto.tokens, 30);
  assert.equal(matched.all.tokenReductionPct, 25);
  assert.equal(matched.single.tokenReductionPct, 50);
  assert.equal(matched.team.timeReductionPct < 0, true);
  assert.equal(matched.slots[1].auto.check, "passed");
  assert.equal(matched.slots[1].auto.review, "missing");
  assert.equal(matched.slots[1].requiresCheck, true);
  assert.equal(matched.slots[2].excluded, "writer-actor");
  assert.equal(matched.slots[0].requiresCheck, null);
});

test("timeouts cannot contribute phantom savings from incomplete usage", () => {
  const timeout = {
    ...d,
    trial: 2,
    pass: false,
    ms: 240000,
    status: "timeout",
    tokens: null,
    usage: [{ ...writer, total: null }],
  };
  const { matched } = compare([d, e, timeout, { ...e, trial: 2 }]);
  assert.equal(matched.single.pairs, 2);
  assert.equal(matched.all.team.pass, 1);
  assert.equal(matched.all.team.meanMs, (240000 + 39) / 2);
  assert.equal(matched.all.team.missingTokens, 1);
  assert.equal(matched.all.team.tokens, null);
  assert.equal(matched.all.tokenReductionPct, null);
  assert.equal(matched.team.tokenReductionPct, null);
  assert.equal(matched.team.auto.meanMs, null);
  assert.ok(matched.slots[1].team.unobserved.includes("reviewer"));
  assert.equal(matched.slots[1].team.status, "timeout");
  const incomplete = compare([{ ...d, ms: null }, e]).matched;
  assert.equal(incomplete.all.timeReductionPct, null);
  assert.equal(incomplete.all.tokenReductionPct, 50);
  const zero = compare([
    { ...d, ms: 0, tokens: 0, usage: [{ ...writer, total: 0 }] },
    e,
  ]).matched;
  assert.equal(zero.all.tokenReductionPct, null);
  assert.equal(zero.all.timeReductionPct, null);
  assert.equal(compare([d, { ...e, revision: "other" }]).matched, null);
  assert.equal(compare([e]).matched.all.pairs, 0);
  assert.equal(
    compare([d, { ...e, tokens: 1 }]).matched.all.tokenReductionPct,
    null,
  );
});

test("invalid dispatch routes and inconsistent verification requirements remain inspectable", () => {
  for (const [a, b, reason] of [
    [{ ...d, route: "single" }, e, "invalid-route"],
    [d, { ...e, route: "none" }, "invalid-route"],
    [
      { ...d, requiresCheck: true },
      { ...e, requiresCheck: false },
      "check-requirement",
    ],
  ]) {
    const report = compare([a, b]);
    assert.equal(report.matched.all.pairs, 0);
    assert.equal(report.matched.slots[0].excluded, reason);
    assert.equal(report.teamVsAuto.comparable, 0);
    assert.equal(report.lanes.team.runs, 1);
    assert.equal(report.lanes.auto.runs, 1);
  }
});

test("a live counter at the deadline is never a saving in a historical comparison", () => {
  for (const status of ["running", "unknown",undefined]) {
    const partial = {...e,status:"timeout",pass:false,artifactPass:false,ms:240000,
      tokens:12,usage:[{...writer,role:"planner",status:"succeeded"}, {...writer,status,input:1,output:1,cachedInput:0,total:2}]};
    const report=compare([d,partial]);
    const {auto}=report.lanes;
    assert.equal(auto.pass,0);
    assert.equal(auto.meanMs,240000);
    assert.equal(auto.tokens,null);
    assert.equal(auto.missingTokens,1);
    assert.equal(auto.byModel.find(r=>r.role==="planner").tokens,10);
    const call=auto.byModel.find(r=>r.role==="writer");
    for (const key of ["input","output","cachedInput","tokens"])
      assert.equal(call[key],null);
    assert.equal(report.teamVsAuto.tokenDelta,null);
    assert.equal(report.matched.all.tokenReductionPct,null);
    assert.equal(report.teamVsAuto.msDelta,240000-d.ms);
    assert.equal(partial.usage[1].total,2);
  }
});

test("provider retry events remain distinct from new invocations and legacy unknowns", () => {
  const first = {
    ...d,
    usage: [
      writer,
      { ...reader, providerRetries: 2, longestRetryGapMs: 150321 },
    ],
  };
  const byReader = (rows) =>
    compare(rows).lanes.team.byModel.find((m) => m.role === "reviewer");
  const measured = byReader([first]);
  assert.equal(measured.retries, 0);
  assert.equal(measured.providerRetries, 2);
  assert.equal(measured.longestRetryGapMs, 150321);
  assert.equal(measured.calls, 1);
  const legacy = byReader([first, { ...d, trial: 2 }]);
  assert.equal(legacy.providerRetries, null);
  assert.equal(legacy.longestRetryGapMs, null);
});

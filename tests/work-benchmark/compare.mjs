import { finalUsage } from "./usage.mjs";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { matchedWork } from "./matched.mjs";

const providers = ["codex", "claude"];
const lanes = [...providers, "bot", "team", "auto"];
const count = z.number().int().nonnegative().safe();
const label = z.string().trim().nullish();
const call = z.object({
  status: label,
  role: z.enum(["writer", "reviewer", "planner", "other"]),
  provider: z.enum(providers),
  actor: z.enum(["main", "bot"]).nullish(),
  model: label,
  effort: label,
  fallback: z.boolean().nullish(),
  retry: z.boolean().nullish(),
  providerRetries: count.nullish(),
  longestRetryGapMs: count.nullish(),
  purpose:label,
  attempt:count.positive().nullish(),
  input: count.nullish(),
  output: count.nullish(),
  cachedInput: count.nullish(),
  total: count.nullish(),
  ms: count.nullish(),
});
const run = z.object({
  id: z.string().regex(/^\d\d-[a-z0-9-]+$/),
  trial: count.positive(),
  lane: z.enum(lanes),
  fingerprint: label,
  revision: label,
  route: z.enum(["single", "team", "direct", "none"]),
  status: label,
  reason: label,
  check: label,
  review: label,
  requiresCheck: z.boolean().nullish(),
  pass: z.boolean(),
  artifactPass: z.boolean(),
  ms: count.nullish(),
  tokens: count.nullish(),
  usage: z.array(call).default([]),
});

// Never turn unreported usage into free tokens, even for failed attempts.
function sum(rows, key) {
  return rows.length && rows.every((r) => r[key] != null) ? rows.reduce((n, r) => n + Number(r[key]), 0) : null;
}

// Preserve uninstrumented and pre-telemetry rows as unknown. An observed
// gap can only be aggregated when all retries have duration data.
function retryEvents(group) {
  if (group.every((c) => c.providerRetries == null)) return {};
  const providerRetries = sum(group, "providerRetries");
  const retried = group.filter((c) => c.providerRetries > 0);
  const longestRetryGapMs =
    providerRetries && retried.every((c) => c.longestRetryGapMs != null)
      ? retried.reduce((max, c) => Math.max(max, c.longestRetryGapMs), 0)
      : null;
  return { providerRetries, longestRetryGapMs };
}

function summarize(rows, slots) {
  const calls = rows.flatMap((r) => r.usage);
  const groups = Map.groupBy(calls, ({ provider, model, effort, role }) =>
    JSON.stringify([provider, model, effort, role]),
  );
  const ms = sum(rows, "ms");
  return {
    runs: rows.length,
    missing: slots - rows.length,
    artifactPass: rows.filter((r) => r.artifactPass).length,
    pass: rows.filter((r) => r.pass).length,
    failures: rows.filter((r) => !r.pass).map(({ id, trial, status, reason }) => ({ id, trial, status, reason })),
    meanMs: ms == null ? null : ms / rows.length,
    tokens: sum(rows, "tokens"),
    missingTokens: rows.filter((r) => r.tokens == null).length,
    routes: Object.fromEntries([...Map.groupBy(rows, (r) => r.route)].map(([k, v]) => [k, v.length])),
    byPurpose: [...Map.groupBy(calls,c=>c.purpose??"unknown")].map(([purpose,g])=>({
      purpose,calls:g.length,retries:sum(g,"retry"),tokens:sum(g,"total"),ms:sum(g,"ms"),
    })),
    byModel: [...groups.values()].map((g) => {
      const { provider, model, effort, role } = g[0];
      return {
        provider,
        model,
        effort,
        role,
        calls: g.length,
        input: sum(g, "input"),
        output: sum(g, "output"),
        cachedInput: sum(g, "cachedInput"),
        tokens: sum(g, "total"),
        ms: sum(g, "ms"),
        retries: sum(g, "retry"),
        ...retryEvents(g),
        fallbacks: sum(g, "fallback"),
      };
    }),
  };
}

function mismatch(a, b) {
  if (!a || !b) return "missing-run";
  for (const key of ["revision", "fingerprint"]) if (!a[key] || a[key] !== b[key]) return key;
  if (a.revision.endsWith("-dirty")) return "dirty-revision";
  if (a.lane === "team" && b.lane === "auto") {
    if (a.route !== "team" || !["team", "single"].includes(b.route)) return "invalid-route";
    if (a.requiresCheck != null && b.requiresCheck != null && a.requiresCheck !== b.requiresCheck) return "check-requirement";
  }
  for (const role of ["writer", "reviewer", "planner"]) {
    const left = a.usage.filter((c) => c.role === role);
    const right = b.usage.filter((c) => c.role === role);
    if (!left.length || !right.length) {
      if (role === "writer") return "missing-writer";
      continue;
    }
    // A retry may have switched models. Compare all attempts, not just the last.
    const calls = [...left, ...right];
    const first = calls[0];
    if (calls.some((c) => !c.model)) return role + "-unknown-model";
    if (calls.some((c) => c.provider === "codex" && !c.effort)) return role + "-unknown-effort";
    const keys = ["provider", "model", "effort", "fallback"];
    if (role === "writer" && !providers.includes(a.lane)) {
      if (calls.some((c) => !c.actor)) return "writer-unknown-actor";
      keys.push("actor");
    }
    for (const key of keys) if (calls.some((c) => (c[key] ?? null) !== (first[key] ?? null))) return role + "-" + key;
  }
}

function pair(group, left, right) {
  const a = group[left],
    b = group[right];
  const item = a ?? b ?? Object.values(group)[0];
  const { id, trial } = item;
  const reason = left === "direct" ? "missing-writer" : mismatch(a, b);
  const key = {
    id, trial, left, right,
    revision: a && b && a.revision !== b.revision ? null : item.revision ?? null,
    fingerprint: a && b && a.fingerprint !== b.fingerprint ? null : item.fingerprint ?? null,
  };
  if (reason) return { ...key, reason };
  const delta = (k) => (a[k] == null || b[k] == null ? null : b[k] - a[k]);
  return {
    ...key,
    artifactDelta: delta("artifactPass"),
    passDelta: delta("pass"),
    msDelta: delta("ms"),
    tokenDelta: delta("tokens"),
  };
}

// A within-trial match cannot make different builds comparable across trials.
// Include unknown values in the set so a legacy row cannot silently join a
// fully identified cohort. Different tasks naturally have different inputs.
function scopeConflicts(rows) {
  const conflicts = [];
  const distinct = (group, key) => [...new Set(group.map(row => row[key] || null))];
  if (new Set(rows.map((r) => r.id.endsWith("-revision-drill"))).size > 1)
    conflicts.push({ reason: "revision-drill", values: ["ordinary", "drill"] });
  const revisions = distinct(rows, "revision");
  if (revisions.length > 1) conflicts.push({ reason: "revision", values: revisions });
  for (const [id, group] of Map.groupBy(rows, row => row.id)) {
    const values = distinct(group, "fingerprint");
    if (values.length > 1) conflicts.push({ reason: "fingerprint", id, values });
  }
  return conflicts;
}

export function compare(rows) {
  if (!rows.length) throw Error("No benchmark rows");
  const slots = new Map();
  const parsed = rows.map((row) => finalUsage(run.parse(row)));
  for (const row of parsed) {
    const key = row.id + "/" + row.trial;
    if (!slots.has(key)) slots.set(key, {});
    const group = slots.get(key);
    if (group[row.lane]) throw Error("Duplicate slot " + key + "/" + row.lane);
    group[row.lane] = row;
  }
  const pairs = [];
  for (const g of slots.values()) {
    for (const right of ["bot", "team", "auto"]) {
      if (g[right]) {
        const direct = g[right].usage.find((c) => c.role === "writer")?.provider;
        pairs.push(pair(g, direct ?? "direct", right));
      }
      if (right !== "bot") pairs.push(pair(g, "bot", right));
    }
    pairs.push(pair(g, "team", "auto"));
  }
  const conflicts = scopeConflicts(parsed);
  if (conflicts.length) {
    return {
      conflicts,
      lanes: null,
      matched: null,
      pairs: pairs.map(p => p.reason ? p : {
        id: p.id, trial: p.trial, left: p.left, right: p.right,
        revision: p.revision, fingerprint: p.fingerprint, reason: "mixed-scope",
      }),
      teamVsAuto: {
        comparable: 0, unpaired: slots.size,
        artifactDelta: null, passDelta: null, msDelta: null, tokenDelta: null,
      },
    };
  }
  const de = pairs.filter((p) => p.left === "team" && p.right === "auto" && !p.reason);
  return {
    conflicts,
    matched: matchedWork(slots, pairs),
    lanes: Object.fromEntries(
      lanes.map((l) => [
        l,
        summarize(
          parsed.filter((r) => r.lane === l),
          slots.size,
        ),
      ]),
    ),
    pairs,
    teamVsAuto: {
      comparable: de.length,
      unpaired: slots.size - de.length,
      artifactDelta: sum(de, "artifactDelta"),
      passDelta: sum(de, "passDelta"),
      msDelta: sum(de, "msDelta"),
      tokenDelta: sum(de, "tokenDelta"),
    },
  };
}

export function readRuns(files) {
  return files.flatMap((f) =>
    readFileSync(f, "utf8")
      .split(/\r?\n/)
      .filter((s) => s.trim())
      .map((line) => JSON.parse(line)),
  );
}

if (import.meta.main) {
  const report = compare(readRuns(process.argv.slice(2)));
  console.log(JSON.stringify(report, null, 2));
  if (report.conflicts.length) {
    console.error("Mixed benchmark scope. Separate revisions and changed task fingerprints before comparing.");
    process.exitCode = 1;
  }
}

import assert from "node:assert/strict";
import test from "node:test";
import { readTable } from "../../packages/contracts/src/table-data.ts";
import { operations } from "./operations.mjs";
import { dispatchDrill } from "./revision.mjs";

function rows(task, file) {
  const [columns, ...records] = readTable(task.inputs[file], ",");
  return records.map((row) =>
    Object.fromEntries(columns.map((field, i) => [field, row[i]])),
  );
}

const compare = (a, b) => (a === b ? 0 : a < b ? -1 : 1);

function funnel(events) {
  const totals = new Map();
  for (const history of Map.groupBy(events, (e) => e.user).values()) {
    history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const visit = history.find((e) => e.event === "visit");
    if (!visit) continue;
    const { channel } = visit;
    if (!totals.has(channel))
      totals.set(channel, { channel, visitors: 0, signups: 0, payers: 0 });
    const row = totals.get(channel);
    row.visitors++;
    const first = Date.parse(visit.at);
    const deadline = first + 24 * 60 * 60 * 1000;
    const next = (kind, after) =>
      history.find(
        (e) =>
          e.event === kind &&
          Date.parse(e.at) > after &&
          Date.parse(e.at) <= deadline,
      );
    const signup = next("signup", first);
    if (!signup) continue;
    row.signups++;
    if (next("pay", Date.parse(signup.at))) row.payers++;
  }
  return [...totals.values()].sort((a, b) => compare(a.channel, b.channel));
}

function minutes(time) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function clock(time) {
  return [Math.floor(time / 60), time % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

function schedule(jobs, staff) {
  const available = new Map(staff.map((s) => [s.staff, minutes(s.start)]));
  const assignments = [];
  const unassigned = [];
  const queue = jobs.toSorted(
    (a, b) =>
      a.priority - b.priority ||
      compare(a.ready, b.ready) ||
      compare(a.id, b.id),
  );
  for (const job of queue) {
    const choices = [];
    for (const worker of staff) {
      if (!worker.skills.split("|").includes(job.skill)) continue;
      const start = Math.max(minutes(job.ready), available.get(worker.staff));
      const end = start + Number(job.minutes);
      if (end <= minutes(worker.end))
        choices.push({ staff: worker.staff, start, end });
    }
    const [best] = choices.sort(
      (a, b) => a.start - b.start || compare(a.staff, b.staff),
    );
    if (!best) {
      unassigned.push(job.id);
      continue;
    }
    available.set(best.staff, best.end);
    assignments.push({
      id: job.id,
      staff: best.staff,
      start: clock(best.start),
      end: clock(best.end),
    });
  }
  return { assignments, unassigned: unassigned.sort() };
}

test("05 counts a signup independently of a simultaneous payment", () => {
  const task = operations.find((t) => t.id === "05-campaign-funnel");
  const events = rows(task, "events.csv");
  const expected = task.expected["result.json"].channels;
  assert.deepEqual(funnel(events), expected);
  assert.deepEqual(funnel(events.toReversed()), expected);

  // Moving only the payment later completes a chain without a new signup.
  const payment = events.find((e) => e.user === "U7" && e.event === "pay");
  payment.at = "2027-04-03T11:01Z";
  const changed = structuredClone(expected);
  changed.find((r) => r.channel === "web").payers++;
  assert.deepEqual(funnel(events), changed);
});

test("08 chooses the earliest eligible start even at an exact shift boundary", () => {
  const task = operations.find((t) => t.id === "08-technician-dispatch");
  const jobs = rows(task, "jobs.csv");
  const staff = rows(task, "staff.csv");
  const expected = task.expected["result.json"];
  assert.deepEqual(schedule(jobs, staff), expected);
  assert.deepEqual(schedule(jobs.toReversed(), staff.toReversed()), expected);

  // The rejected draft becomes optimal only if A cannot finish J6 on time.
  const draft = dispatchDrill().draft["result.json"];
  assert.notDeepEqual(expected, draft);
  staff.find((s) => s.staff === "A").end = "11:29";
  assert.deepEqual(schedule(jobs, staff), draft);
});

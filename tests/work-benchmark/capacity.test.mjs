import assert from "node:assert/strict";
import test from "node:test";
import { readTable } from "../../packages/contracts/src/table-data.ts";
import { planning } from "./planning.mjs";
import { bookings } from "./bookings.mjs";

function verify(task, calculate) {
  test(task.id + " derives both outputs from source tables", () => {
    function read(name) {
      const [header, ...rows] = readTable(task.inputs[name], ",");
      const cell = (v) => (/^\d+$/.test(v) ? Number(v) : v);
      return rows.map((row) =>
        Object.fromEntries(row.map((v, i) => [header[i], cell(v)])),
      );
    }
    const actual = calculate(read);
    assert.deepEqual(actual, task.expected);
  });
}

function csv(header, rows) {
  const fields = header.split(",");
  const lines = rows.map((row) => fields.map((k) => row[k]).join(","));
  return [header, ...lines, ""].join("\n");
}

const by =
  (...keys) =>
  (a, b) => {
    for (const k of keys) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
    return 0;
  };
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

verify(planning[0], (read) => {
  const changes = read("holds.csv")
    .filter((h) => h.at <= "12:00")
    .sort((a, b) => b.seq - a.seq);
  const lots = read("lots.csv").sort(by("expiry", "lot"));
  for (const lot of lots) {
    lot.frozen = changes.find((h) => h.lot === lot.lot)?.action === "hold";
    lot.left = lot.qty;
  }
  const orders = [];
  const requests = read("orders.csv").sort(by("priority", "order"));
  for (const { order, sku, days, qty } of requests) {
    const minimum = Date.UTC(2028, 1, 28 + days);
    let short = qty;
    const picks = [];
    for (const item of lots) {
      if (item.sku !== sku || item.frozen || Date.parse(item.expiry) < minimum)
        continue;
      const take = Math.min(item.left, short);
      if (!take) continue;
      picks.push({ lot: item.lot, qty: take });
      short -= take;
      item.left -= take;
    }
    orders.push({ order, picks, short });
  }
  return {
    "picks.json": { orders },
    "stock.csv": csv("lot,left", lots.sort(by("lot"))),
  };
});

function minutes(time) {
  const [hour, minute] = time.split(":").map(Number);
  return 60 * hour + minute;
}
const clock = (t) =>
  [Math.floor(t / 60), t % 60].map((n) => String(n).padStart(2, "0")).join(":");
const interval = (row) => [minutes(row.start), minutes(row.end)];
const free = (busy, start, end) =>
  busy.every(([a, b]) => end <= a || b <= start);

verify(planning[1], (read) => {
  const rooms = read("rooms.csv").sort(by("capacity", "room"));
  const blocks = read("blocks.csv");
  for (const room of rooms)
    room.busy = blocks.filter((b) => b.room === room.room).map(interval);
  const classes = [],
    schedule = [];
  for (const lesson of read("classes.csv").sort(by("seq"))) {
    const { id, people, tool, start, end } = lesson;
    const [begin, finish] = interval(lesson);
    const chosen = rooms.find(
      (r) =>
        people <= r.capacity &&
        r.tools.split("|").includes(tool) &&
        begin >= minutes(r.open) &&
        finish + r.clean <= minutes(r.close) &&
        free(r.busy, begin, finish + r.clean),
    );
    const result = { id, room: null, free: null };
    if (chosen) {
      const until = finish + chosen.clean;
      chosen.busy.push([begin, until]);
      result.room = chosen.room;
      result.free = clock(until);
      schedule.push({ ...result, start, end });
    }
    classes.push(result);
  }
  schedule.sort(by("room", "start"));
  return {
    "classes.json": { classes },
    "schedule.csv": csv("room,start,end,free,id", schedule),
  };
});

verify(planning[2], (read) => {
  const busy = read("closures.csv").map(interval);
  const links = read("links.csv");
  const ends = new Map();
  const steps = [];
  for (const row of read("steps.csv").sort(by("seq"))) {
    const { id, ready, due } = row;
    const deps = links.filter((l) => l.after === id);
    if (deps.some((link) => !ends.has(link.before))) {
      steps.push({ id, status: "blocked", start: null, end: null });
      continue;
    }
    const earliest = Math.max(
      minutes("08:00"),
      minutes(ready),
      ...deps.map((l) => ends.get(l.before) + l.lag),
    );
    const latest = Math.min(minutes("12:00"), minutes(due)) - row.minutes;
    // Earlier steps keep their slots. Search from ready, including gaps.
    let start = earliest;
    while (start <= latest && !free(busy, start, start + row.minutes)) start++;
    if (start > latest) {
      steps.push({ id, status: "late", start: null, end: null });
      continue;
    }
    const end = start + row.minutes;
    busy.push([start, end]);
    ends.set(id, end);
    steps.push({ id, status: "ok", start: clock(start), end: clock(end) });
  }
  const timeline = steps.filter((s) => s.status === "ok").sort(by("start"));
  return {
    "plan.json": { steps },
    "timeline.csv": csv("start,end,id", timeline),
  };
});

verify(bookings[0], (read) => {
  const legs = read("legs.csv").sort(by("from"));
  const orders = read("orders.csv").sort(by("order"));
  const parcels = read("parcels.csv");
  for (const order of orders) {
    const items = parcels.filter((p) => p.order === order.order);
    order.kg = sum(items, "kg");
    order.volume = sum(items, "volume");
  }
  // Exhaust every subset of whole orders. A load occupies [pickup,drop).
  const feasible = [];
  for (let mask = 0; mask < 2 ** orders.length; mask++) {
    const selected = orders.filter((_, i) => mask & (1 << i));
    const loads = [];
    for (const { leg, from, maxKg, maxVolume } of legs) {
      const onboard = selected.filter((o) => o.pickup <= from && from < o.drop);
      const kg = sum(onboard, "kg"),
        volume = sum(onboard, "volume");
      if (kg > maxKg || volume > maxVolume) break;
      loads.push({ leg, orders: onboard.length, kg, volume });
    }
    if (loads.length === legs.length)
      feasible.push({
        accepted: selected.map((o) => o.order),
        revenue: sum(selected, "fee"),
        loads,
      });
  }
  feasible.sort(
    (a, b) =>
      b.revenue - a.revenue ||
      b.accepted.length - a.accepted.length ||
      a.accepted.join().localeCompare(b.accepted.join()),
  );
  const { accepted, revenue, loads } = feasible[0];
  const declined = orders
    .map((o) => o.order)
    .filter((id) => !accepted.includes(id));
  return {
    "plan.json": { accepted, declined, revenue },
    "loads.csv": csv("leg,orders,kg,volume", loads),
  };
});

verify(bookings[1], (read) => {
  const slots = read("sessions.csv").sort(by("slot"));
  const remaining = Object.fromEntries(slots.map((s) => [s.slot, s.capacity]));
  const events = [
    ...read("cancellations.csv").map((e) => ({ ...e, kind: "cancel" })),
    ...read("requests.csv").map((e) => ({ ...e, kind: "request" })),
  ]
    .filter((e) => e.at <= "10:00")
    .sort(by("at", "kind", "group"));
  const groups = [];
  function admit(group, at) {
    if (group.size > remaining[group.slot]) return;
    remaining[group.slot] -= group.size;
    group.state = "confirmed";
    group.at = at;
  }
  for (const event of events) {
    const { group, at } = event;
    if (event.kind === "request") {
      const row = { ...event, state: "waiting" };
      groups.push(row);
      admit(row, at);
      continue;
    }
    const row = groups.find((g) => g.group === group);
    const confirmed = row.state === "confirmed";
    row.state = "cancelled";
    row.at = at;
    if (!confirmed) continue;
    remaining[row.slot] += row.size;
    // The original request order is the waitlist order.
    for (const next of groups)
      if (next.slot === row.slot && next.state === "waiting") admit(next, at);
  }
  const sessions = slots.map(({ slot, capacity }) => {
    const free = remaining[slot];
    const waiting = groups.filter(
      (g) => g.slot === slot && g.state === "waiting",
    );
    return {
      slot,
      confirmed: capacity - free,
      waiting: sum(waiting, "size"),
      free,
    };
  });
  return {
    "occupancy.json": { sessions },
    "groups.csv": csv("group,slot,size,state,at", groups.sort(by("group"))),
  };
});

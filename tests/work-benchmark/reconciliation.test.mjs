import assert from "node:assert/strict";
import test from "node:test";
import { readTable } from "../../packages/contracts/src/table-data.ts";
import { allocations } from "./allocations.mjs";
import { settlements } from "./settlements.mjs";

function verify(task, calculate) {
  test(task.id + " reconciles both files from the source tables", () => {
    function read(name) {
      const [header, ...rows] = readTable(task.inputs[name], ",");
      const parse = (v) => (/^-?\d+$/.test(v) ? Number(v) : v);
      return rows.map((row) =>
        Object.fromEntries(row.map((value, i) => [header[i], parse(value)])),
      );
    }
    assert.deepEqual(calculate(read), task.expected);
  });
}

function csv(header, rows) {
  const fields = header.split(",");
  const lines = rows.map((row) => fields.map((key) => row[key]).join(","));
  return [header, ...lines, ""].join("\n");
}

const by = (key) => (a, b) => a[key].localeCompare(b[key]);
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);
function totals(rows, key, value) {
  return Object.entries(Object.groupBy(rows, (row) => row[key]))
    .map(([name, group]) => ({ [key]: name, [value]: sum(group, value) }))
    .sort(by(key));
}

// Round the magnitude first, including negative half cents.
function rounded(numerator, denominator) {
  return (
    Math.sign(numerator) *
    Math.floor((2 * Math.abs(numerator) + denominator) / (2 * denominator))
  );
}

verify(settlements[0], (read) => {
  const cutoff = "2027-05-31";
  const rates = read("sellers.csv");
  const refunds = read("refunds.csv").filter(
    (r) => r.state === "posted" && r.date <= cutoff,
  );
  const orders = read("payments.csv")
    .filter((p) => p.state === "paid" && p.date <= cutoff)
    .map(({ order, seller, amount }) => {
      const posted = refunds.filter((r) => r.order === order);
      const net = amount - sum(posted, "amount");
      const { bp } = rates.find((r) => r.seller === seller);
      const fee = rounded(Math.max(0, net) * bp, 10000);
      return { order, seller, net, fee, payable: net - fee };
    });
  const sellers = rates.sort(by("seller")).map(({ seller }) => {
    const rows = orders.filter((o) => o.seller === seller);
    return {
      seller,
      net: sum(rows, "net"),
      fee: sum(rows, "fee"),
      payable: sum(rows, "payable"),
    };
  });
  return {
    "settlement.json": { sellers, totalPayable: sum(orders, "payable") },
    "orders.csv": csv("order,net,fee,payable", orders.sort(by("order"))),
  };
});

verify(settlements[1], (read) => {
  const updates = read("updates.csv")
    .filter((u) => u.state === "approved" && u.posted <= "2027-07-02")
    .sort((a, b) => b.rev - a.rev);
  const applied = read("readings.csv").map((row) => {
    const edit = updates.find((u) => u.reading === row.reading);
    const usage = edit?.action === "void" ? 0 : (edit?.value ?? row.usage);
    return { ...row, rev: edit?.rev ?? 0, usage };
  });
  const accounts = read("plans.csv")
    .sort(by("account"))
    .map(({ account, limit, low, high }) => {
      const readings = applied.filter((r) => r.account === account);
      const usage = sum(readings, "usage");
      const charge =
        Math.min(usage, limit) * low + Math.max(0, usage - limit) * high;
      return { account, usage, charge };
    });
  return {
    "bills.json": { accounts },
    "applied.csv": csv("reading,rev,usage", applied.sort(by("reading"))),
  };
});

verify(settlements[2], (read) => {
  const rates = read("rates.csv").sort(by("effective")).reverse();
  const conversions = read("claims.csv")
    .filter((c) => c.state === "approved")
    .map(({ claim, staff, currency, spent, amount }) => {
      const { effective, num, den } = rates.find(
        (r) => r.currency === currency && r.effective <= spent,
      );
      return { claim, staff, effective, converted: rounded(amount * num, den) };
    });
  const employees = read("caps.csv")
    .sort(by("staff"))
    .map(({ staff, cap }) => {
      const claims = conversions.filter((c) => c.staff === staff);
      const converted = sum(claims, "converted");
      const payout = Math.max(0, Math.min(cap, converted));
      return { staff, converted, payout };
    });
  return {
    "payout.json": { employees },
    "conversions.csv": csv(
      "claim,effective,converted",
      conversions.sort(by("claim")),
    ),
  };
});

verify(allocations[0], (read) => {
  const bills = read("bills.csv")
    .filter((b) => b.state === "posted")
    .sort(by("bill"));
  const adjustments = read("adjustments.csv").filter(
    (a) => a.state === "approved",
  );
  const weights = read("weights.csv");
  const shares = [];
  let totalCents = 0;
  for (const { bill, pool, cents } of bills) {
    const approved = adjustments.filter((a) => a.bill === bill);
    const net = cents + sum(approved, "delta");
    totalCents += net;
    const members = weights.filter((w) => w.pool === pool);
    const parts = totals(members, "team", "weight");
    const denominator = sum(parts, "weight");
    for (const part of parts) {
      const numerator = net * part.weight;
      part.cents = Math.floor(numerator / denominator);
      part.remainder = numerator - part.cents * denominator;
    }
    const left = net - sum(parts, "cents");
    // Stable sorting preserves ascending team order for equal remainders.
    parts.sort((a, b) => b.remainder - a.remainder);
    for (const part of parts.slice(0, left)) part.cents++;
    assert.equal(sum(parts, "cents"), net, bill);
    for (const part of parts.sort(by("team"))) shares.push({ bill, ...part });
  }
  return {
    "summary.json": {
      billCount: bills.length,
      totalCents,
      teams: totals(shares, "team", "cents"),
    },
    "shares.csv": csv("bill,team,weight,cents", shares),
  };
});

verify(allocations[1], (read) => {
  const revisions = read("revisions.csv")
    .filter((r) => r.state === "approved")
    .sort((a, b) => b.rev - a.rev);
  const revised = (kind, id, original) =>
    revisions.find((r) => r.kind === kind && r.id === id)?.value ?? original;
  const moves = read("moves.csv").filter((m) => m.day <= "2028-03-10");
  const detail = [];
  for (const row of read("lots.csv").sort(by("lot"))) {
    const { lot, sku } = row;
    const made = revised("lot", lot, row.made);
    if (sku !== "Q5" || made < "2028-02-27" || made > "2028-02-29") continue;
    const entries = moves
      .filter((m) => m.lot === lot)
      .map((m) => ({
        depot: m.depot,
        units: (m.type === "in" ? 1 : -1) * revised("move", m.move, m.units),
      }));
    for (const { depot, units } of totals(entries, "depot", "units"))
      if (units > 0) detail.push({ lot, depot, made, units });
  }
  return {
    "recall.json": {
      lotCount: new Set(detail.map((d) => d.lot)).size,
      totalUnits: sum(detail, "units"),
      depots: totals(detail, "depot", "units"),
    },
    "detail.csv": csv("lot,depot,made,units", detail),
  };
});

import assert from "node:assert/strict";
import test from "node:test";
import { readTable } from "../../packages/contracts/src/table-data.ts";
import { decisions } from "./decisions.mjs";
import { publications } from "./publications.mjs";

const by = (key) => (a, b) => a[key].localeCompare(b[key]);
const ids = (rows, key = "id") => rows.map((row) => row[key]).sort();
const text = (lines) => lines.join("\n") + "\n";

function latest(rows, key) {
  const last = rows
    .map((row) => row[key])
    .sort()
    .at(-1);
  return rows.filter((row) => row[key] === last);
}

function verify(task, calculate) {
  test(
    task.id + " derives decisions, evidence and public text from inputs",
    () => {
      function read(name, columns) {
        const input = task.inputs[name];
        const [keys, ...rows] = columns
          ? [
              columns.split(" "),
              ...input
                .trim()
                .split("\n")
                .map((line) => line.split(/\s+/)),
            ]
          : readTable(input, ",");
        return rows.map((row) =>
          Object.fromEntries(keys.map((key, i) => [key, row[i]])),
        );
      }
      const day = task.request.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      assert.deepEqual(calculate(read, day), task.expected);
    },
  );
}

verify(decisions[0], (read, day) => {
  const withdrawn = read("notices.txt", "id day kind review")
    .filter((n) => n.kind === "正式撤销" && n.day <= day)
    .map((n) => n.review);
  const reviews = read("reviews.txt", "id store start end version result")
    .slice(1)
    .filter(
      (r) =>
        r.version === "正式" &&
        r.start <= day &&
        day <= r.end &&
        !withdrawn.includes(r.id),
    );
  const labels = ["可展示门店"];
  const stores = read("stores.csv")
    .sort(by("store"))
    .map(({ store, name }) => {
      const active = reviews.filter((r) => r.store === store);
      const chosen = latest(active, "start");
      const results = new Set(chosen.map((r) => r.result));
      const display = results.size === 1 ? results.has("允许") : null;
      if (display) labels.push(store + " | " + name);
      return { store, display, sources: ids(chosen) };
    });
  return { "findings.json": { stores }, "labels.txt": text(labels) };
});

verify(decisions[1], (read, day) => {
  const signs = read("signoff.csv")
    .filter((s) => s.state === "signed" && s.day <= day)
    .sort((a, b) => b.seq - a.seq);
  const freezes = read("freezes.txt", "id channel start to end").filter(
    (f) => f.start <= day && day <= f.end,
  );
  const release = ["待上线批次"];
  const batches = read("batches.csv")
    .sort(by("batch"))
    .map(({ batch, build, channel }) => {
      const matching = signs.filter(
        (s) => s.batch === batch && s.build === build,
      );
      const last = ["design", "qa"]
        .map((area) => matching.find((s) => s.area === area))
        .filter(Boolean);
      const active = freezes.filter((f) => f.channel === channel);
      let status = "WAIT";
      if (active.length || last.some((s) => s.decision === "reject"))
        status = "BLOCK";
      else if (last.length === 2 && last.every((s) => s.decision === "pass"))
        status = "READY";
      if (status === "READY") release.push(batch + " / " + build);
      return { batch, status, sources: ids([...last, ...active]) };
    });
  return { "gates.json": { batches }, "release.txt": text(release) };
});

verify(decisions[2], (read, day) => {
  const edits = read("changes.csv")
    .filter((c) => c.state === "approved" && c.day <= day)
    .sort((a, b) => b.rev - a.rev);
  const closed = read("closures.txt", "id action day status").filter(
    (c) => c.status === "已验收" && c.day <= day,
  );
  const pending = [];
  for (const row of read("minutes.csv")) {
    const updates = ["owner", "due"]
      .map((field) =>
        edits.find((e) => e.action === row.action && e.field === field),
      )
      .filter(Boolean);
    if (
      closed.some(
        (c) => c.action === row.action && updates.every((e) => e.day <= c.day),
      )
    )
      continue;
    const item = { ...row, sources: ids([row, ...updates]) };
    for (const edit of updates) item[edit.field] = edit.value;
    if (item.due <= day) pending.push(item);
  }
  pending.sort((a, b) => by("due")(a, b) || by("action")(a, b));
  const actions = [],
    digest = ["到期未结"];
  for (const { action, owner, due, sources, title } of pending) {
    actions.push({ action, owner, due, sources });
    digest.push([due, owner, title].join(" | "));
  }
  return { "follow.json": { actions }, "digest.txt": text(digest) };
});

verify(publications[0], (read) => {
  const cutoff = "06-12 18:00";
  const reviews = read("reviews.csv")
    .filter((r) => r.at <= cutoff)
    .sort(by("at"))
    .reverse();
  const drafts = read("drafts.csv").filter((d) => {
    const review = reviews.find((r) => r.draft === d.draft);
    return (
      d.issued <= cutoff &&
      d.expires >= cutoff.slice(0, 5) &&
      review?.state === "approved"
    );
  });
  const topics = [],
    bulletin = ["服务变更公告"];
  for (const { topic, title } of read("topics.csv").sort(
    (a, b) => a.rank - b.rank,
  )) {
    const candidates = drafts.filter((d) => d.topic === topic);
    const chosen = latest(candidates, "issued");
    const bodies = new Set(chosen.map((d) => d.body.split("｜")[0]));
    const message = bodies.size === 1 ? [...bodies][0] : null;
    topics.push({ topic, text: message, sources: ids(chosen, "draft") });
    bulletin.push(title + "｜" + (message ?? "待确认"));
  }
  return {
    "evidence.json": { topics: topics.sort(by("topic")) },
    "bulletin.txt": text(bulletin),
  };
});

verify(publications[1], (read) => {
  const replies = read("replies.csv").filter((r) => r.at <= "12:00");
  const seats = [],
    queue = [],
    invitations = ["体验日邀请名单"];
  for (const { seat, team, visibility } of read("seats.csv").sort(by("seat"))) {
    const last = latest(
      replies.filter((r) => r.seat === seat),
      "at",
    );
    const choices = new Set(
      last.map((r) => (r.action === "撤回" ? null : r.session)),
    );
    const session = choices.size === 1 ? [...choices][0] : null;
    const status = choices.size !== 1 ? "未知" : session ? "候补" : "撤回";
    const row = { seat, status, session, sources: ids(last, "reply") };
    seats.push(row);
    if (session)
      queue.push({ row, team, at: last[0].at, public: visibility === "公开" });
  }
  // Equal priority and time retain the original ascending seat order.
  queue.sort((a, b) => a.public - b.public || by("at")(a, b));
  for (const { session, start, title, capacity } of read("sessions.csv").sort(
    by("start"),
  )) {
    const line = queue.filter((entry) => entry.row.session === session);
    for (const entry of line.slice(0, Number(capacity))) {
      entry.row.status = "入选";
      if (entry.public) invitations.push([start, title, entry.team].join("｜"));
    }
  }
  return { "roster.json": { seats }, "invitations.txt": text(invitations) };
});

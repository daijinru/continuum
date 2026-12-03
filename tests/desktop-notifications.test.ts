import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { uid } from "../apps/api/src/db.ts";
import type { DesktopNotice } from "../apps/api/src/desktop-notifications.ts";
import { createServer } from "../apps/api/src/server.ts";

test("scheduled reminders notify once per due occurrence, including catch-up after restart", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-reminder-notices-"));
  const notices: DesktopNotice[] = [];
  const open = () => createServer({ home, seed: false, worker: false, desktopNotice: n => notices.push(n) });
  let server = await open();
  t.after(async () => {
    await server.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.conversation.route = async () => [{
    type: "reminder", text: "Review notes", at: "2099-03-20T09:00", cadence: "daily", notify: "always", target: "",
  }];
  await server.conversation.send({ key: uid(), text: "Remind me to review notes every day." });
  const reminder = server.db.must("SELECT goal_id,next_at FROM main_tasks WHERE mode='reminder'");
  const expected = { kind: "reminder", target: reminder.goal_id, assignment: "Review notes" };
  server.agenda.tick(new Date(Date.parse(reminder.next_at) - 1));
  await nextTurn();
  assert.deepEqual(notices, []);
  const due = new Date(reminder.next_at);
  server.agenda.tick(due);
  server.agenda.tick(due);
  await nextTurn();
  assert.deepEqual(notices.splice(0), [expected]);

  await server.app.close();
  server = await open();
  server.agenda.tick(due);
  await nextTurn();
  assert.deepEqual(notices, []);
  const next = server.db.must("SELECT next_at FROM main_tasks WHERE goal_id=?", reminder.goal_id);
  server.agenda.tick(new Date(Date.parse(next.next_at) + 120_000));
  await nextTurn();
  assert.deepEqual(notices, [expected]);
  assert.equal(server.db.all("SELECT id FROM main_messages WHERE kind='reminder'").length, 2);
});

test("only inbox cards that need a decision notify, once per request", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-inbox-notices-"));
  const notices: DesktopNotice[] = [];
  const { app, s, db } = await createServer({ home, seed: false, worker: false, desktopNotice: n => notices.push(n) });
  t.after(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const goal = s.createCommission("Check the draft", uid(), undefined, false);
  const run = s.reserve(goal, uid(), "Check the draft", null);
  const scope = db.allowed(goal.workspace_id);
  s.adapters.codex.respond = async () => {};
  s.event(run.id, { key: "start", type: "run.started", title: "Started" });
  function request(id: string, kind: "approval" | "input") {
    const event = {
      key: id, type: kind + ".requested", title: "Request details",
      approval: { id, kind, scope, reason: "Review", risk: "Local", action: "private contents", allowForRun: true },
    };
    s.event(run.id, event);
    s.event(run.id, { ...event, key: id + "-replay" });
    return db.must("SELECT * FROM inbox_items WHERE run_id=? AND request_id=?", run.id, id);
  }
  const approval = request("first", "approval");
  await nextTurn();
  assert.deepEqual(notices.splice(0), [{ kind: "approval", target: approval.id, assignment: goal.title }]);
  await s.decide(approval.id, { decision: "approve_run", key: uid(), version: approval.version });
  const authorized = request("authorized", "approval");
  const input = request("question", "input");
  request("withdrawn", "input");
  s.event(run.id, { key: "withdrawn-close", type: "provider.request_closed", title: "Closed", data: { request: "withdrawn" } });
  await s.applyApprovalGrants();
  await nextTurn();
  assert.equal(s.inbox(authorized.id).status, "approved");
  assert.deepEqual(notices.splice(0), [{ kind: "input", target: input.id, assignment: goal.title }]);
  s.event(run.id, { key: "lost", type: "system.disconnected", title: "Disconnected" });
  const verify = db.must("SELECT id FROM inbox_items WHERE kind='decision'");
  await nextTurn();
  assert.deepEqual(notices, [{ kind: "decision", target: verify.id, assignment: goal.title }]);
});

test("only newly committed terminal transitions notify the desktop", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "continuum-notices-"));
  const notices: DesktopNotice[] = [];
  const open = () => createServer({ home, seed: false, worker: false, desktopNotice: n => notices.push(n) });
  const { app, s, db } = await open();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  try {
    const goal = s.createCommission("Review drafts", uid(), undefined, false);
    for (const [kind, type] of [["succeeded", "run.completed"], ["failed", "run.failed"], ["interrupted", "run.interrupted"]] as const) {
      const run = s.reserve(goal, uid(), "Review drafts", null);
      s.event(run.id, { key: "start", type: "run.started", title: "Started" });
      assert.throws(() => db.tx(() => {
        s.move(s.run(run.id), "failed");
        throw Error("roll back");
      }), /roll back/);
      await nextTurn();
      assert.deepEqual(notices, []);
      const end = { key: "end", type, title: "Finished" };
      s.event(run.id, end);
      s.event(run.id, end);
      s.event(run.id, { ...end, key: "replay" });
      await nextTurn();
      assert.deepEqual(notices.splice(0), [{ kind, target: run.id, assignment: goal.title }]);
    }
  } finally {
    await app.close();
  }
  const restarted = await open();
  try {
    await nextTurn();
    assert.deepEqual(notices, []);
  } finally {
    await restarted.app.close();
  }
});

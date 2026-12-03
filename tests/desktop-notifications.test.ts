import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { uid } from "../apps/api/src/db.ts";
import type { DesktopNotice } from "../apps/api/src/desktop-notifications.ts";
import { createServer } from "../apps/api/src/server.ts";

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

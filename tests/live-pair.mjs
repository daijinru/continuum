import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Each caller owns a fresh, single-assignment database. Keep session
// identifiers and model replies out of the live-test log.
export async function livePair({
  db,
  worker,
  writer,
  start,
  receipt,
  timeout,
}) {
  const reviewer = writer === "claude" ? "codex" : "claude";
  const runs = () =>
    db.all(`SELECT r.id, r.provider, r.status, r.thread_id, w.workspace_id, c.model, c.total,
    t.task_key IN (SELECT task_key FROM bot_task_reads) reader
    FROM agent_runs r JOIN bot_tasks t ON t.goal_id=r.goal_id JOIN run_workspaces w ON w.run_id=r.id
    LEFT JOIN model_calls c ON c.source=r.id ORDER BY t.position`);

  let previous = "";
  let result;
  while (Date.now() - start < timeout) {
    await worker.tick();
    const active = runs();
    const status = active.map((r) => r.provider + " " + r.status).join(", ");
    if (status !== previous) console.log(writer, (previous = status));
    assert.ok(
      !active.some((r) =>
        ["failed", "interrupted", "unknown", "waiting_approval"].includes(
          r.status,
        ),
      ),
      "Provider unavailable or blocked: " + status,
    );
    result = await receipt();
    if (result) break;
    await wait(500);
  }
  assert.ok(result, "Timed out before team receipt");
  const pair = runs();
  assert.deepEqual(
    pair.map((r) => [r.provider, r.status, r.reader]),
    [
      [writer, "succeeded", 0],
      [reviewer, "succeeded", 1],
    ],
  );
  const [first, last] = pair;
  assert.ok(first.workspace_id && first.workspace_id === last.workspace_id);
  assert.ok(
    first.thread_id && last.thread_id && first.thread_id !== last.thread_id,
  );
  for (const r of pair) {
    const family =
      r.provider === "claude" ? /claude[-.\d]/i : /gpt-|codex[-.\d]/i;
    assert.ok(
      family.test(r.model) && r.total > 0,
      "Missing provider model or reported usage",
    );
  }

  return { pair, result };
}

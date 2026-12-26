import { z } from "zod";
import {
  redact,
  type LiveDelivery,
} from "../../../packages/agent-core/src/index.ts";
import { usableText } from "../../../packages/contracts/src/assignment-documents.ts";
import { runFolders } from "./bot-folders.ts";
import { Problem, type Store } from "./db.ts";
import { requestedOutputs } from "./delivery-checks.ts";
import { say } from "./language.ts";
import { executionBrief } from "./task-briefs.ts";
import type { Service } from "./service.ts";

// Only the first, writable step of a new two-person document task. Never
// target a subsequent dispatch, a retry, a private session or a project.
export function documentAuthor(db: Store, run: string) {
  return db.one(
    `SELECT r.id,r.thread_id,r.turn_id,r.provider,r.goal_id,r.status,t.root,t.task_key,
      d.workspace,coalesce(rb.version,0) version
    FROM agent_runs r JOIN bot_tasks t ON t.task_key=r.key AND t.goal_id=r.goal_id
    JOIN assignment_documents a ON a.goal_id=t.root AND a.initial=1
    JOIN document_workspaces d ON d.message=a.message_id
    JOIN bot_tasks last ON last.root=t.root AND last.goal_id=t.root AND last.stage>t.stage
    JOIN bot_task_reads ro ON ro.task_key=last.task_key
    JOIN bot_goals w ON w.goal_id=t.goal_id
    JOIN bot_goals v ON v.goal_id=t.root AND v.bot_id<>w.bot_id
    JOIN dispatchable_goals g ON g.id=t.goal_id
    JOIN public_goals p ON p.id=t.root
    JOIN main_run_scope s ON s.run_id=r.id
    LEFT JOIN run_briefs rb ON rb.run_id=r.id
    LEFT JOIN bot_capabilities c ON c.bot_id=w.bot_id
    LEFT JOIN run_capabilities rc ON rc.run_id=r.id
    WHERE r.id=? AND r.provider IN ('codex','claude') AND r.finished IS NULL
    AND r.status IN ('starting','running')
    AND EXISTS(SELECT 1 FROM goals WHERE id=t.goal_id AND constraints_json=s.constraints_json)
    AND coalesce(c.revision,0)=coalesce(rc.revision,0)
    AND (SELECT count(*) FROM bot_tasks x WHERE x.root=t.root)=2
    AND NOT EXISTS(SELECT 1 FROM bot_task_reads WHERE task_key=t.task_key)
    AND NOT EXISTS(SELECT 1 FROM bot_task_reports WHERE task_key=last.task_key)
    AND NOT EXISTS(SELECT 1 FROM team_verifications WHERE root=t.root)
    AND NOT EXISTS(SELECT 1 FROM team_receipts WHERE origin='plan:'||t.root)
    AND NOT EXISTS(SELECT 1 FROM run_withdrawals WHERE run_id=r.id)
    AND NOT EXISTS(SELECT 1 FROM raw_events WHERE run_id=r.id AND method='claude/input_closed')`,
    run,
  );
}

const pending = "('sending','queued','received')";
function active(db: Store, root: string, run: string) {
  const author = documentAuthor(db, run);
  if (
    !author ||
    author.root !== root ||
    author.status !== "running" ||
    !author.turn_id ||
    !author.thread_id ||
    executionBrief(db, author.goal_id).version !== author.version ||
    db.one(
      "SELECT 1 FROM document_supplements WHERE root=? AND state IN " + pending,
      root,
    )
  )
    return;
  try {
    if (
      db.runWorkspace(run) !== author.workspace ||
      !runFolders(db, author.goal_id, author.workspace)?.[0].writable
    )
      return;
  } catch {
    return;
  }
  return author;
}

export function supplementView(db: Store, root: string, run?: string) {
  const notes = db.all(
    "SELECT content,state FROM document_supplements WHERE root=? ORDER BY rowid",
    root,
  );
  const remaining = 4000 - notes.reduce((n, v) => n + v.content.length, 0);
  const open = run && remaining > 0 && active(db, root, run);
  if (!notes.length && !open) return;
  return { notes, ...(open && { run, remaining }) };
}

export function supplementDelivery(
  db: Store,
  run: string,
  key: string,
  state: LiveDelivery | "accepted" | "rejected",
) {
  db.run(
    `UPDATE document_supplements SET state=? WHERE run=? AND id=? AND state IN ${pending}
   AND NOT (state='received' AND ?='queued')`,
    state,
    run,
    key,
    state,
  );
}

const request = z
  .object({
    key: z.string().uuid(),
    run: z.string().uuid(),
    text: z.string().trim().min(1).max(4000),
  })
  .strict();
export async function supplementTeam(s: Service, root: string, body: unknown) {
  const { db } = s;
  const { key, run, text } = request.parse(body);
  const content = redact(text);
  if (!usableText(content) || requestedOutputs(content).length)
    throw new Problem(
      say("Describe the change without specifying a new file name."),
    );
  const target = db.tx(() => {
    const prior = db.one("SELECT * FROM document_supplements WHERE id=?", key);
    if (prior) {
      if (prior.root !== root || prior.run !== run || prior.content !== content)
        throw new Problem(say("Submission ID already used"), 409);
      return;
    }
    const current = active(db, root, run);
    const used = db
      .all("SELECT content FROM document_supplements WHERE root=?", root)
      .reduce((n, row) => n + row.content.length, 0);
    if (!current || !s.adapters[current.provider]?.steer || used + content.length > 4000)
      throw new Problem(
        say(
          "This turn cannot take more input. Check the conversation and send a new turn if needed.",
        ),
        409,
      );
    // Commit before transport. No queue consumes these rows, including after a crash.
    db.run(
      "INSERT INTO document_supplements(id,root,run,content,state) VALUES(?,?,?,?,'sending')",
      key,
      root,
      run,
      content,
    );
    return current;
  });
  if (!target) return true;
  let result: "accepted" | "rejected" | "unconfirmed" = "unconfirmed";
  try {
    const answer = await s.adapters[target.provider].steer!(
      run,
      target.thread_id,
      target.turn_id,
      key,
      "用户在本轮追加的要求，限原任务目录、交付路径和权限，完成后核对实际文件。\n" +
        content,
    );
    if (answer === "pending" && target.provider === "claude") return true;
    if (answer === "accepted" || answer === "rejected") result = answer;
  } catch {
    /* Transport loss cannot prove refusal. */
  }
  if (!s.closed) supplementDelivery(db, run, key, result);
  return true;
}

export function acceptedSupplements(db: Store, root: string): string[] {
  return db
    .all(
      "SELECT content FROM document_supplements WHERE root=? AND state IN ('accepted','included','continued') ORDER BY rowid",
      root,
    )
    .map((x) => x.content);
}
export function supplementInstruction(db: Store, key: string) {
  const reviewer = db.one(
    "SELECT root FROM bot_tasks WHERE task_key=? AND goal_id=root",
    key,
  );
  if (!reviewer) return "";
  const notes = acceptedSupplements(db, reviewer.root);
  return notes.length
    ? "\n\n用户在作者运行期间追加的要求（按时间顺序，限原任务、交付路径和权限）。复核实际文件是否满足这些更新，不能仅凭作者表述通过。请在回复的末行单独写「验收结论：通过」「验收结论：不通过」或「验收结论：待核实」。\n" +
        JSON.stringify(notes)
    : "";
}

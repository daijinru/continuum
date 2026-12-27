import { AsyncLocalStorage } from "node:async_hooks";
import type {
  Workload,
  ModelSelection,
} from "../../../packages/agent-core/src/index.ts";
import { mainBot } from "./main-bot.ts";
import { checkMainLimit } from "./bot-budget.ts";
import { type Store, now, uid } from "./db.ts";
import type { TokenCounts } from "../../../packages/agent-core/src/index.ts";

export function recordUsage(
  db: Store,
  source: string,
  goal: string | null,
  u: TokenCounts,
) {
  if (
    ![u.input, u.output, u.total].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return false;
  return !!db.run(
    `INSERT INTO token_usage(source,goal_id,input,output,total) VALUES(?,?,?,?,?)
    ON CONFLICT(source) DO UPDATE SET input=excluded.input,output=excluded.output,total=excluded.total
    WHERE token_usage.goal_id IS excluded.goal_id AND excluded.total >= token_usage.total`,
    source,
    goal,
    u.input,
    u.output,
    u.total,
  ).changes;
}

export type ExecDetails = {
  purpose: "plan" | "file-plan" | "team-correction" | "document-confirmation" | "reply-correction" | "batch-confirmation" | "status" | "interpret";
  attempt: number;
};

// An opt-in trace for a single measured assignment. No prompt, reply, task
// identifier or new persistent data is needed to distinguish a second call.
export const execTrace = new AsyncLocalStorage<Map<string, ExecDetails>>();

// Each real invocation (including retries after a failed interpretation) can incur usage.
export function execMeter(db: Store, goal: string | null) {
  let source = "exec:" + uid();
  return Object.assign(
    (u: TokenCounts) => {
      db.tx(() => {
        if (!recordUsage(db, source, goal, u)) return;
        const cached = u.cachedInput;
        db.run(
          "UPDATE model_calls SET total=?,input_tokens=?,output_tokens=?,cached_input=? WHERE source=?",
          u.total,
          u.input,
          u.output,
          cached != null &&
            Number.isSafeInteger(cached) &&
            cached >= 0 &&
            cached <= u.input
            ? cached
            : null,
          source,
        );
      });
    },
    {
      provider: mainBot(db).provider,
      check: () => checkMainLimit(db),
      begin(choice: ModelSelection, workload: Workload, details?: ExecDetails) {
        // Model lookup can yield. Recheck just before recording this call.
        checkMainLimit(db);
        source = "exec:" + uid();
        recordChoice(db, source, goal ? "筛选" : "理解消息", workload, choice);
        if(details)execTrace.getStore()?.set(source, details);
      },
      end(ok: boolean) {
        db.run(
          "UPDATE model_calls SET finished=?,outcome=? WHERE source=?",
          now(),
          ok ? "succeeded" : "failed",
          source,
        );
      },
    },
  );
}

const sums =
  "SELECT SUM(input) input, SUM(output) output, SUM(total) total FROM token_usage";
export function goalUsage(db: Store, id: string) {
  return db.must(
    sums +
      " WHERE goal_id=? OR goal_id IN (SELECT goal_id FROM bot_tasks WHERE root=?)",
    id,
    id,
  );
}
export function workspaceUsage(db: Store) {
  return {
    conversation: db.must(sums + " WHERE goal_id IS NULL"),
    goals: db.must(sums + " WHERE goal_id IS NOT NULL"),
    all: db.must(sums),
  };
}

export function recordChoice(
  db: Store,
  source: string,
  kind: string,
  workload: Workload,
  choice: ModelSelection,
) {
  db.run(
    `INSERT INTO model_calls(source,kind,workload,model,effort,fallback,started)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET
    model=excluded.model,effort=excluded.effort,fallback=excluded.fallback`,
    source,
    kind,
    workload,
    choice.model ?? null,
    choice.effort ?? null,
    Number(!!choice.fallback),
    now(),
  );
}

export function recentCalls(db: Store) {
  return db.all(`SELECT c.kind,c.workload,c.model,c.effort,c.fallback,c.started,c.total,
    coalesce(r.finished,c.finished) finished,coalesce(r.status,c.outcome) outcome
    FROM model_calls c LEFT JOIN agent_runs r ON r.id=c.source ORDER BY c.seq DESC LIMIT 20`);
}

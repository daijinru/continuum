import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";
import { uid } from "../apps/api/src/db.ts";
import { CodexAdapter } from "../packages/codex-adapter/src/index.ts";
import type { Context } from "../packages/agent-core/src/index.ts";

test("Withdrawal during startup waits for the original turn; pause leaves the active turn alone", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "ct-withdrawal-"));
  const api = await createServer({ home, seed: false, worker: false });
  t.after(async () => {
    await api.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const calls: string[] = [];
  api.s.adapters.codex.interrupt = async (id) => {
    calls.push(id);
  };
  for (const action of ["pause", "stop"] as const) {
    const goal = api.s.commission("Review a synthetic sample", uid());
    let ctx!: Context;
    api.s.adapters.codex.start = async (c) => {
      ctx = c;
      c.reference("thread-" + goal.id);
    };
    await api.worker.tick();
    assert.equal(api.s.run(ctx.id).status, "starting");
    api.conversation.route = async () => [
      {
        type: action,
        target: goal.id,
        text: "",
        at: "",
        cadence: "once",
        notify: "always",
      },
    ];
    const key = uid(),
      message = {
        key,
        focus: goal.id,
        text: action === "pause" ? "暂停后续任务" : "取消当前委托",
      };
    await api.conversation.send(message);
    await api.conversation.send(message);
    assert.equal(calls.length, 0);
    ctx.reference("thread-" + goal.id, "turn-1");
    ctx.emit({ key: "started", type: "run.started", title: "Running" });
    ctx.reference("thread-" + goal.id, "turn-1");
    await nextTick();
    assert.deepEqual(calls, action === "pause" ? [] : [ctx.id]);
    assert.equal(api.s.run(ctx.id).status, "running");
    if (action === "stop") {
      ctx.emit({
        key: "late",
        type: "approval.requested",
        title: "Late approval",
        approval: {
          id: "late",
          action: "Synthetic",
          reason: "Fixture",
          scope: "fixture",
          risk: "low",
        },
      });
      assert.equal(
        api.db.all(
          "SELECT id FROM inbox_items WHERE run_id=? AND status='pending'",
          ctx.id,
        ).length,
        0,
      );
      assert.equal(api.s.run(ctx.id).status, "running");
    }
    ctx.emit({
      key: "end",
      type: action === "pause" ? "run.completed" : "run.interrupted",
      title: "Ended",
    });
    assert.equal(api.db.all("SELECT run_id FROM run_withdrawals").length, 0);
  }
});

test("A withdrawn Codex run never sends a new turn; restart interrupts only its recorded active turn", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ct-withdraw-rpc-")),
    log = join(dir, "calls"),
    mode = join(dir, "mode"),
    originalPath = process.env.PATH;
  const adapter = new CodexAdapter();
  t.after(() => {
    adapter.close();
    process.env.PATH = originalPath;
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(mode, "inProgress");
  writeFileSync(
    join(dir, "codex"),
    `#!${process.execPath}
const fs=require('node:fs'),out=p=>console.log(JSON.stringify(p));
require('node:readline').createInterface({input:process.stdin}).on('line', line=>{
 const {method,id,params}=JSON.parse(line);if(id===undefined)return;
 fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({method,params})+'\\n');
 if(method==='thread/read'){const mode=fs.readFileSync(${JSON.stringify(mode)},'utf8');out({id,result:{thread:{id:'original-thread',turns:[{id:'original-turn',status:mode,items:[]},{id:'different-turn',status:'inProgress',items:[]}]}}});}
 else if(method==='turn/start'){
   out({method:'turn/started',params:{threadId:'original-thread',turn:{id:'different-turn',status:'inProgress'}}});
   out({method:'turn/completed',params:{threadId:'original-thread',turn:{id:'different-turn',status:'interrupted',items:[]}}});
   out({method:'turn/started',params:{threadId:'original-thread',turn:{id:'owned-turn',status:'inProgress'}}});
   out({id,result:{turn:{id:'owned-turn',status:'inProgress'}}});
 }
 else if(method==='model/list')out({id,result:{data:[],nextCursor:null}});
 else out({id,result:{account:{},thread:{id:'original-thread'},modelProvider:'openai'}});
});`,
    { mode: 0o700 },
  );
  process.env.PATH = dir + ":" + originalPath;
  const history: string[] = [];
  const ctx: Context = {
    id: uid(),
    workspace: dir,
    instruction: "Draft",
    reference: () => {},
    emit: (e) => history.push(e.type),
    withdrawalRequested: () => true,
  };
  await adapter.start(ctx);
  assert.deepEqual(history, ["run.interrupted"]);
  const interrupted = {
    ...ctx,
    thread: "original-thread",
    turn: "original-turn",
  };
  assert.equal(
    await adapter.reconcile({ ...interrupted, turn: undefined }),
    "unknown",
  );
  assert.equal(
    await adapter.reconcile({ ...interrupted, turn: "unrelated" }),
    "unknown",
  );
  assert.equal(
    await adapter.reconcile({
      ...interrupted,
      withdrawalRequested: () => false,
    }),
    "unknown",
  );
  assert.equal(await adapter.reconcile(interrupted), "unknown");
  writeFileSync(mode, "interrupted");
  assert.equal(await adapter.reconcile(interrupted), "interrupted");
  const calls = readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(calls.filter((c) => c.method === "turn/start").length, 0);
  assert.deepEqual(
    calls.filter((c) => c.method === "turn/interrupt").map((c) => c.params),
    [{ threadId: "original-thread", turnId: "original-turn" }],
  );

  const refs: string[] = [];
  const observed: string[] = [];
  await adapter.start({
    ...ctx,
    withdrawalRequested: () => false,
    reference: (_thread, turn) => {
      if (turn) refs.push(turn);
    },
    emit: (event) => observed.push(event.type),
  });
  assert.ok(refs.length > 0 && refs.every((turn) => turn === "owned-turn"));
  assert.ok(!observed.includes("run.interrupted"));
  await adapter.interrupt(ctx.id);
  const targeted = JSON.parse(
    readFileSync(log, "utf8").trimEnd().split("\n").at(-1)!,
  );
  assert.deepEqual(targeted.params, {
    threadId: "original-thread",
    turnId: "owned-turn",
  });
  adapter.close();
  const previousCalls = readFileSync(log, "utf8").trimEnd().split("\n").length;

  // Archive an active run whose live connection cannot deliver the interrupt.
  // Restart from the same database and reconcile against the provider transcript.
  writeFileSync(mode, "inProgress");
  const home = join(dir, "state");
  const first = await createServer({ home, seed: false, worker: false });
  const goal = first.s.commission("Pending cancellation", uid());
  first.s.adapters.codex.start = async (c) => {
    c.reference("original-thread", "original-turn");
    c.emit({ key: "start", type: "run.started", title: "Started" });
  };
  first.s.adapters.codex.interrupt = async () => {
    throw new Error("Lost connection");
  };
  await first.worker.tick();
  const run = first.db.must(
    "SELECT id FROM agent_runs WHERE goal_id=?",
    goal.id,
  );
  first.conversation.route = async () => [
    {
      type: "stop",
      target: goal.id,
      text: "",
      at: "",
      cadence: "once",
      notify: "always",
    },
  ];
  await first.conversation.send({
    key: uid(),
    text: "撤回这项工作",
    focus: goal.id,
  });
  await first.app.close();
  const reopened = await createServer({ home, seed: false, worker: false });
  try {
    assert.equal(reopened.s.run(run.id).status, "unknown");
    const replay = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s))
      .slice(previousCalls);
    assert.deepEqual(
      replay.filter((c) => c.method === "turn/interrupt").map((c) => c.params),
      [{ threadId: "original-thread", turnId: "original-turn" }],
    );
    writeFileSync(mode, "interrupted");
    assert.equal((await reopened.s.reconcile(run.id)).status, "interrupted");
    assert.equal(reopened.s.goal(goal.id).state, "archived");
    assert.equal(reopened.db.all("SELECT id FROM agent_runs").length, 1);
    assert.equal(
      reopened.db.all("SELECT run_id FROM run_withdrawals").length,
      0,
    );
  } finally {
    await reopened.app.close();
  }

  // Exercise restoring run reservations whose worker never saved a turn ID.
  // The provider mock contains both an old terminal and an unrelated live turn.
  for (const phase of ["reserved", "attempted", "legacy"] as const) {
    await t.test("restart without a turn ID: " + phase, async () => {
      const scope = join(dir, "restart-" + phase);
      const before = await createServer({
        home: scope,
        seed: false,
        worker: false,
      });
      const task = before.s.commission("Synthetic startup withdrawal", uid());
      let ctx!: Context;
      before.s.adapters.codex.start = async (c) => {
        ctx = c;
        c.reference("original-thread");
        if (phase === "attempted") assert.equal(c.beforeTurnStart?.(), true);
      };
      await before.worker.tick();
      if (phase === "legacy")
        before.db.run("DELETE FROM codex_turn_dispatch WHERE run_id=?", ctx.id);
      before.conversation.route = async () => [
        {
          type: "stop",
          target: task.id,
          text: "",
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
      await before.conversation.send({
        key: uid(),
        focus: task.id,
        text: "撤回本项",
      });
      assert.equal(ctx.beforeTurnStart?.(), false);
      await before.app.close();

      const prior = readFileSync(log, "utf8").trimEnd().split("\n").length;
      const restored = await createServer({
        home: scope,
        seed: false,
        worker: false,
      });
      try {
        await restored.worker.tick();
        const run = await restored.s.reconcile(ctx.id);
        assert.equal(
          run.status,
          phase === "reserved" ? "interrupted" : "unknown",
        );
        assert.equal(!!run.finished, phase === "reserved");
        assert.equal(restored.s.goal(task.id).state, "archived");
        assert.equal(
          !!restored.db.one(
            "SELECT 1 FROM run_withdrawals WHERE run_id=?",
            ctx.id,
          ),
          phase !== "reserved",
        );
        await restored.conversation.send({
          key: uid(),
          focus: task.id,
          text: "进度怎么样",
        });
        const status = restored.db.must(
          "SELECT body FROM main_messages WHERE kind='status' ORDER BY seq DESC LIMIT 1",
        ).body;
        assert.match(
          status,
          phase === "reserved" ? /中断|interrupted/i : /核对|verification/i,
        );
        const seen = readFileSync(log, "utf8")
          .trimEnd()
          .split("\n")
          .slice(prior)
          .map((line) => JSON.parse(line));
        assert.ok(
          seen.every(
            (c) => c.method !== "turn/start" && c.method !== "turn/interrupt",
          ),
        );
        const reads = seen.filter((c) => c.method === "thread/read");
        assert.equal(reads.length > 0, phase !== "reserved");
        assert.ok(reads.every((c) => c.params.threadId === "original-thread"));
      } finally {
        await restored.app.close();
      }
    });
  }
});

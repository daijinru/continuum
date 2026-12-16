import { progress } from "../apps/api/src/main-conversation.ts";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uid, now } from "../apps/api/src/db.ts";
import { createServer } from "../apps/api/src/server.ts";

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "continuum-goal-grant-"));
  const home = join(root, "store"),
    project = join(root, "project");
  mkdirSync(project);
  const replies: string[] = [];
  const open = async () => {
    const api = await createServer({ home, seed: false, worker: false });
    api.s.adapters.codex.start = async (c) => {
      c.emit({ type: "run.started", key: "start", title: "执行中" });
    };
    api.s.adapters.codex.respond = async (_run, id) => {
      replies.push(id);
    };
    return api;
  };
  let api = await open();
  const w = api.db.workspace(project);
  t.after(async () => {
    await api.app.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    get api() {
      return api;
    },
    w,
    replies,
    async restart() {
      await api.app.close();
      api = await open();
    },
    goal() {
      return api.s.createGoal({
        title: "整理资料",
        description: "按期整理",
        provider: "codex",
        priority: 3,
        workspaceId: w.id,
        criteria: ["保存结果"],
        constraints: [],
      });
    },
    request(run: string, label: string, regular = true) {
      api.s.event(run, {
        key: label,
        type: "approval.requested",
        title: label,
        approval: {
          id: label,
          action: label,
          scope: w.path,
          reason: "需要批准",
          risk: "需审查",
          allowForRun: regular,
        },
      });
      return api.db.must(
        "SELECT * FROM inbox_items WHERE run_id=? AND request_id=?",
        run,
        label,
      );
    },
    post(path: string, payload: object, method: "PATCH" | "POST" = "POST") {
      return api.app.inject({
        method,
        url: "/api/v1" + path,
        headers: { "x-continuum-token": api.token },
        payload,
      });
    },
  };
}

test("委托授权跨重启沿用于定时执行，区分同项目的其他委托、额外权限和撤销", async (t) => {
  const f = await fixture(t),
    goal = f.goal(),
    other = f.goal(),
    path = "/goals/" + goal.id;
  const first = await f.api.s.start(goal.id, uid());
  const source = f.request(first.id, "首次请求").id;
  const decision = { decision: "approve_goal", version: 1, key: uid() };
  const endpoint = "/inbox/" + source + "/decision";
  assert.equal((await f.post(endpoint, decision)).statusCode, 200);
  assert.equal((await f.post(endpoint, decision)).statusCode, 200);
  f.api.s.event(first.id, {
    key: "done",
    type: "run.completed",
    title: "第一轮完成",
  });
  await f.restart();
  assert.equal(
    (await f.api.app.inject("/api/v1" + path)).json().data.approvalGrant,
    source,
  );
  await f.post(path + "/limits", { cooldown: 0 }, "PATCH");
  assert.equal(
    (
      await f.post(path + "/schedules", {
        kind: "one_off",
        instruction: "执行第二轮",
        minutes: 1,
        nextAt: now(),
      })
    ).statusCode,
    200,
  );
  await f.api.worker.tick();
  const scheduled = f.api.db.must(
    "SELECT id FROM agent_runs WHERE goal_id=? AND key LIKE 'job:%'",
    goal.id,
  );
  const regular = f.request(scheduled.id, "下一轮常规操作");
  const extra = f.request(scheduled.id, "额外权限", false);
  const unrelated = f.request(
    (await f.api.s.start(other.id, uid())).id,
    "同目录的另一项委托",
  );
  await f.api.worker.tick();
  await f.api.worker.tick();
  assert.deepEqual(f.replies, ["首次请求", "下一轮常规操作"]);
  const audit = f.api.db.must(
    "SELECT actor,detail FROM audit_log WHERE target=?",
    regular.id,
  );
  assert.equal(audit.actor, "goal_grant");
  assert.equal(JSON.parse(audit.detail).grant, source);
  assert.ok(
    !f.api.db.one(
      "SELECT 1 FROM main_messages WHERE origin=?",
      "inbox:" + regular.id,
    ),
  );
  for (const i of [extra, unrelated])
    assert.equal(f.api.s.inbox(i.id).status, "pending");

  const pending = f.request(scheduled.id, "撤销前刚到达");
  const revoke = () => f.post(path + "/revoke-approval", { grant: source });
  assert.equal((await revoke()).statusCode, 200);
  assert.equal((await revoke()).statusCode, 200);
  assert.equal((await f.post(endpoint, decision)).statusCode, 200);
  await f.api.worker.tick();
  assert.equal(f.api.s.goalGrant(goal.id), null);
  assert.equal(f.api.s.inbox(pending.id).status, "pending");
  assert.ok(
    f.api.db.one(
      "SELECT 1 FROM main_messages WHERE origin=?",
      "inbox:" + pending.id,
    ),
  );
  assert.equal(
    (
      await f.post("/inbox/" + pending.id + "/decision", {
        ...decision,
        key: uid(),
      })
    ).statusCode,
    200,
  );
  assert.equal((await revoke()).statusCode, 409);
  assert.equal(f.api.s.goalGrant(goal.id), pending.id);
  await f.post("/workspaces/" + f.w.id, { enabled: false }, "PATCH");
  await f.post("/workspaces/" + f.w.id, { enabled: true }, "PATCH");
  assert.equal(f.api.s.goalGrant(goal.id), null);
});

test("执行器未确认或授权过程中项目被更换，不能为以后各轮留下授权", async (t) => {
  const f = await fixture(t),
    goal = f.goal();
  const lost = await f.api.s.start(goal.id, uid());
  const decide = (id: string) =>
    f.api.s.decide(id, { decision: "approve_goal", key: uid(), version: 1 });
  f.api.s.adapters.codex.respond = async () => {
    throw Error("连接失效");
  };
  await assert.rejects(decide(f.request(lost.id, "失败请求").id));
  assert.equal(f.api.db.one("SELECT 1 FROM goal_approval_grants"), undefined);
  f.api.s.adapters.codex.reconcile = async () => "interrupted";
  await f.api.s.reconcile(lost.id);
  const r = await f.api.s.start(goal.id, uid());
  const canceled = f.request(r.id, "发送期间撤销").id;
  f.api.s.adapters.codex.respond = async () => {
    f.api.s.revokeGoalGrant(goal.id, canceled);
  };
  await decide(canceled);
  assert.equal(f.api.s.goalGrant(goal.id), null);
  const moved = f.api.db.workspace(f.api.db.home);
  f.api.s.adapters.codex.respond = async () => {
    assert.equal(f.api.s.goalGrant(goal.id), null);
    f.api.db.run(
      "UPDATE goals SET workspace_id=? WHERE id=?",
      moved.id,
      goal.id,
    );
    f.api.db.run("UPDATE goals SET workspace_id=? WHERE id=?", f.w.id, goal.id);
  };
  await decide(f.request(r.id, "更换项目时的请求").id);
  assert.equal(f.api.s.goalGrant(goal.id), null);
  f.api.s.adapters.codex.respond = async () => {};
  await decide(f.request(r.id, "重新授予").id);
  await f.post("/goals/" + goal.id, { state: "archived" }, "PATCH");
  await f.post("/goals/" + goal.id, { state: "active" }, "PATCH");
  assert.equal(f.api.s.goalGrant(goal.id), null);
});

test("主对话折叠同委托审批后再分页，补充信息独立显示，可以打开历史请求", async (t) => {
  const f = await fixture(t);
  const first = f.goal(),
    second = f.goal();
  const run = await f.api.s.start(first.id, uid());
  const other = await f.api.s.start(second.id, uid());
  const requests = Array.from({ length: 105 }, (_, i) =>
    f.request(run.id, "要核对的操作 " + i),
  );
  f.request(other.id, "另一委托的操作");
  f.api.s.event(run.id, {
    key: "question",
    type: "input.requested",
    title: "需要补充信息",
    approval: {
      id: "input",
      kind: "input",
      action: "[]",
      reason: "选择格式",
      scope: f.w.path,
      risk: "需补充信息",
    },
  });
  const get = async (url: string) => {
    const res = await f.api.app.inject("/api/v1" + url);
    assert.equal(res.statusCode, 200);
    return res.json().data;
  };
  const snapshot = await f.api.app.inject("/api/v1/conversation");
  const version = Number(snapshot.headers["x-conversation-version"]);
  assert.ok(version > 0);
  const feed = snapshot.json().data;
  const changes = () => get("/conversation/changes?since=" + version);
  assert.deepEqual(await changes(), { rows: [], version, more: false });
  const group = feed.find((r: any) => r.approvalGoal === first.id);
  assert.equal(feed.filter((r: any) => r.approvalGoal).length, 2);
  assert.equal(group.approvalTotal, 105);
  assert.equal(group.approvalPending, 105);
  assert.equal(group.nextApproval, requests[0].id);
  assert.equal(feed.at(-1).body.includes("选择格式"), true);
  assert.ok(
    (await get("/conversation?before=" + group.seq)).every(
      (r: any) => !r.approvalGoal,
    ),
  );
  const path = "/conversation/approvals/" + first.id;
  const rows = await get(path);
  assert.equal(rows.length, 30);
  assert.equal(rows[0].id, requests.at(-1)!.id);
  const page2 = await get(path + "?before=" + rows.at(-1).seq);
  assert.equal(page2[0].id, requests[74].id);
  await f.api.s.decide(requests[0].id, {
    decision: "deny",
    key: uid(),
    version: 1,
  });
  const delta = await changes();
  assert.ok(delta.version > version);
  assert.ok(delta.rows.some((row: any) => row.id === group.id && row.approvalPending === 104));
  const updated = (await get("/conversation")).find(
    (r: any) => r.approvalGoal === first.id,
  );
  assert.equal(updated.approvalPending, 104);
  assert.equal(updated.nextApproval, requests[1].id);
  const detail = await get("/inbox/" + requests[0].id);
  assert.equal(detail.goal, first.title);
  assert.equal(detail.status, "denied");
});

test("处理一项审批后进度反映仍在等待的请求，全部答复后回到原运行", async t => {
  const f = await fixture(t), goal = f.goal();
  const run = await f.api.s.start(goal.id, uid());
  const first = f.request(run.id, "第一步");
  const second = f.request(run.id, "第二步");
  await f.api.s.decide(second.id, {decision: "deny", version: 1, key: uid()});
  assert.equal(f.api.s.run(run.id).status, "waiting_approval");
  assert.match(progress(f.api.db, goal), /第一步/);
  await f.api.s.decide(first.id, {decision: "approve", version: 1, key: uid()});
  assert.deepEqual(f.replies, ["第二步", "第一步"]);
  assert.equal(f.api.s.run(run.id).status, "running");
  assert.match(progress(f.api.db, goal), /已批准本次操作/);
});

test("允许或拒绝未能送达时进入核对，已失效的请求不会继续阻挡同一运行", async t => {
  const f = await fixture(t);
  for (const decision of ["approve", "deny"]) {
    const goal = f.goal(), run = await f.api.s.start(goal.id, uid());
    const item = f.request(run.id, "失联的请求");
    f.api.s.adapters.codex.respond = async () => { throw Error("连接失效"); };
    await assert.rejects(f.api.s.decide(item.id, {decision, version:1, key:uid()}));
    assert.equal(f.api.s.inbox(item.id).status, "expired");
    assert.equal(f.api.s.run(run.id).status, "unknown");
    f.api.s.adapters.codex.reconcile = async () => "interrupted";
    await f.api.s.reconcile(run.id);
    assert.equal(f.api.s.run(run.id).status, "interrupted");
  }
});

test("点击过期审批与定时检查会对原运行发出一次中断，并等待实际终态", async t => {
  const f = await fixture(t), goal = f.goal();
  const run = await f.api.s.start(goal.id, uid()), item = f.request(run.id, "过期的请求");
  const other = f.request(run.id, "同轮另一个过期请求");
  f.api.db.run("UPDATE inbox_items SET expires='2000-01-01' WHERE run_id=?", run.id);
  const interrupted: string[] = [];
  f.api.s.adapters.codex.interrupt = async id => { interrupted.push(id); };
  await Promise.all([
    assert.rejects(f.api.s.decide(item.id, {decision:"approve", version:1, key:uid()}), /过期/),
    assert.rejects(f.api.s.decide(other.id, {decision:"deny", version:1, key:uid()})),
    f.api.worker.tick(),
  ]);
  assert.deepEqual(interrupted, [run.id]);
  assert.equal(f.api.s.inbox(item.id).status, "expired");
  assert.notEqual(f.api.s.run(run.id).status, "waiting_approval");
  assert.deepEqual(f.replies, []);
});

test("permission center lists scopes without command previews and stale revocation cannot remove a new grant",async t=>{
  const f=await fixture(t),goal=f.goal();
  const run=await f.api.s.start(goal.id,uid());
  const center=async()=>{
    const reply=await f.api.app.inject("/api/v1/permissions");
    assert.equal(reply.statusCode,200,reply.body);
    return reply.json().data;
  };
  const first=f.request(run.id,"private-approval-argument");
  const pending=await center();
  assert.equal(pending.pending[0].id,first.id);
  assert.doesNotMatch(JSON.stringify(pending),/private-approval-argument/);
  const decide=async(id:string,decision:string)=>{
    const r=await f.post("/inbox/"+id+"/decision",{key:uid(),version:1,decision});
    assert.equal(r.statusCode,200,r.body);
  };
  await decide(first.id,"approve_run");
  assert.equal((await center()).grants[0].scope,"run");
  const revoke=(grant:string)=>f.post("/runs/"+run.id+"/revoke-approval",{grant});
  assert.equal((await revoke(uid())).statusCode,409);
  assert.equal((await center()).grants[0].source,first.id);
  assert.equal((await revoke(first.id)).statusCode,200);
  assert.equal((await center()).grants.length,0);
  const second=f.request(run.id,"after revoke");
  await f.api.worker.tick();
  assert.equal((await center()).pending[0].id,second.id);
  await decide(second.id,"approve_run");
  assert.equal((await revoke(first.id)).statusCode,409);
  assert.equal((await center()).grants[0].source,second.id);
  await f.post("/workspaces/"+f.w.id,{enabled:false},"PATCH");
  assert.equal((await center()).grants.length,0);
  await f.post("/workspaces/"+f.w.id,{enabled:true},"PATCH");
  const third=f.request(run.id,"fresh assignment grant");
  await decide(third.id,"approve_goal");
  const grant=(await center()).grants[0];
  assert.equal(grant.scope,"assignment");
  assert.equal(grant.target,goal.id);
  assert.equal((await f.post("/goals/"+goal.id+"/revoke-approval",{grant:grant.source})).statusCode,200);
  assert.equal((await center()).grants.length,0);
});

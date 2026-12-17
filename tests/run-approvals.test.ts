import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";
import { uid } from "../apps/api/src/db.ts";

async function until(ready: () => boolean) {
  const end = Date.now() + 5000;
  while (!ready() && Date.now() < end) await delay(10);
  assert.ok(ready());
}

function installCodex(root: string) {
  writeFileSync(
    join(root, "codex"),
    `#!${process.execPath}
const fs = require("node:fs");
const send = p => console.log(JSON.stringify(p));
const base = {threadId:"thread", turnId:"turn"};
const command = (id, extras = {}) => send({id,method:"item/commandExecution/requestApproval",params:{...base,itemId:"c"+id,command:"pwd",cwd:process.cwd(),...extras}});
const file = (id, path) => {
  const item = {type:"fileChange",id:"f"+id,changes:[{path,kind:{type:"add"},diff:"+hi"}]};
  send({method:"item/started",params:{...base,item}});
  send({id,method:"item/fileChange/requestApproval",params:{...base,itemId:item.id}});
};
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {method,id,result,params} = JSON.parse(line);
  if (["thread/start","thread/resume","turn/start"].includes(method)) fs.appendFileSync("policies", JSON.stringify({method,params})+"\\n");
  if (id === undefined) return;
  if(method==="command/exec" && fs.existsSync("extension-scenario")){
    const args=params.command;
    if(params.sandboxPolicy.networkAccess!==false || !(
      (args[0]===process.execPath && args[1]==="-e" && params.sandboxPolicy.type==="readOnly") ||
      (JSON.stringify(args)==='["node","--test","smoke.test.js"]' && params.sandboxPolicy.type==="workspaceWrite")
    ))throw Error("Unexpected command or policy");
    const result=require("node:child_process").spawnSync(process.execPath,args.slice(1),{encoding:"utf8"});
    fs.appendFileSync("executions",params.sandboxPolicy.type+" "+result.status+"\\n");
    send({id,result:{exitCode:result.status,stdout:result.stdout,stderr:result.stderr}});
    return;
  }
  if (!method) {
    if(fs.existsSync("extension-scenario")){
      fs.appendFileSync("results",JSON.stringify({id,result})+"\\n");
      return;
    }
    fs.appendFileSync("responses",id+" "+result.decision+"\\n");
    if (id === 101 && !fs.existsSync("review-scenario")) {
      command(103,{command:"ls"});
      file(104,"notes.txt");
      file(105,"sub/moved.txt");
      command(106,{additionalPermissions:{network:{enabled:true}}});
      command(107,{cwd:"/"});
      send({id:108,method:"item/tool/requestUserInput",params:{...base,questions:[{id:"q",header:"格式",question:"哪种格式？"}]}});
      command(109,{availableDecisions:["accept","decline"]});
      command(110,{environmentId:"remote"});
    }
  } else if (method === "turn/start") {
    const turn={id:"turn",status:"inProgress"};
    send({method:"turn/started",params:{threadId:"thread",turn}});
    send({id,result:{turn}});
    if(fs.existsSync("extension-scenario")){
      const invoke=(id,tool,args)=>send({id,method:"item/tool/call",params:{...base,tool,callId:"ext"+id,arguments:args}});
      invoke(701,"bot_guide",{query:"needle"});
      invoke(702,"bot_verify",{});
      invoke(703,"bot_guide",{path:"elsewhere"});
      invoke(704,"bot_verify",{argv:["other"]});
      invoke(705,"bot_unassigned",{});
      invoke(706,"bot_withdrawn",{});
      return;
    }
    if (fs.existsSync("budget-scenario")) {
      if (fs.readFileSync("budget-scenario","utf8")==="recovery") {
        send({method:"item/started",params:{...base,item:{id:"extra",type:"commandExecution",command:"ls"}}});
        return;
      }
      if (fs.readFileSync("budget-scenario","utf8")==="growing") {
        for (const totalTokens of [30000,30000,29000,60000])
          send({method:"thread/tokenUsage/updated",params:{...base,tokenUsage:{total:{inputTokens:totalTokens-1,outputTokens:1,totalTokens}}}});
        return;
      }
      if (fs.readFileSync("budget-scenario","utf8")==="reader") {
        send({method:"thread/tokenUsage/updated",params:{...base,tokenUsage:{total:{inputTokens:69999,outputTokens:1,totalTokens:70000}}}});
        return;
      }
      const totals=fs.readFileSync("budget-scenario","utf8")==="early" ? [59,60,64,101,110] : [74,75,90,101,110];
      for (const totalTokens of totals)
        send({method:"thread/tokenUsage/updated", params:{...base, tokenUsage:{total:{inputTokens:totalTokens-4,outputTokens:4,totalTokens}}}});
      return;
    }
    command(101);
    if (fs.existsSync("review-scenario")) {
      const masked = {command:"echo token=demo-review-fixture"};
      command(100,{command:"rg -q '^EXAMPLE_API_KEY=' .env.local && echo configured"});
      command(102,masked);
      command(103,{command:"re.sub(r'Bearer [^ ]+', 'hidden', line)"});
      command(104,masked);
      command(105,{...masked,additionalPermissions:{network:{enabled:true}}});
      command(106,{...masked,cwd:"/"}); command(107,{...masked,kind:"subcommand"});
      command(108,{...masked,availableDecisions:["decline"]});
      command(109,{...masked,cwd:process.cwd()+"/sub"});
    } else command(102);
  } else if (method === "turn/steer" || method === "turn/interrupt") {
    fs.appendFileSync("budget-events",method+" "+(params.expectedTurnId||params.turnId)+";");
    send({id,result:{}});
    if (method==="turn/steer" && ["reader","growing"].includes(fs.readFileSync("budget-scenario","utf8")))
      setTimeout(()=>send({method:"item/started",params:{...base,item:{id:"more",type:"commandExecution",command:"ls"}}}),50);
    if(method==="turn/interrupt") send({method:"turn/completed",params:{threadId:"thread",turn:{id:"turn",status:"interrupted"}}});
  } else send({id,result:{account:{},thread:{id:"thread"}}});
});
`,
    { mode: 0o700 },
  );
}

test("已有项目新建和恢复会话时默认自动审查，交给用户的请求仍支持会话授权", async (t) => {
  t.mock.property(process, "env", { ...process.env });
  delete process.env.CONTINUUM_MANUAL_APPROVALS;
  const root = mkdtempSync(join(tmpdir(), "continuum-on-request-"));
  const project = join(root, "project"), oldPath = process.env.PATH;
  mkdirSync(project);
  mkdirSync(join(project, "sub"));
  installCodex(root);
  process.env.PATH = root + ":" + oldPath;
  const { app, s, db, worker } = await createServer({ home: join(root, "db"), seed: false, worker: false });
  try {
    const goal = s.commission("检查项目", uid(), db.workspace(project).id);
    const first = await s.start(goal.id, uid());
    const item = (run: string, request: number) =>
      db.one("SELECT * FROM inbox_items WHERE run_id=? AND request_id=?", run, String(request));
    await until(() => !!item(first.id, 102));
    const request = item(first.id, 101)!;
    for (const decision of ["approve_run", "approve_goal"])
      await assert.rejects(s.decide(request.id, { decision, key: uid(), version: 1 }));
    const sessionDecision = { decision: "approve_session", key: uid(), version: 1 };
    const allowsSession = async (id: string) =>
      (await app.inject("/api/v1/inbox/" + id)).json().data.allow_for_session;
    assert.equal(await allowsSession(request.id), true);
    await s.decide(request.id, sessionDecision);
    await s.decide(request.id, sessionDecision);
    await until(() => !!item(first.id, 110));
    assert.equal(await allowsSession(request.id), false);
    await worker.tick();
    assert.equal(item(first.id, 103)!.status, "pending");
    const file = item(first.id, 104)!;
    assert.equal(await allowsSession(file.id), true);
    await s.decide(file.id, { ...sessionDecision, key: uid() });
    await until(() => readFileSync(join(project, "responses"), "utf8").includes("104 "));
    assert.deepEqual(readFileSync(join(project, "responses"), "utf8").trim().split("\n"),
      ["101 acceptForSession", "104 acceptForSession"]);
    assert.equal(s.goalGrant(goal.id), null);
    for (const excluded of [106, 107, 108, 109, 110]) {
      const pending = item(first.id, excluded)!;
      assert.equal(await allowsSession(pending.id), false);
      await assert.rejects(s.decide(pending.id, { ...sessionDecision, key: uid() }));
      assert.equal(s.inbox(pending.id).status, "pending");
    }
    s.event(first.id, {key: "done", type: "run.completed", title: "完成"});
    await s.start(goal.id, uid(), undefined, true);
    const policies = readFileSync(join(project, "policies"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(policies.map(p => p.method), ["thread/start", "turn/start", "thread/resume", "turn/start"]);
    for (const {method, params} of policies) {
      assert.equal(params.approvalPolicy, "on-request");
      if (method==="turn/start") assert.equal(params.config,undefined);
      else assert.deepEqual(params.config,{
        tool_output_token_limit:900,
        model_auto_compact_token_limit:14000,
        model_auto_compact_token_limit_scope:"body_after_prefix",
      });
      assert.equal(params.approvalsReviewer, "auto_review");
      if (method === "turn/start") {
        assert.equal(params.sandboxPolicy.type, "workspaceWrite");
        assert.deepEqual(params.sandboxPolicy.writableRoots, [db.allowed(goal.workspace_id)]);
        assert.equal(params.sandboxPolicy.networkAccess, false);
      } else assert.equal(params.sandbox, "workspace-write");
    }
  } finally {
    await app.close();
    process.env.PATH = oldPath;
    rmSync(root, { recursive: true, force: true });
  }
});

test("手动审批模式兼容历史脱敏授权，新的额外权限需要本机单次核对", async (t) => {
  t.mock.property(process, "env", { ...process.env, CONTINUUM_MANUAL_APPROVALS: "1" });
  const root = mkdtempSync(join(tmpdir(), "continuum-command-review-"));
  const project = join(root, "project"),
    oldPath = process.env.PATH;
  mkdirSync(project);
  mkdirSync(join(project, "sub"));
  installCodex(root);
  writeFileSync(join(project, "review-scenario"), "");
  process.env.PATH = root + ":" + oldPath;
  const options = { home: join(root, "db"), seed: false, worker: false };
  let api = await createServer(options);
  try {
    const workspace = api.db.workspace(project);
    const goal = () =>
      api.s.createGoal({
        title: "检查示例",
        description: "审批测试",
        workspaceId: workspace.id,
        provider: "codex",
        priority: 3,
        criteria: ["记录结果"],
        constraints: [],
      });
    const first = goal(),
      second = goal();
    const start = async (id: string, legacy = false) => {
      const run = await api.s.start(id, uid());
      const rows = () =>
        api.db.all(
          "SELECT * FROM inbox_items WHERE run_id=? ORDER BY request_id",
          run.id,
        );
      await until(() => rows().length === 10);
      // Reconstruct the flags stored by releases before on-request approval.
      if (legacy) api.db.run(
        "UPDATE inbox_items SET single_use=0,allow_for_run=request_id IN ('100','101') WHERE run_id=?", run.id,
      );
      return { run, rows: rows() };
    };
    const post = (url: string, payload: object, auth = true) =>
      api.app.inject({
        method: "POST",
        url: "/api/v1/inbox/" + url,
        headers: auth ? { "x-continuum-token": api.token } : {},
        payload,
      });
    const decide = (id: string, decision: string, reviewKey?: string) =>
      post(id + "/decision", { decision, reviewKey, key: uid(), version: 1 });
    const review = (id: string, auth = true) =>
      post(id + "/review", { version: 1 }, auth);
    const { run, rows } = await start(first.id, true);
    const policies = readFileSync(join(project, "policies"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(policies.map(p => [p.method, p.params.approvalsReviewer]), [
      ["thread/start", "user"], ["turn/start", "user"],
    ]);
    const [probe, plain, once, source, next, ...excluded] = rows;
    assert.equal(probe.masked_command, 0);
    assert.equal(probe.status, "pending");
    assert.equal((await decide(plain.id, "approve_goal")).statusCode, 200);
    await api.worker.tick();
    assert.equal(api.s.inbox(probe.id).status, "approved");
    assert.equal(api.s.inbox(once.id).status, "pending");
    assert.equal(once.masked_command, 1);
    assert.equal(once.allow_for_run, 0);
    assert.equal((await review(once.id, false)).statusCode, 403);
    assert.equal((await decide(once.id, "approve_goal")).statusCode, 409);
    const preview = await review(once.id);
    assert.equal(preview.headers["cache-control"], "no-store");
    const raw = preview.json().data;
    assert.equal(raw.command, "echo token=demo-review-fixture");
    assert.equal(raw.cwd, workspace.path);
    assert.equal(
      (await decide(source.id, "approve_goal", raw.reviewKey)).statusCode,
      409,
    );
    assert.equal(
      (await decide(once.id, "approve_run", raw.reviewKey)).statusCode,
      409,
    );
    assert.equal((await decide(once.id, "defer")).statusCode, 200);
    const oneTime = (reviewKey: string) =>
      post(once.id + "/decision", {
        decision: "approve",
        key: uid(),
        version: 2,
        reviewKey,
      });
    assert.equal((await oneTime(raw.reviewKey)).statusCode, 409);
    const refreshed = await post(once.id + "/review", { version: 2 });
    assert.equal(
      (await oneTime(refreshed.json().data.reviewKey)).statusCode,
      200,
    );
    assert.equal(api.s.maskedCommandGrant(first.id), null);
    assert.equal((await review(once.id)).statusCode, 409);
    const inspected = (await review(source.id)).json().data;
    assert.equal(
      (await decide(source.id, "approve_goal", inspected.reviewKey)).statusCode,
      200,
    );
    renameSync(join(project, "sub"), join(root, "moved"));
    symlinkSync(join(root, "moved"), join(project, "sub"));
    await api.worker.tick();
    assert.equal(api.s.inbox(next.id).status, "approved");
    for (const row of excluded) {
      assert.equal(api.s.inbox(row.id).status, "pending");
      assert.notEqual((await review(row.id)).statusCode, 200);
      assert.notEqual(
        (await decide(row.id, "approve_goal", inspected.reviewKey)).statusCode,
        200,
      );
    }
    const record = await api.app.inject("/api/v1/inbox/" + source.id);
    assert.ok(record.body.includes("已隐藏"));
    for (const path of [
      "/inbox",
      "/inbox/" + source.id,
      "/activity",
      "/conversation",
    ]) {
      const res = await api.app.inject("/api/v1" + path);
      assert.equal(res.statusCode, 200);
      assert.ok(
        !res.body.includes("demo-review-fixture") &&
          !res.body.includes(inspected.reviewKey),
      );
    }
    api.s.event(run.id, { key: "end", type: "run.completed", title: "完成" });
    await api.app.close();
    api = await createServer(options);
    const later = await start(first.id),
      other = await start(second.id);
    await api.worker.tick();
    assert.equal(api.s.inbox(later.rows[2].id).status, "pending");
    assert.equal(api.s.inbox(later.rows[1].id).status, "pending");
    assert.equal(api.s.inbox(other.rows[2].id).status, "pending");
    const fresh = later.rows[2].id;
    assert.equal((await decide(fresh, "approve_session")).statusCode, 409);
    const reviewed = (await review(fresh)).json().data;
    assert.equal((await decide(fresh, "approve_goal", reviewed.reviewKey)).statusCode, 409);
    assert.equal((await decide(fresh, "approve", reviewed.reviewKey)).statusCode, 200);
    api.s.revokeGoalGrant(first.id, plain.id);
    assert.equal(api.s.maskedCommandGrant(first.id), null);
    api.s.event(later.run.id, {
      key: "end",
      type: "run.completed",
      title: "完成",
    });
    const after = await start(first.id, true);
    await api.worker.tick();
    assert.equal(api.s.inbox(after.rows[2].id).status, "pending");
    // A newly created grant can include masked commands from its first approval.
    const request = after.rows[2].id;
    assert.equal(
      (
        await decide(
          request,
          "approve_goal",
          (await review(request)).json().data.reviewKey,
        )
      ).statusCode,
      200,
    );
    assert.equal(api.s.goalGrant(first.id), request);
    assert.equal(api.s.maskedCommandGrant(first.id), request);
  } finally {
    await api.app.close();
    process.env.PATH = oldPath;
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex bounds retained output for teams and solo runs without changing the sandbox", async t => {
  t.mock.property(process, "env", { ...process.env });
  const root = mkdtempSync(join(tmpdir(), "continuum-team-output-"));
  installCodex(root);
  process.env.PATH = root + ":" + process.env.PATH;
  const { CodexAdapter } = await import("../packages/codex-adapter/src/index.ts");
  const codex = new CodexAdapter();
  try {
    await codex.start({ id: uid(), workspace: root, teamStep: "work",
      folders: [{path:root,writable:false}], instruction: "review", reference() {}, emit() {} });
    const [thread, turn] = readFileSync(join(root, "policies"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(thread.params.config, { tool_output_token_limit: 1800 });
    await codex.start({ id: uid(), workspace: root, teamStep: "work",
      folders: [{path:root,writable:true}], instruction: "implement", reference() {}, emit() {} });
    const [, , writer, writeTurn] = readFileSync(join(root, "policies"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(writer.params.config, {
      tool_output_token_limit: 1100,
      model_auto_compact_token_limit: 14000,
      model_auto_compact_token_limit_scope: "body_after_prefix",
    });
    await codex.start({ id: uid(), workspace: root, teamStep:"work",teamBudget:520000,
      folders:[{path:root,writable:true}],instruction:"scoped",reference(){},emit(){} });
    const focused=JSON.parse(readFileSync(join(root,"policies"),"utf8").trim().split("\n")[4]);
    assert.deepEqual(focused.params.config,{...writer.params.config,tool_output_token_limit:900});
    assert.equal(writer.params.approvalPolicy, "never");
    assert.deepEqual(thread.params.dynamicTools.map((tool:any)=>tool.name),["continuum_read"]);
    assert.equal(writer.params.dynamicTools[0].name, "continuum_check");
    assert.match(writeTurn.params.input[0].text, /continuum_check/);
    assert.match(writeTurn.params.input[0].text, /also/);
    assert.equal(writer.params.dynamicTools[1].name,"continuum_read");
    assert.match(writeTurn.params.input[0].text, /continuum_read/);
    assert.ok(writer.params.dynamicTools[0].inputSchema.properties.also);
    assert.equal(writeTurn.params.sandboxPolicy.type, "workspaceWrite");
    assert.equal(writeTurn.params.sandboxPolicy.networkAccess, false);
    assert.equal(thread.params.sandbox, "read-only");
    assert.equal(turn.params.sandboxPolicy.type, "readOnly");
    const solo = {workspace:root,runBudget:520000,instruction:"solo",reference(){},emit(){}};
    await codex.start({...solo,id:uid()});
    await codex.start({...solo,id:uid(),thread:"thread"});
    await codex.start({...solo,id:uid(),folders:[{path:root,writable:true}]});
    const [ordinary,ordinaryTurn,resume,,bot]=readFileSync(join(root,"policies"),"utf8").trim().split("\n").slice(6).map(line=>JSON.parse(line));
    assert.deepEqual(ordinary.params.config,focused.params.config);
    assert.equal(ordinary.params.approvalPolicy,"on-request");
    assert.deepEqual(ordinary.params.dynamicTools.map((tool:any)=>tool.name),["continuum_read"]);
    assert.match(ordinaryTurn.params.input[0].text,/压缩后.*原进程/s);
    assert.doesNotMatch(ordinaryTurn.params.input[0].text,/continuum_check/);
    assert.equal(resume.method,"thread/resume");
    assert.deepEqual(resume.params.config,ordinary.params.config);
    assert.equal(resume.params.dynamicTools,undefined);
    assert.equal(bot.params.approvalPolicy,"never");
    assert.deepEqual(bot.params.dynamicTools.map((tool:any)=>tool.name),["continuum_check","continuum_read"]);
    for(const [batchRead,checks] of [[false,true],[true,false],[false,false]]){
      await codex.start({...solo,id:uid(),folders:[{path:root,writable:true}],
        tools:{batchRead,checks,claudeFiles:false,claudeSearch:false}});
      const [start,request]=readFileSync(join(root,"policies"),"utf8").trim().split("\n").slice(-2).map(line=>JSON.parse(line));
      const tools=(start.params.dynamicTools??[]).map((t:{name:string})=>t.name);
      assert.equal(tools.includes("continuum_read"),batchRead);
      assert.equal(tools.includes("continuum_check"),checks);
      assert.equal(request.params.input[0].text.includes("continuum_check"),checks);
      assert.equal(request.params.input[0].text.includes("continuum_read"),batchRead);
      assert.equal(request.params.approvalPolicy,"never");
    }
  } finally {
    codex.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex steers the active team turn once and interrupts once at the reported threshold", async t => {
  t.mock.property(process, "env", { ...process.env });
  const root = mkdtempSync(join(tmpdir(), "continuum-team-budget-"));
  installCodex(root);
  writeFileSync(join(root,"budget-scenario"),"");
  process.env.PATH = root + ":" + process.env.PATH;
  const { CodexAdapter } = await import("../packages/codex-adapter/src/index.ts");
  const codex = new CodexAdapter();
  const events:string[] = [];
  try {
    await codex.start({ id: uid(), workspace: root, teamStep: "work", teamBudget:100,
      folders: [{path:root,writable:true}], instruction: "implement", reference() {},
      emit(e) { events.push(e.type+":"+e.title); } });
    await until(()=>events.some(e=>e.startsWith("run.interrupted")));
    assert.match(events.join(" "),/75%.*已预留交卷用量.*已达到本步协作预算/);
    assert.equal(readFileSync(join(root,"budget-events"),"utf8"),"turn/steer turn;turn/steer turn;turn/interrupt turn;");
  } finally {
    codex.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("a repair receives the verification steer before the normal threshold without increasing its hard limit",async t=>{
  t.mock.property(process, "env", { ...process.env });
  const root=mkdtempSync(join(tmpdir(),"continuum-reserved-"));
  installCodex(root);
  writeFileSync(join(root,"budget-scenario"),"early");
  process.env.PATH=root+":"+process.env.PATH;
  const { CodexAdapter }=await import("../packages/codex-adapter/src/index.ts");
  const codex=new CodexAdapter();
  const events:string[]=[];
  try{
    await codex.start({id:uid(),workspace:root,teamStep:"work",teamBudget:100,validationBudget:40,
      folders:[{path:root,writable:true}],instruction:"repair",reference(){},
      emit(e){events.push(e.type+":"+e.title);}});
    await until(()=>events.some(e=>e.startsWith("run.interrupted")));
    assert.match(events.join(" "),/预留验证阶段.*已达到本步协作预算/);
    assert.equal(readFileSync(join(root,"budget-events"),"utf8"),"turn/steer turn;turn/interrupt turn;");
  }finally{
    codex.close();
    rmSync(root,{recursive:true,force:true});
  }
});

for (const solo of [true,false]) test("resumed "+(solo?"solo":"developer")+" turns enforce only the increment since the saved usage baseline",async t=>{
  t.mock.property(process,"env",{...process.env});
  const root=mkdtempSync(join(tmpdir(),"ct-followup-"));
  installCodex(root);
  writeFileSync(join(root,"budget-scenario"),"");
  process.env.PATH=root+":"+process.env.PATH;
  const { CodexAdapter }=await import("../packages/codex-adapter/src/index.ts");
  const codex=new CodexAdapter();
  const events:string[]=[];
  try {
    await codex.start({id:uid(),workspace:root,...(solo?{runBudget:40}:{teamStep:"work" as const,teamBudget:40}),thread:"thread",threadBaseline:60,
      folders:[{path:root,writable:true}],instruction:"follow up",reference(){},
      emit(e){events.push(e.type+":"+e.title);}});
    await until(()=>events.some(e=>e.startsWith("run.interrupted")));
    assert.match(events.join(" "),solo?/75%.*本轮预算已用完/:/75%.*已达到本步协作预算/);
    assert.equal(readFileSync(join(root,"budget-events"),"utf8"),"turn/steer turn;turn/interrupt turn;");
  }finally{codex.close();rmSync(root,{recursive:true,force:true});}
});

for (const scenario of ["reader","growing","recovery"]) test("stop extra exploration during "+scenario,async t=>{
  const recovery=scenario==="recovery";
  t.mock.property(process,"env",{...process.env});
  const root=mkdtempSync(join(tmpdir(),"ct-reader-"));
  installCodex(root);
  writeFileSync(join(root,"budget-scenario"),scenario);
  process.env.PATH=root+":"+process.env.PATH;
  const { CodexAdapter }=await import("../packages/codex-adapter/src/index.ts");
  const codex=new CodexAdapter();
  let limit=false;
  try {
    await codex.start({id:uid(),workspace:root,teamStep:recovery?"report":"work",teamBudget:100000,teamRecovery:recovery,
      folders:[{path:root,writable:false}],instruction:"research",reference(){},
      emit(e){if(e.type==="run.interrupted")limit=e.data?.budgetStop===true;}});
    await until(()=>limit);
    assert.equal(readFileSync(join(root,"budget-events"),"utf8"),recovery?"turn/interrupt turn;":"turn/steer turn;turn/interrupt turn;");
  }finally{codex.close();rmSync(root,{recursive:true,force:true});}
});

test("Codex routes registered calls through the existing reader and sandbox checks without accepting argument overrides",async t=>{
  t.mock.property(process,"env",{...process.env});
  const {realpathSync}=await import("node:fs");
  const root=realpathSync(mkdtempSync(join(tmpdir(),"ct-tools-")));
  installCodex(root);
  process.env.PATH=root+":"+process.env.PATH;
  const {CodexAdapter}=await import("../packages/codex-adapter/src/index.ts");
  const codex=new CodexAdapter();
  try{
    writeFileSync(join(root,"guide.md"),"needle-from-fixture");
    writeFileSync(join(root,"smoke.test.js"),"require('node:test')('smoke',()=>{})");
    writeFileSync(join(root,"extension-scenario"),"");
    writeFileSync(join(root,"results"),"");
    let calls=0;
    const activity:string[]=[];
    await codex.start({id:uid(),workspace:root,folders:[{path:root,writable:true}],runBudget:120000,
      instruction:"verify",emit(e){if(e.key.startsWith("extension:"))activity.push(e.title);},reference(){},
      extensions:[
        {kind:"read",name:"guide",description:"guide",spec:["guide.md"],authorized:()=>true},
        {kind:"check",name:"verify",description:"verify",spec:["node","--test","smoke.test.js"],authorized:()=>true},
        {kind:"read",name:"withdrawn",description:"withdrawn",spec:["guide.md"],authorized:()=>++calls===1},
        {kind:"read",name:"unassigned",description:"unassigned",spec:["guide.md"],authorized:()=>false},
      ]});
    const tools=JSON.parse(readFileSync(join(root,"policies"),"utf8").split("\n")[0]).params.dynamicTools;
    assert.deepEqual(tools.map((t:{name:string})=>t.name),["continuum_check","continuum_read","bot_guide","bot_verify","bot_withdrawn"]);
    const lines=()=>readFileSync(join(root,"results"),"utf8").trim().split("\n");
    await until(()=>lines().length===6);
    const replies=Object.fromEntries(lines().map(line=>{const {id,result}=JSON.parse(line);return [id,result];}));
    assert.match(replies[701].contentItems[0].text,/needle-from-fixture/);
    assert.equal(replies[702].success,true);
    assert.deepEqual(activity,["调用扩展工具 · guide","调用扩展工具 · verify"]);
    for(const id of [703,704,705,706])assert.equal(replies[id].success,false);
    assert.deepEqual(readFileSync(join(root,"executions"),"utf8").trim().split("\n").sort(),["readOnly 0","workspaceWrite 0"]);
  }finally{
    codex.close();
    rmSync(root,{recursive:true,force:true});
  }
});

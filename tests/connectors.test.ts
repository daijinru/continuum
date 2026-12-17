import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { github } from "../apps/api/src/connectors/github/index.ts";
import { githubDeviceFixture } from "./fixtures/github-device.ts";
import type { SourceEvent } from "../apps/api/src/connectors/provider.ts";

const fixture = JSON.parse(
  readFileSync(new URL("../apps/api/src/connectors/github/issue-labeled.json", import.meta.url), "utf8"),
);
const issueSample = JSON.parse(readFileSync(new URL("../apps/api/src/connectors/github/issue-created.json", import.meta.url), "utf8"));
function source() {
  const state = { events: [fixture], issues: [structuredClone(issueSample)], code: 200, identity: 99, pages: [] as number[], bearer: "" };
  const secrets = new Map<string, string>();
  const request: typeof fetch = async (url, init) => {
    const path = new URL(String(url));
    assert.equal(path.origin, "https://api.github.com");
    assert.match(path.pathname, /^\/repos\/example\/sample(?:\/issues(?:\/events)?)?$/);
    if (state.code !== 200)
      return new Response(null, { status: state.code, headers: { "Retry-After": "60" } });
    if (path.pathname.endsWith("/issues")) {
      assert.equal(path.searchParams.get("state"), "all");
      assert.equal(path.searchParams.get("sort"), "created");
      assert.equal(path.searchParams.get("direction"), "desc");
      const page = Number(path.searchParams.get("page"));
      return Response.json(state.issues.slice((page - 1) * 2, page * 2), {
        headers: state.issues.length > page * 2 ? { Link: '<https://api.github.com/>; rel="next"' } : {},
      });
    }
    if (!path.pathname.endsWith("/events")) return Response.json({ id: state.identity });
    assert.equal(new Headers(init?.headers).get("authorization"), state.bearer ? "Bearer " + state.bearer : null);
    const page = Number(path.searchParams.get("page"));
    state.pages.push(page);
    return Response.json(state.events.slice((page - 1) * 2, page * 2), {
      headers: state.events.length > page * 2 ? { Link: '<https://api.github.com/>; rel="next"' } : {},
    });
  };
  const credentials = {
    async read(id: string) {
      return secrets.get(id);
    },
    async save(id: string, t: string) {
      secrets.set(id, t);
    },
    async remove(id: string) {
      secrets.delete(id);
    },
  };
  return { state, secrets, credentials, provider: github(request) };
}
const temp = () => mkdtempSync(join(tmpdir(), "connector-test-"));
function client(server: Awaited<ReturnType<typeof createServer>>) {
  return async (path: string, payload?: object, code = 200) => {
    const response = await server.app.inject({
      method: payload === undefined ? "GET" : "POST",
      url: "/api/v1" + path,
      headers: { "x-continuum-token": server.token, "accept-language": "en" },
      payload,
    });
    assert.equal(response.statusCode, code, response.body);
    return response.json().data;
  };
}

test("early connections discover their Keychain credential on the first successful sync", async () => {
  const env = source();
  const server = await createServer({
    home: temp(), seed: false, worker: false,
    connectors: { providers: [env.provider], credentials: env.credentials },
  });
  const api = client(server);
  try {
    const id = await api("/connectors", { provider: "github", source: "example/sample" });
    const sync = "/connectors/" + id + "/sync";
    for (const bearer of ["", "fixture_token"]) {
      server.db.run("UPDATE connector_connections SET has_secret=-1 WHERE id=?", id);
      env.state.bearer = bearer;
      if (bearer) env.secrets.set(id, bearer);
      await api(sync, {});
      assert.equal(server.connectors.connection(id).has_secret, Number(!!bearer));
    }
    env.secrets.delete(id);
    await api(sync, {}, 503);
    assert.equal(server.connectors.connection(id).state, "access");
  } finally {
    await server.app.close();
  }
});

test("two subscriptions share one read, keep independent projects and retain their historical filter", async () => {
  const env = source();
  const server = await createServer({
    home: temp(),
    seed: false,
    worker: false,
    connectors: { providers: [env.provider], credentials: env.credentials },
  });
  const api = client(server);
  try {
    const source = { provider: "github", source: "example/sample" };
    await api("/connectors", { ...source, token: "fixture_token" }, 422);
    assert.equal(env.secrets.size, 0);
    const connection = await api("/connectors", source);
    const rule = {
      key: crypto.randomUUID(),
      connection,
      event: "issue.labeled",
      filter: "bug",
      project: server.db.workspace(temp(), "A").id,
      instruction: "Investigate",
    };
    const a = await api("/connector-subscriptions", rule);
    await api("/connector-subscriptions", {
      ...rule,
      key: crypto.randomUUID(),
      project: server.db.workspace(temp(), "B").id,
    });
    env.state.events.unshift({ ...fixture, id: 5001 });
    env.state.pages = [];
    await api("/connectors/" + connection + "/sync", {});
    assert.deepEqual(env.state.pages, [1]);
    assert.equal(server.db.all("SELECT DISTINCT workspace_id FROM goals").length, 2);
    await api("/connector-subscriptions", { ...rule, id: a, revision: 1, filter: "crash" });
    await api("/connector-subscriptions", { ...rule, id: a, revision: 1 }, 409);
    const [entry] = await api("/connectors/" + connection + "/history?search=5001");
    assert.equal(entry.decisions.length, 2);
    assert.ok(entry.decisions.every((d: { expected_filter: string }) => d.expected_filter === "bug"));
    env.state.identity = 22;
    await api("/connectors/" + connection + "/sync", {}, 503);
    await api("/connectors", source, 422);
    await api("/connectors/" + connection + "/disconnect", {});
    const replacement = await api("/connectors", source);
    assert.notEqual(replacement, connection);
    await api("/connectors/" + connection + "/disconnect", {});
    assert.equal(server.connectors.connection(replacement).state, "ready");
    assert.equal((await api("/connectors/" + replacement + "/history")).length, 0);
    assert.equal((await api("/connectors/" + connection + "/history")).length, 1);
  } finally {
    await server.app.close();
  }
});

test("local GitHub pull → subscription → one ordinary commission → delivery after restart", async () => {
  const env = source(),
    home = temp();
  const open = () =>
    createServer({
      home,
      seed: false,
      worker: false,
      connectors: { providers: [env.provider], credentials: env.credentials },
    });
  let server = await open(),
    api = client(server);
  try {
    const project = server.db.workspace(temp(), "Amber").id;
    const connection = await api("/connectors", {
      provider: "github",
      source: "Example/Sample",
    });
    // Reopen a profile whose earlier release stored a personal token in Keychain.
    env.state.bearer = "fixture_token";
    env.secrets.set(connection, env.state.bearer);
    server.db.run("UPDATE connector_connections SET has_secret=1 WHERE id=?", connection);
    const rule = {
      key: crypto.randomUUID(),
      connection,
      event: "issue.labeled",
      filter: "bug",
      project,
      instruction: "Investigate and report.",
    };
    const botId = await api("/bots",{name:"Triage",role:"Find regressions",provider:"codex", dailyRuns:1});
    const ruleId = await api("/connector-subscriptions", {...rule,botId});
    assert.equal(await api("/connector-subscriptions", {...rule,botId}), ruleId);
    await api("/connector-subscriptions", rule, 409);
    assert.equal((await api("/connectors")).subscriptions[0].bot_id,botId);
    assert.equal((await api("/connectors/" + connection + "/history")).length, 0);
    const messageKey = crypto.randomUUID();
    await api("/conversation/messages", {
      key: messageKey,
      text: "When an issue in example/sample is labeled bug, investigate in Amber.",
    });
    const draft = server.db.must("SELECT id FROM main_messages WHERE kind='connector_rule'");
    assert.equal((await api("/connectors/drafts/" + draft.id)).project, project);
    assert.equal((await api("/connectors/drafts/" + draft.id)).filter, "bug");
    assert.equal(server.db.all("SELECT * FROM goals").length, 0);

    env.state.events.unshift(
      { ...fixture, id: 4003, label: { name: "other" } },
      { ...fixture, id: 4004, issue: { ...fixture.issue, pull_request: {} } },
    );
    env.state.events.unshift({ ...fixture, id: 4005 });
    // A failure between queue creation and checkpointing rolls everything back.
    server.db.db.exec(
      "CREATE TEMP TRIGGER fail_intake BEFORE INSERT ON connector_decisions BEGIN SELECT RAISE(ABORT,'interrupt'); END",
    );
    await api("/connectors/" + connection + "/sync", {}, 503);
    assert.equal(JSON.parse(server.db.must("SELECT cursor FROM connector_connections").cursor).labels, "4002");
    assert.equal(server.db.all("SELECT * FROM goals").length, 0);
    server.db.db.exec("DROP TRIGGER fail_intake; UPDATE connector_connections SET next_check='2000'");
    await Promise.all([
      api("/connectors/" + connection + "/sync", {}),
      api("/connectors/" + connection + "/sync", {}),
    ]);
    assert.ok(env.state.pages.includes(2));
    assert.equal(server.db.all("SELECT * FROM connector_events").length, 2);
    assert.equal(server.db.all("SELECT * FROM goals").length, 1);
    const view = await api("/connectors");
    const history = await api("/connectors/" + connection + "/history?search=4003");
    assert.equal(history.find((e: SourceEvent) => e.filter === "other").decisions[0].outcome, "filtered");
    assert.ok(!JSON.stringify(view).includes("fixture_token"));
    const goal = server.db.must("SELECT id,workspace_id FROM goals");
    assert.equal(goal.workspace_id, project);
    assert.equal(server.db.one("SELECT 1 FROM goal_approval_grants WHERE goal_id=?", goal.id), undefined);
    assert.equal(
      (await api("/goals/" + goal.id)).connectorSource.link,
      "https://github.com/example/sample/issues/42",
    );

    await server.app.close();
    server = await open();
    api = client(server);
    let attempts = 0;
    server.s.adapters.codex.start = async (ctx) => {
      attempts++;
      assert.match(ctx.instruction, /Find regressions/);
      assert.match(ctx.instruction, /Export loses the selected date/);
      ctx.emit({ key: "start", type: "run.started", title: "Started" });
      ctx.emit({ key: "report", type: "agent.message", title: "Date investigation complete" });
      ctx.emit({ key: "done", type: "run.completed", title: "Complete" });
    };
    await api("/connectors/" + connection + "/sync", {});
    await server.worker.tick();
    await server.worker.tick();
    assert.equal(attempts, 1);
    assert.ok(server.db.one("SELECT id FROM main_messages WHERE body LIKE '%Date investigation complete%'"));
    assert.equal(server.db.must("SELECT count(*) n FROM connector_decisions WHERE goal_id IS NOT NULL").n, 1);

    await api("/conversation/messages", {
      key: crypto.randomUUID(),
      text: "暂停这个订阅",
      replyTo: server.db.must("SELECT id FROM main_messages WHERE origin LIKE 'connector:%'").id,
    });
    env.state.events.unshift({ ...fixture, id: 4010 });
    await api("/connector-subscriptions/" + ruleId, { enabled: true, revision: 2 });
    assert.equal(
      server.db.must("SELECT outcome FROM connector_decisions WHERE event_id='4010'").outcome,
      "paused",
    );
    server.db.run("UPDATE workspaces SET enabled=0 WHERE id=?", project);
    env.state.events.unshift({ ...fixture, id: 4011 });
    await api("/connectors/" + connection + "/sync", {});
    assert.equal(
      server.db.must("SELECT outcome FROM connector_decisions WHERE event_id='4011'").outcome,
      "project_disabled",
    );
    assert.equal(server.db.all("SELECT * FROM goals").length, 1);
    server.db.run("UPDATE workspaces SET enabled=1 WHERE id=?", project);
    env.state.events.unshift({ ...fixture, id: 4012 });
    await api("/connectors/" + connection + "/sync", {});
    await server.worker.tick();
    assert.equal(server.db.all("SELECT * FROM bot_blocks").length, 1);
    assert.equal(attempts, 1);
    await api("/connectors/" + connection + "/disconnect", {});
    assert.equal(env.secrets.size, 0);
    assert.equal((await api("/connectors")).subscriptions[0].enabled, 0);
    assert.equal((await api("/goals/" + goal.id)).connectorSource.subscription_id, ruleId);
  } finally {
    await server.app.close();
  }
});

test("access recovery retains the cursor; an unbridgeable gap requires an explicit reset", async () => {
  let clock = Date.now();
  const grant = githubDeviceFixture(() => clock);
  grant.state.installed = true;
  const env = source(),
    server = await createServer({
      home: temp(),
      seed: false,
      worker: false,
      connectors: { providers: [env.provider], credentials: env.credentials, device: grant.connectors.device },
    });
  const api = client(server);
  try {
    const payload = { provider: "github", source: "example/sample" };
    const id = await api("/connectors", payload);
    env.secrets.set(id, "fixture_token");
    server.db.run("UPDATE connector_connections SET has_secret=1 WHERE id=?", id);
    const url = "/connectors/" + id + "/sync";
    env.state.code = 401;
    await api(url, {}, 503);
    assert.equal((await api("/connectors")).connections[0].state, "access");
    env.state.code = 200;
    env.state.events.unshift({ ...fixture, id: 4010 });
    const session = await api("/connectors/github/device", {});
    const device = "/connectors/github/device/" + session.id;
    clock += session.interval * 1000;
    assert.equal((await api(device + "/poll", {})).phase, "choose");
    env.state.bearer = "ghu_fixture_0";
    assert.equal(await api(device + "/connect", { source: payload.source }), id);
    assert.match(env.secrets.get(id)!, /^device1_/);
    await api(url, {});
    assert.equal((await api("/connectors/" + id + "/history"))[0].event_id, "4010");
    env.state.events = [{ ...fixture, id: 5000 }];
    await api(url, {}, 503);
    assert.equal((await api("/connectors")).connections[0].state, "gap");
    await api(url, { resetGap: true });
    assert.equal(JSON.parse(server.db.must("SELECT cursor FROM connector_connections").cursor).labels, "5000");
    const hidden = server.db.workspace(temp(), undefined, false).id;
    await api(
      "/connector-subscriptions",
      {
        key: crypto.randomUUID(),
        connection: id,
        event: "issue.labeled",
        filter: "bug",
        project: hidden,
        instruction: "Check",
      },
      422,
    );
    env.state.code = 429;
    await api(url, {}, 503);
    await api(url, {}, 429);
    assert.equal((await api("/connectors")).connections[0].state, "retry");
  } finally {
    await server.app.close();
  }
});

test("GitHub dispatches new issues without labels and preserves independent label progress on upgrade", async () => {
  const env = source(),
    home = temp();
  const open = () =>
    createServer({
      home,
      seed: false,
      worker: false,
      connectors: { providers: [env.provider], credentials: env.credentials },
    });
  let server = await open(),
    api = client(server);
  try {
    const connection = await api("/connectors", { provider: "github", source: "example/sample" });
    const project = server.db.workspace(temp(), "Amber").id;
    const subscription = { connection, project, instruction: "Investigate", key: crypto.randomUUID() };
    const labelRule = await api("/connector-subscriptions", {
      ...subscription,
      event: "issue.labeled",
      filter: "bug",
    });
    const sync = "/connectors/" + connection + "/sync";
    // The earlier GitHub reader saved the last label event ID as a plain string.
    server.db.run("UPDATE connector_connections SET cursor=? WHERE id=?", "4002", connection);
    env.state.events.unshift({ ...fixture, id: 5000 });
    env.state.issues.unshift({ ...issueSample, number: 43 });
    const createdRule = await api("/connector-subscriptions", {
      ...subscription,
      key: crypto.randomUUID(),
      event: "issue.created",
    });
    assert.equal(
      server.db.must("SELECT subscription_id FROM connector_decisions WHERE goal_id IS NOT NULL")
        .subscription_id,
      labelRule,
    );
    assert.deepEqual(server.db.all("SELECT event_id FROM connector_events WHERE kind='issue.created'"), []);
    await api(
      "/connector-subscriptions",
      { ...subscription, key: crypto.randomUUID(), event: "issue.labeled" },
      422,
    );
    await api(
      "/connector-subscriptions",
      { ...subscription, key: crypto.randomUUID(), event: "issue.created", filter: "bug" },
      422,
    );

    // The already-closed issue, new pull request and previous issues share a timestamp on two pages.
    env.state.issues[1].title = "Edited old issue";
    env.state.issues.unshift(
      { ...issueSample, number: 45, pull_request: {} },
      { ...issueSample, number: 44, state: "closed" },
    );
    await Promise.all([api(sync, {}), api(sync, {})]);
    await server.app.close();
    server = await open();
    api = client(server);
    env.state.issues.unshift({ ...issueSample, number: 46, created_at: "2026-01-03T10:00:00Z" });
    await api(sync, {});
    await api(sync, {});
    const commissions = server.db.all(
      "SELECT event_id, subscription_id FROM connector_decisions WHERE goal_id IS NOT NULL ORDER BY rowid",
    );
    assert.deepEqual(
      commissions.map((r) => [r.event_id, r.subscription_id]),
      [
        ["5000", labelRule],
        ["created:44", createdRule],
        ["created:46", createdRule],
      ],
    );
    await api("/conversation/messages", {
      key: crypto.randomUUID(),
      text: "当 example/sample 有新 Issue 时，在 Amber 调查。",
    });
    const draft = server.db.must("SELECT id FROM main_messages WHERE kind='connector_rule'");
    assert.equal((await api("/connectors/drafts/" + draft.id)).event, "issue.created");
  } finally {
    await server.app.close();
  }
});

const triage = {name:"Triage", role:"Review", provider:"codex"};
async function botSource(t: import("node:test").TestContext) {
  const env = source();
  const server = await createServer({
    home: temp(), seed:false, worker:false,
    connectors: {providers:[env.provider], credentials:env.credentials},
  });
  t.after(async()=>{await server.app.close();});
  const api=client(server);
  const connection=await api("/connectors",{provider:"github",source:"example/sample"});
  async function patch(path:string,payload:object,expected=200) {
    const response=await server.app.inject({
      url:"/api/v1"+path,method:"PATCH",headers:{"x-continuum-token":server.token},payload,
    });
    assert.equal(response.statusCode,expected,response.body);
  }
  return {server,api,patch,connection,env};
}

test("Bot source restrictions apply to queued work, sync, rule changes and stale saves",async t=>{
  const {server,api,patch,connection,env}=await botSource(t);
  const {db}=server;
  const connectors=[{id:connection,recent:false}];
  const botId=await api("/bots",{...triage,connectors});
  const rule={connection,event:"issue.labeled",filter:"bug",project:db.workspace(temp(),"A").id,instruction:"Check issue"};
  const subscribe=(id?:string,code=200)=>api("/connector-subscriptions",{...rule,key:crypto.randomUUID(),botId:id},code);
  const sub=await subscribe(botId);
  const sync=()=>api("/connectors/"+connection+"/sync",{});
  env.state.events.unshift({...fixture,id:5001});
  await sync();
  assert.equal(db.must("SELECT outcome FROM connector_decisions").outcome,"created");
  const profile="/bots/"+botId;
  await patch(profile,{...triage,capabilityRevision:1,connectors:[]});
  await patch(profile,{...triage,capabilityRevision:1,connectors},409);
  let starts=0;
  server.s.adapters.codex.start=async()=>{starts++;};
  await server.worker.tick();
  assert.equal(starts,0);
  assert.equal(db.all("SELECT * FROM bot_blocks").length,1);
  await subscribe(botId,409);
  env.state.events.unshift({...fixture,id:5002});
  await sync();
  assert.equal(db.must("SELECT outcome FROM connector_decisions ORDER BY rowid DESC").outcome,"bot_denied");
  await api("/connector-subscriptions/"+sub,{revision:1,enabled:false});
  await api("/connector-subscriptions/"+sub,{revision:2,enabled:true},409);
  await patch(profile,{...triage,connectors});
  await api("/connector-subscriptions/"+sub,{revision:2,enabled:true});
  await sync();
  assert.equal(db.all("SELECT * FROM connector_decisions").length,2);
  await subscribe();
  await patch("/main-bot",{provider:"codex",role:"",connectors:[]});
  await subscribe(undefined,409);
  await patch(profile,{...triage,connectors:[{id:crypto.randomUUID(),recent:true}]},422);
});

test("only a named and permitted source supplies three metadata records, disconnect resets the CLI", async t=>{
  const {server,api,patch,connection}=await botSource(t);
  const connectors=[{id:connection,recent:true}];
  const id=await api("/bots",{...triage,connectors});
  const other=await api("/bots",{...triage,name:"Other"});
  for(let i=1;i<=5;i++) server.db.run("INSERT INTO connector_events VALUES(?,?,?,?,?,?,?)",
    connection,String(i),"issue.labeled","secret-label","example/sample#"+i,"https://example.com/private",new Date(i*1000).toISOString());
  const runs:import("../packages/agent-core/src/index.ts").Context[]=[];
  server.s.adapters.codex.start=async c=>{
    runs.push(c);
    c.reference(c.thread || crypto.randomUUID(),c.id);
    c.emit({key:"start",type:"run.started",title:"start"});
    c.emit({key:"reply",type:"agent.message",title:"ok"});
    c.emit({key:"done",type:"run.completed",title:"done"});
  };
  const prompt="看看 example/sample 的动态";
  const chat=async(bot:string,text=prompt)=>{
    await api("/bots/"+bot+"/messages",{key:crypto.randomUUID(),text});
    await server.worker.tick();
    return runs.at(-1)!;
  };
  assert.doesNotMatch((await chat(other)).instruction,/sample#/);
  assert.doesNotMatch((await chat(id,"example/sample-new")).instruction,/sample#/);
  const active=await chat(id);
  assert.ok(active.thread);
  assert.match(active.instruction,/sample#5.*sample#4.*sample#3/);
  assert.doesNotMatch(active.instruction,/sample#2|secret-label|example.com\/private/);
  await patch("/main-bot",{provider:"codex",role:"",connectors});
  const seen:unknown[]=[];
  server.conversation.route=async input=>{
    seen.push(input.connectorEvents);
    return [{type:"talk",target:"",text:"ok",at:"",cadence:"once",notify:"always"}];
  };
  await server.conversation.send({key:crypto.randomUUID(),text:prompt});
  assert.equal((seen[0] as unknown[]).length,3);
  await api("/connectors/"+connection+"/disconnect",{});
  const next=await chat(id);
  assert.ok(!next.thread);
  assert.doesNotMatch(next.instruction,/sample#/);
  await server.conversation.send({key:crypto.randomUUID(),text:prompt});
  assert.deepEqual(seen.slice(1),[undefined]);
  assert.deepEqual((await api("/main-bot")).connectors,[]);
  assert.deepEqual((await api("/bots/"+id)).connectors,[]);
  assert.equal(await api("/connectors",{provider:"github",source:"example/sample"}),connection);
  assert.doesNotMatch((await chat(id)).instruction,/sample#/);
});

import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  readFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";
import { uid } from "../apps/api/src/db.ts";
import { chooseRepos, type TeamStep } from "../apps/api/src/main-model.ts";
import { execMeter, workspaceUsage } from "../apps/api/src/usage.ts";

const ledgerRequest = "读取 books.csv 和 debt.csv，计算账面金额减去欠款金额的净额，写入 net 字段。提交 net.json。保留其他文件原样。";
const ledgerRole = "核对台账并计算结余";

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "continuum-claude-"));
  const marker = join(dir, "codex-started");
  const original = process.env;
  process.env = { ...original, CLAUDE_CONFIG_DIR: dir };
  for (const name of Object.keys(process.env))
    if (name.startsWith("ANTHROPIC_") || name.startsWith("CLAUDE_CODE_"))
      delete process.env[name];
  t.after(() => {
    process.env = original;
  });
  const settings = join(dir, "settings.json");
  writeFileSync(
    settings,
    JSON.stringify({
      env: {
        ANTHROPIC_AUTH_TOKEN: "fixture-login",
        ANTHROPIC_BASE_URL: "https://fixture.invalid",
        ANTHROPIC_CUSTOM_HEADERS: "X-Example: fixture-header",
        ANTHROPIC_MODEL: "fixture-model",
        ANTHROPIC_DEFAULT_SONNET_MODEL: "fixture-sonnet",
        UNRELATED_SETTING: "not-for-child",
      },
    }),
  );
  writeFileSync(
    join(dir, "codex"),
    `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(marker)}, "started"); process.exit(1);`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(dir, "claude"),
    `#!${process.execPath}
const fs = require("node:fs"), assert = require("node:assert/strict");
const flags = process.argv.slice(2);
const arg = name => flags[flags.indexOf(name)+1];
const send = o => console.log(JSON.stringify(o));
if (flags.includes("--version") || flags.includes("--help"))
  assert.notEqual(process.env.ANTHROPIC_CUSTOM_HEADERS,"X-Example: fixture-header");
if (flags.includes("--version")) return console.log("2.1.336 (Claude Code)");
if (flags.includes("--help")) return console.log("--restricted --safe-mode --json-schema"+(process.env.TEST_LIVE_INPUT?" --replay-user-messages":""));
assert(flags.includes("--restricted") && flags.includes("--safe-mode"));
assert(!flags.includes("--settings") && !flags.join(" ").includes("fixture-login"));
assert.notEqual(process.env.UNRELATED_SETTING,"not-for-child");
const {ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: key} = process.env;
const loggedIn = key === "explicit" ? !token && !base :
  token === "fixture-login" && base === "https://fixture.invalid" && !key;
if (flags.includes("auth")) {
  const header = process.env.ANTHROPIC_CUSTOM_HEADERS;
  if (token === "fixture-login" && base === "https://fixture.invalid")
    assert.equal(header, "X-Example: fixture-header");
  if (token === "other" || base === "https://other.invalid")
    return send({loggedIn:!!token && !header && !process.env.ANTHROPIC_MODEL});
  if (key === "explicit") assert(!header && !process.env.ANTHROPIC_MODEL);
  return send({loggedIn,email:"hidden@example.com"});
}
assert(loggedIn);
assert(!flags.join(" ").includes("fixture-header"));
assert.equal(process.env.ANTHROPIC_CUSTOM_HEADERS,"X-Example: fixture-header");
assert.equal(process.env.ANTHROPIC_MODEL,"fixture-model");
assert.equal(process.env.ANTHROPIC_DEFAULT_SONNET_MODEL,"fixture-sonnet");
for(const f of ["--restricted","--safe-mode","--strict-mcp-config","--disable-slash-commands","-p"]) assert(flags.includes(f));
const result = {type:"result", subtype:"success",is_error:false,
  usage:{input_tokens:5,cache_creation_input_tokens:2,cache_read_input_tokens:3,output_tokens:4}};
if(flags.includes("--replay-user-messages")){
  assert.equal(arg("--input-format"),"stream-json");
  const session_id=arg(flags.includes("--resume")?"--resume":"--session-id");
  const mode=process.env.TEST_LIVE_INPUT;
  let first;
  require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
    const frame=JSON.parse(line);
    assert.equal(frame.session_id,session_id);
    assert.equal(frame.client_composed,true);
    assert.equal(frame.priority,"next");
    assert.equal(frame.origin.kind,"human");
    if(!first){
      first=frame.uuid;
      return send({type:"system",subtype:"init",session_id});
    }
    const {uuid}=frame;
    assert.notEqual(uuid,first);
    if(mode==="document")assert.ok(frame.message.content[0].text.endsWith("只看本周"));
    else assert.equal(frame.message.content[0].text,"只看本周");
    send({type:"command_lifecycle",command_uuid:uuid,state:"queued",session_id});
    send({type:"user",uuid,isReplay:true,session_id:"other"});
    send({type:"user",uuid,isReplay:true,session_id,parent_tool_use_id:"child"});
    if(mode==="lost")return send({...result,result:"只完成了初稿",session_id,user_message_uuid:first});
    send({type:"user",uuid,isReplay:true,session_id});
    if(mode==="interrupt")return;
    const initial={...result,uuid:"r1",session_id,result:"初稿",user_message_uuid:first,user_message_uuids:mode==="merge"?[first,uuid]:[first]};
    send(initial);send(initial);
    if(mode==="failed"){
      process.exitCode=1;
      send({...result,subtype:"error_during_execution",is_error:true,uuid:"r2",session_id,user_message_uuid:uuid});
    }
    if(mode==="next"||mode==="document")send({...result,uuid:"r2",session_id,result:"本周报告",user_message_uuid:uuid});
  });
  return;
}
const input = fs.readFileSync(0,"utf8");
if(flags.includes("--json-schema")) {
  assert(flags.includes("--no-session-persistence"));
  assert.equal(arg("--tools"), "");
  assert.equal(arg("--output-format"),"json");
  const schema=JSON.parse(arg("--json-schema"));
  if(schema.properties.decision){
    assert.deepEqual(schema.properties.decision.enum,["help","ask","quiet"]);
    assert.equal(schema.properties.botId.enum.length,2);
    assert(input.includes("金额相差一倍") && !input.includes("PRIVATE_ONLY"));
    return send({...result, structured_output:{decision:"help",botId:schema.properties.botId.enum[1],evidence:"相差一倍"}});
  }
  const actions=[{type:"work",target:"",text:"整理摘录",at:"",cadence:"once",notify:"always"}];
  if (input.includes("invalid-json")) return send({...result,result:"not structured"});
  return send({...result,structured_output:schema.properties.actions ? {actions} : {items:[]}});
}
if(input.includes("直接补交一次")) {
  assert(flags.includes("--resume"));
  assert.equal(arg("--tools"),"");
  assert.equal(arg("--permission-mode"),"dontAsk");
  assert(input.includes("核对样本"));
  return send({...result,session_id:arg("--resume"),result:"已核对样本"});
} else if (input.includes("evidence-probe")) {
  const session_id=arg("--session-id");
  assert(session_id && !flags.includes("--resume"));
  assert.equal(arg("--tools"),"Read,Glob,Grep");
  assert.equal(arg("--permission-mode"),"dontAsk");
  send({type:"system",subtype:"init",session_id});
  if(input.includes("仅只读补充缺失的依据")){
    assert.equal(arg("--max-turns"),"2");
    assert(input.includes("只读最多 2 轮"));
    if(input.includes("exhaust-probe"))return send({...result,session_id,subtype:"error_max_turns",is_error:true});
    return send({...result,session_id,result:"第七页确认 8 人"});
  }
  if(input.includes("独立核实补充依据")){
    assert(input.includes("第七页确认 8 人"));
    return send({...result,session_id,result:"共 8 人。"+String.fromCharCode(10)+"验收结论：通过"});
  }
  return send({...result,session_id,result:input.includes("补证请求：序号")?"补证请求：1｜核对样本量及来源":"访谈 8 人"});
} else if(input.includes("limited-reader")) {
  assert.equal(arg("--tools"),"Read,Glob,Grep");
  assert.equal(arg("--max-turns"),"6");
  const session_id=arg("--session-id");
  send({type:"system",subtype:"init",session_id});
  send({type:"assistant",session_id,message:{id:"note",content:[{type:"text",text:"阶段成果：核对样本"}]}});
  return send({...result,session_id,subtype:"error_max_turns",is_error:true});
} else if (input.includes("report-probe")) {
  assert.equal(arg("--tools"),"");
  assert.equal(arg("--permission-mode"),"dontAsk");
  assert(input.includes("整理完成"));
} else if(input.includes("no-tools-probe") || input.includes("no-search-probe")){
  assert.equal(arg("--tools"),input.includes("no-tools-probe")?"":"Read");
  assert.equal(arg("--permission-mode"),"dontAsk");
} else if (input.includes("archive-probe") && arg("--permission-mode")==="dontAsk") {
  assert.equal(arg("--tools"),"Read,Glob,Grep");
} else if (input.includes("no-answer-probe") && arg("--permission-mode")==="dontAsk") {
  assert.equal(arg("--tools"),"Read,Glob,Grep");
  assert.equal(fs.readFileSync("qa.csv","utf8").split(String.fromCharCode(10))[1],"x,3");
} else if (input.includes("folder-probe")) {
  assert(input.includes("大文件按行分段"));
  assert(!input.includes("按运行环境提供的当前项目目录定位点名文件"));
  assert(input.includes("只读目录禁止修改"));
  assert(input.includes(arg("--add-dir")));
  assert.equal(require("node:path").basename(process.cwd()),"source");
  assert.equal(arg("--add-dir"),require("node:path").resolve(process.cwd(),"../extra folder"));
  assert.equal(arg("--tools"),"Read,Glob,Grep");
  assert.equal(arg("--permission-mode"),"dontAsk");
} else {
  assert.equal(arg("--tools"),"Read,Glob,Grep,Edit,Write");
  assert.equal(arg("--permission-mode"),"acceptEdits");
}
assert.equal(arg("--input-format"), "stream-json");
assert.equal(arg("--output-format"), "stream-json");
const content=JSON.parse(input).message.content;
const resumed=flags.includes("--resume");
const session_id=arg(resumed?"--resume":"--session-id");
send({type:"system",subtype:"init",session_id,model:"claude-test"});
if(input.includes("books.csv")){
  const task=${JSON.stringify(ledgerRequest)}, role=${JSON.stringify(ledgerRole)};
  const text=content[0].text;
  assert.deepEqual(JSON.parse(input),{type:"user",message:{role:"user",content:[{type:"text",text}]}});
  assert(!resumed && !flags.includes("--add-dir"));
  assert.equal(arg("--permission-mode"),"acceptEdits");
  assert.equal(require("node:path").basename(process.cwd()),"single-ledger");
  assert(text.startsWith(task));
  assert(text.includes("按运行环境提供的当前项目目录定位点名文件"));
  assert(text.includes("按完整文件名精确查找"));
  for(const phrase of [task,role]) assert.equal(text.split(phrase).length,2);
  assert(text.includes("Continuum 执行设置") && text.includes("验收条件"));
  assert(!text.includes(process.cwd()) && !text.includes("登记步骤已完成"));
  const amount=name=>Number(fs.readFileSync(name,"utf8").trim().split(String.fromCharCode(10))[1]);
  fs.writeFileSync("net.json",JSON.stringify({net:amount("books.csv")-amount("debt.csv")}));
  return send({...result,session_id,result:"已写入 net.json"});
}
if(input.includes("retry-probe")){
  const retry = opts => send({type:"system",subtype:"api_retry",session_id,
    error_status:503,error:"PRIVATE-RETRY-error",headers:{Authorization:token},
    tool_use_id:"PRIVATE-RETRY-tool",input:{path:"PRIVATE-RETRY-path"},
    usage:result.usage,...opts});
  for(const opts of [{isReplay:true},{parent_tool_use_id:"nested"},{agent_id:"child"},{session_id:"foreign"}])
    retry(opts);
  retry({});
  return send({...result,session_id,result:"重试完成"});
}
if(input.includes("lookup-probe")){
  const start=(id,name="Read",opts={})=>send({type:"assistant",session_id,...opts,
    message:{id:"PRIVATE-LOOKUP-message",usage:result.usage,content:[{
      type:"tool_use",id:"PRIVATE-LOOKUP-"+id,name,
      input:{file_path:"PRIVATE-LOOKUP-path",pattern:"PRIVATE-LOOKUP-query"}
    }]}});
  const finish=(id,is_error,opts={})=>send({type:"user",session_id,...opts,
    message:{content:[{type:"tool_result",tool_use_id:"PRIVATE-LOOKUP-"+id,is_error,
      content:is_error?"PRIVATE-LOOKUP-error":"PRIVATE-LOOKUP-content"}]}});
  finish("unmatched",false);
  for(const name of ["Read","Glob","Grep"]){
    start(name,name);
    finish(name,name==="Read"?undefined:false);
    finish(name,true);
    start(name,name);
    finish(name,true);
    start(name+"-failure",name);
    finish(name+"-failure",true);
  }
  for(const [i,opts] of [{isReplay:true},{parent_tool_use_id:"nested"},{agent_id:"child"},{session_id:"foreign"}].entries()){
    start("ignored-start-"+i,"Glob",opts);
    finish("ignored-start-"+i,false);
    start("ignored-end-"+i,"Read");
    finish("ignored-end-"+i,true,opts);
  }
  for(const invalid of [null,"false",1]){
    start("invalid-"+invalid,"Grep");
    finish("invalid-"+invalid,invalid);
  }
  start("late");
  send({...result,session_id,result:"查找完成"});
  return finish("late",false);
}
if(input.includes("archive-probe")){
  const root=process.cwd();
  const writable=arg("--tools").includes("Write");
  if(writable){
    for(const name of ["note.md","edit.md","failed.md","late.md","replay.md","other.md",".secret.md","nested.md","read.md"])fs.writeFileSync(name,"internal body");
    fs.symlinkSync("note.md","alias.md");
  }else{
    assert(input.includes("workProducts") && input.includes("note.md") && input.includes("edit.md"));
    assert(!input.includes("failed.md") && !input.includes("internal body"));
  }
  const start=(id,file_path,name="Write",opts={})=>send({type:"assistant",session_id,message:{id:"same",content:[{type:"tool_use",name,id,input:{file_path,content:"private argument"}}]},...opts});
  const finish=(tool_use_id,is_error=false,opts={})=>send({type:"user",session_id,message:{content:[{type:"tool_result",tool_use_id,is_error,content:"internal result"}]},...opts});
  for(const [tool,file] of [["Write","note.md"],["Edit","edit.md"]]){
    const id="PRIVATE-WRITE-"+tool;
    start(id,file,tool);
    finish(id,true);
    finish(id,false);
    start(id+"-conflict","failed.md",tool);
    start(id+"-conflict","late.md",tool);
    finish(id+"-conflict",tool==="Edit");
    start(id+"-mixed","failed.md",tool);
    send({type:"user",session_id,message:{content:[tool==="Edit",tool!=="Edit"].map(is_error=>
      ({type:"tool_result",tool_use_id:id+"-mixed",is_error,content:"internal result"}))}});
  }
  for(const [i,opts] of [{isReplay:true},{parent_tool_use_id:"nested"},{agent_id:"child"},{session_id:"foreign"}].entries()){
    start("ignored-start-"+i,"failed.md","Write",opts);
    finish("ignored-start-"+i,true);
    start("ignored-end-"+i,"failed.md","Edit");
    finish("ignored-end-"+i,true,opts);
  }
  start("invalid-error","failed.md");
  finish("invalid-error","true");
  start("unconfirmed","failed.md");
  for(const name of ["note.md","edit.md","late.md","replay.md","other.md",".secret.md","nested.md","read.md","alias.md","../other.md","gone.md"]){
    start(name, name==="note.md"?root+"/"+name:name, name==="edit.md"?"Edit":name==="read.md"?"Read":"Write");
    if(name==="late.md")continue;
    finish(name,false,name==="replay.md"?{isReplay:true}:name==="nested.md"?{parent_tool_use_id:"sub"}:name==="other.md"?{session_id:"another"}:{});
  }
  start("note.md","note.md");
  finish("note.md");
  finish("unknown",true);
  send({...result,session_id,result:writable?"已归档":"已核对"});
  return finish("late.md",true);
}
if(input.includes("write-csv-probe")&&arg("--tools").includes("Write")){
  fs.writeFileSync("qa.csv","id,items"+String.fromCharCode(10)+"x,3");
  return send({...result,session_id,result:"已写入 qa.csv"});
}
for(const [probe,tail] of [["no-answer-probe","无。"],["none-probe","None."],["condition-probe","无发票时，报销还需要附件吗？"],["compound-probe","无其他问题，请确认发票日期。"]]){
 if(input.includes(probe))return send({...result,session_id,result:"核对完成。"+String.fromCharCode(10)+"待补充："+tail});
}
if(input.includes("budget-probe")) {
  const progress={type:"assistant",session_id,message:{id:"note",content:[
    {type:"thinking",thinking:"阶段成果：secret reasoning"},
    {type:"text",text:"internal draft"},
    {type:"text",text:"阶段成果：已核对样本，缺来源 password=sensitive-marker"}]}};
  send(progress); send(progress);
  send({type:"assistant",session_id,message:{id:"one",usage:{input_tokens:1200001,output_tokens:10,cache_read_input_tokens:1100000,cache_creation_input_tokens:0},content:[{type:"tool_use",name:"Read"}]}});
  return setInterval(()=>{},1000);
}
if(input.includes("writer")) {
  const event = {type:"assistant",session_id,message:{id:"unique",usage:result.usage,content:[
    {type:"text",text:"internal draft"},{type:"tool_use",name:"Read",input:{path:"private path"}}]}};
  send(event);
  send(event);
  send({...event,message:{...event.message,id:"second",content:[{type:"text",text:"internal draft"}]}});
  const read={type:"tool_use",id:"call-r",name:"Read",input:{file_path:"private path"}};
  const write={type:"tool_use",id:"call-w",name:"Write",input:{file_path:"private path",content:"private body"}};
  const edit={type:"tool_use",id:"call-e",name:"Edit",input:{file_path:"private path"}};
  for (const content of [[read], [read], [write,edit], [edit,write]])
    send({...event,message:{...event.message,id:"second",content}});
}
if(input.includes("denied-by-service")) {
  send({type:"system",subtype:"api_retry",session_id,error_status:401,error:"authentication_failed"});
  return send({...result,session_id,is_error:true,result:"fixture-header"});
}
if (input.includes("hold-open")) return setInterval(()=>{},1000);
if (input.includes("读图")) {
  assert.equal(content[1].source.media_type,"image/png");
  assert(content[1].source.data.startsWith("iVBOR"));
}
if (input.includes("fail-run")) return send({...result,session_id,is_error:true,result:"sensitive diagnostic"});
if (input.includes("wrong-session")) return send({...result,session_id:"wrong",result:"unrelated"});
send({...result,session_id,result:resumed?"继续完成":"整理完成"});
`,
    { mode: 0o700 },
  );
  process.env.PATH = dir + ":" + original.PATH;
  const home = join(dir, "data");
  const api = await createServer({ home, seed: false, worker: false });
  t.after(async () => {
    await api.app.close();
    const invoked = existsSync(marker);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(invoked, false, "unexpected Codex invocation");
  });
  const send = (payload: object, url = "/settings") =>
    api.app.inject({
      method: url === "/settings" ? "PATCH" : "POST",
      url: "/api/v1" + url,
      payload,
      headers: { "x-continuum-token": api.token },
    });
  return { ...api, send, home, settings };
}

async function until(condition: () => unknown) {
  for (let i = 0; i < 250; i++) {
    if (condition()) return;
    await wait(20);
  }
  assert.fail("Claude run did not reach expected state");
}

test("Claude checks keep process authentication separate from user settings", async (t) => {
  const { send, settings, db } = await fixture(t);
  const check = async () => {
    const response = await send(
      { provider: "claude" },
      "/agent-connections/check",
    );
    assert.doesNotMatch(
      response.body,
      /fixture-header|fixture-login|fixture\.invalid|hidden@example/,
    );
    return response.json().data.ready;
  };
  assert.equal(await check(), true);
  assert.equal(process.env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.doesNotMatch(
    JSON.stringify(db.all("SELECT * FROM agent_connections")),
    /fixture-header|fixture-login|fixture\.invalid/,
  );
  process.env.ANTHROPIC_BASE_URL = "https://fixture.invalid";
  process.env.ANTHROPIC_AUTH_TOKEN = "fixture-login";
  assert.equal(await check(), true);
  process.env.ANTHROPIC_AUTH_TOKEN = "other";
  assert.equal(await check(), true);
  process.env.ANTHROPIC_AUTH_TOKEN = "fixture-login";
  process.env.ANTHROPIC_BASE_URL = "https://other.invalid";
  assert.equal(await check(), true);
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  assert.equal(await check(), false);
  delete process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_API_KEY = "explicit";
  assert.equal(await check(), true);
  delete process.env.ANTHROPIC_API_KEY;
  writeFileSync(
    settings,
    JSON.stringify({ env: { ANTHROPIC_API_KEY: "explicit" } }),
  );
  assert.equal(await check(), true);
  writeFileSync(settings, "{");
  assert.equal(await check(), false);
  rmSync(settings);
  assert.equal(await check(), false);
});

test("Claude document supplement uses the last confirmed answer in the team handoff", async (t) => {
  const { send, worker, db, s } = await fixture(t);
  process.env.TEST_LIVE_INPUT = "document";
  for (const name of ["Writer", "Check"])
    assert.equal(
      (
        await send(
          {
            name,
            provider: "claude",
            role: name,
            access: { readOnly: name === "Check" },
          },
          "/bots",
        )
      ).statusCode,
      200,
    );
  const task = await send(
    {
      key: uid(),
      text: "@Writer 制作周报\n→ @Check 复核",
      sharedTaskFolder: true,
      documents: [{ name: "data.txt", text: "两周数据" }],
    },
    "/conversation/messages",
  );
  assert.equal(task.statusCode, 200, task.body);
  await worker.tick();
  await until(() => db.one("SELECT turn_id FROM agent_runs")?.turn_id);
  const run = db.must("SELECT * FROM agent_runs");
  const { root } = db.must("SELECT root FROM bot_tasks");
  const response = await send(
    { key: uid(), run: run.id, text: "只看本周" },
    "/conversation/teams/" + root + "/supplement",
  );
  assert.equal(response.statusCode, 200, response.body);
  await until(() => s.run(run.id).finished);
  assert.equal(
    db.must("SELECT state FROM document_supplements").state,
    "continued",
  );
  assert.deepEqual(
    db
      .all("SELECT title FROM raw_events WHERE type='agent.message'")
      .map((r) => r.title),
    ["本周报告"],
  );
  assert.equal(
    db.must("SELECT total FROM model_calls WHERE source=?", run.id).total,
    28,
  );
  assert.equal(db.all("SELECT * FROM supplement_replies").length, 0);
});

test("Claude private input matches replay and result UUIDs without duplicating turns or usage", async (t) => {
  const { send, s, db, worker } = await fixture(t);
  process.env.TEST_LIVE_INPUT = "merge";
  const bot = (
    await send({ name: "整理员", role: "统计", provider: "claude" }, "/bots")
  ).json().data;
  const path = "/bots/" + bot + "/messages";
  const chat = async (mode: string) => {
    process.env.TEST_LIVE_INPUT = mode;
    const key = uid(),
      extra = uid();
    assert.equal((await send({ key, text: "整理周报" }, path)).statusCode, 200);
    await worker.tick();
    await until(
      () => db.one("SELECT turn_id FROM agent_runs WHERE key=?", key)?.turn_id,
    );
    const run = db.must("SELECT * FROM agent_runs WHERE key=?", key);
    const status = () =>
      db.one("SELECT status FROM user_messages WHERE id=?", extra)?.status;
    assert.equal(
      await s.adapters.claude.steer!(run.id, uid(), run.id, uid(), "wrong"),
      "rejected",
    );
    assert.equal(
      await s.adapters.claude.steer!(
        run.id,
        run.thread_id,
        uid(),
        uid(),
        "wrong",
      ),
      "rejected",
    );
    const body = {
      key: extra,
      text: "只看本周",
      conversationId: bot,
      run: run.id,
    };
    const route = path + "/steer";
    const result = await send(body, route);
    assert.equal(result.statusCode, 200, result.body);
    if (mode === "interrupt") {
      await until(() => status() === "claude_received");
      await s.adapters.claude.interrupt(run.id);
    }
    await until(() => s.run(run.id).finished);
    assert.equal((await send(body, route)).statusCode, 200);
    assert.equal(
      db.all("SELECT * FROM agent_runs WHERE key=?", extra).length,
      0,
    );
    assert.equal(
      (await send({ key: extra, conversationId: bot }, path + "/queue"))
        .statusCode,
      409,
    );
    if (mode !== "interrupt") {
      assert.equal(s.run(run.id).status, "succeeded");
      assert.equal(
        db.must("SELECT total FROM model_calls WHERE source=?", run.id).total,
        mode === "next" || mode === "failed" ? 28 : 14,
      );
    }
    return {
      status: status(),
      reply: db.one(
        "SELECT body FROM supplement_replies WHERE message=?",
        extra,
      )?.body,
      original: db.one(
        "SELECT title FROM raw_events WHERE type='agent.message' AND run_id=?",
        run.id,
      )?.title,
    };
  };
  assert.deepEqual(await chat("merge"), {
    status: "claude_included",
    original: "初稿",
    reply: undefined,
  });
  assert.deepEqual(await chat("next"), {
    status: "claude_continued",
    original: "初稿",
    reply: "本周报告",
  });
  assert.deepEqual(await chat("failed"), {
    status: "claude_unlinked",
    original: "初稿",
    reply: undefined,
  });
  assert.equal((await chat("lost")).status, "unconfirmed");
  assert.equal((await chat("unlinked")).status, "claude_unlinked");
  assert.equal((await chat("interrupt")).status, "claude_unlinked");
  assert.equal(db.all("SELECT * FROM agent_runs").length, 6);
});

test("Claude group assessment is metered separately and skips private memory", async (t) => {
  const { send, db } = await fixture(t);
  await send({ provider: "claude" });
  const id = (
    await send(
      {
        name: "核对员",
        role: "核对金额",
        contextual: true,
        privateNote: "PRIVATE_ONLY",
        provider: "claude",
      },
      "/bots",
    )
  ).json().data;
  const group = (await send({ name: "财报", members: [id] }, "/groups")).json()
    .data;
  const thread = db.must(
    "SELECT id FROM bot_group_threads WHERE group_id=?",
    group,
  ).id;
  const key = uid(),
    url = "/group-threads/" + thread + "/messages";
  for (let i = 0; i < 2; i++) {
    const response = await send(
      { key, text: "这两次的金额相差一倍", revision: 1 },
      url,
    );
    assert.equal(response.statusCode, 200, response.body);
  }
  assert.equal(
    db.must("SELECT reason FROM group_decisions WHERE turn=?", key).reason,
    "context",
  );
  assert.equal(
    db.all(
      "SELECT * FROM model_calls WHERE source LIKE 'exec:%' AND outcome='succeeded' AND total>0",
    ).length,
    1,
  );
  assert.equal(db.all("SELECT * FROM bot_task_reads").length, 1);
});

test("Claude handles chat, filtering, queued execution and resume with separate usage", async (t) => {
  const { s, app, db, send, worker, conversation } = await fixture(t);
  assert.equal(s.config().provider, "codex");
  assert.equal((await send({ provider: "demo" })).statusCode, 422);
  const check = await send({ provider: "claude" }, "/agent-connections/check");
  assert.equal(check.json().data.ready, true);
  assert.doesNotMatch(check.body, /hidden@example/);
  assert.equal(
    db.must("SELECT state FROM agent_connections WHERE id='codex'").state,
    "unchecked",
  );
  await send({ provider: "claude" });
  assert.equal(s.config().provider, "claude");
  const message = { key: uid(), text: "帮我整理这段摘录" };
  await conversation.send(message);
  await conversation.send(message);
  const goal = db.must("SELECT * FROM goals");
  assert.equal(goal.provider, "claude");
  await chooseRepos(
    "热榜",
    [{ id: "a/b", description: "test" }],
    execMeter(db, goal.id),
  );
  assert.equal(
    (await app.inject("/api/v1/models")).json().data.models.length,
    0,
  );
  await send({ provider: "codex" });
  await worker.tick();
  await worker.tick();
  const run = db.must("SELECT * FROM agent_runs");
  await until(() => s.run(run.id).finished);
  assert.equal(s.run(run.id).status, "succeeded");
  assert.equal(
    db.must("SELECT body FROM main_messages WHERE origin=?", "run:" + run.id)
      .body,
    "整理完成",
  );
  const next = await s.start(goal.id, uid(), "继续", true);
  await until(() => s.run(next.id).finished);
  assert.equal(s.run(next.id).thread_id, s.run(run.id).thread_id);
  assert.equal(
    db.must(
      "SELECT title FROM raw_events WHERE run_id=? AND type='agent.message'",
      next.id,
    ).title,
    "继续完成",
  );
  assert.equal(db.all("SELECT * FROM agent_runs").length, 2);
  assert.equal(workspaceUsage(db).conversation.total, 14);
  assert.equal(workspaceUsage(db).goals.total, 42);
  assert.equal(
    db.must("SELECT total FROM model_calls WHERE source=?", next.id).total,
    14,
  );
  assert.equal(s.commission("新任务", uid()).provider, "codex");
});

test("Claude rejects malformed replies without leaking diagnostics or falling back", async (t) => {
  const { s, db, send } = await fixture(t);
  await send({ provider: "claude" });
  await assert.rejects(
    chooseRepos(
      "invalid-json",
      [{ id: "a/b", description: "test" }],
      execMeter(db, null),
    ),
    /Claude Code/,
  );
  for (const request of ["fail-run", "wrong-session", "denied-by-service"]) {
    const goal = s.commission(request, uid());
    const run = await s.start(goal.id, uid());
    await until(() => s.run(run.id).finished);
    assert.equal(s.run(run.id).status, "failed");
    if (request === "denied-by-service")
      assert.match(
        db.must(
          "SELECT title FROM raw_events WHERE run_id=? AND type='run.failed'",
          run.id,
        ).title,
        /401/,
      );
  }
  assert.doesNotMatch(
    JSON.stringify(db.all("SELECT * FROM raw_events")),
    /sensitive diagnostic|unrelated|fixture-header/,
  );
});

test("Claude stops on withdrawal and asks for verification after restart without replay", async (t) => {
  const { s, db, send, app, home } = await fixture(t);
  await send({ provider: "claude" });
  const goal = s.commission("hold-open", uid());
  const run = await s.start(goal.id, uid());
  // Withdrawal can arrive before the CLI emits a session ID.
  assert.equal(s.run(run.id).turn_id, null);
  db.run("INSERT INTO run_withdrawals VALUES(?)", run.id);
  await s.interruptWithdrawn(run.id);
  await until(() => s.run(run.id).finished);
  assert.equal(s.run(run.id).status, "interrupted");
  const lost = await s.start(goal.id, uid());
  await until(() => s.run(lost.id).turn_id);
  await app.close();
  const again = await createServer({ home, seed: false, worker: false });
  try {
    assert.equal(again.s.run(lost.id).status, "unknown");
    assert.equal(
      again.db.must("SELECT kind FROM inbox_items WHERE run_id=?", lost.id)
        .kind,
      "decision",
    );
    await again.worker.tick();
    assert.equal(again.db.all("SELECT * FROM agent_runs").length, 2);
  } finally {
    await again.app.close();
  }
});

test("A linked image resumes its Claude assignment after changing the default", async (t) => {
  const { s, send, db, app, token, conversation, worker } = await fixture(t);
  await send({ provider: "claude" });
  const key = uid(),
    goal = s.commission("test", key);
  await worker.tick();
  const first = db.must("SELECT id FROM agent_runs WHERE key=?", key);
  await until(() => s.run(first.id).finished);
  await send({ provider: "codex" });
  const upload = await app.inject({
    url: "/api/v1/conversation/images",
    method: "POST",
    headers: { "x-continuum-token": token, "content-type": "image/png" },
    payload: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aousAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await conversation.send({
    key: uid(),
    text: "读图",
    focus: goal.id,
    images: [upload.json().data.id],
  });
  await worker.tick();
  const next = db.must("SELECT id FROM agent_runs WHERE id<>?", first.id);
  await until(() => s.run(next.id).finished);
  assert.equal(s.run(next.id).status, "succeeded");
  assert.equal(s.run(next.id).thread_id, s.run(first.id).thread_id);
});

test("Claude receives a first selected-project Bot request once in a single user frame", async (t) => {
  const { db, send, worker, home, s } = await fixture(t);
  const path = join(home, "single-ledger");
  mkdirSync(path);
  writeFileSync(join(path, "books.csv"), "amount\n61\n");
  writeFileSync(join(path, "debt.csv"), "amount\n14\n");
  const bot = await send({
    name: "Writer",
    role: ledgerRole,
    provider: "claude",
    automatic: true,
    folders: [{ path, writable: true }],
  }, "/bots");
  assert.equal(bot.statusCode, 200, bot.body);
  const request = await send({
    key: uid(),
    workspaceId: db.workspace(path).id,
    text: "@Writer " + ledgerRequest,
  }, "/conversation/messages");
  assert.equal(request.statusCode, 200, request.body);
  await worker.tick();
  const run = db.must("SELECT id FROM agent_runs");
  await until(() => s.run(run.id).finished);
  assert.equal(s.run(run.id).status, "succeeded");
  await worker.tick();
  assert.equal(db.all("SELECT id FROM agent_runs").length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(path, "net.json"), "utf8")), { net: 47 });
  const row = db.must(
    "SELECT kind,receipt FROM main_messages JOIN delivery_checks USING(origin) WHERE origin=?",
    "run:" + run.id,
  );
  assert.equal(row.kind, "result");
  assert.deepEqual(JSON.parse(row.receipt).map((file: { path: string }) => file.path), ["net.json"]);
});

test("Claude launches read-only with a primary and an additional folder on every turn", async (t) => {
  const { db, send, worker, home } = await fixture(t);
  const folders = ["source", "extra folder"].map((name) => {
    const path = join(home, name);
    mkdirSync(path);
    return { path, writable: false };
  });
  const bot = await send(
    { name: "Analyst", role: "folder-probe", provider: "claude", folders },
    "/bots",
  );
  assert.equal(bot.statusCode, 200, bot.body);
  for (let i = 0; i < 2; i++) {
    const response = await send(
      { key: uid(), text: "check files" },
      "/bots/" + bot.json().data + "/messages",
    );
    assert.equal(response.statusCode, 200, response.body);
    await worker.tick();
    await until(
      () =>
        db.all("SELECT * FROM agent_runs WHERE status='succeeded'").length ===
        i + 1,
    );
  }
});

for (const type of ["agent.activity", "team.activity"]) {
  test(
    "Claude records only a sanitized top-level API retry as " + type,
    async (t) => {
      const { send, conversation, worker, db, s } = await fixture(t);
      if (type === "agent.activity") {
        await send({ provider: "claude" });
        const goal = s.commission("retry-probe", uid());
        await s.start(goal.id, uid());
      } else {
        const team: TeamStep[] = [];
        for (const name of ["Draft", "Audit"]) {
          const bot = await send(
            { name, role: name, provider: "claude", automatic: true },
            "/bots",
          );
          assert.equal(bot.statusCode, 200, bot.body);
          team.push({
            botId: bot.json().data as string,
            task: name,
            parallel: false,
            readOnly: name === "Audit",
          });
        }
        conversation.route = async () => [
          {
            type: "work",
            text: "retry-probe",
            team,
            target: "",
            cadence: "once",
            at: "",
            notify: "always",
          },
        ];
        await conversation.send({ key: uid(), text: "请分工完成 retry-probe" });
        await worker.tick();
      }
      const run = db.must("SELECT id FROM agent_runs");
      await until(() => s.run(run.id).finished);
      assert.equal(s.run(run.id).status, "succeeded");
      const events = db.all(
        "SELECT type,title,payload FROM raw_events WHERE run_id=?",
        run.id,
      );
      assert.doesNotMatch(
        JSON.stringify(events),
        /PRIVATE-RETRY|fixture-login|error_status|Authorization/,
      );
      assert.ok(
        events.some(
          (e) => e.type === "agent.message" && e.title === "重试完成",
        ),
      );
      const retries = events.filter(
        (e) => e.title === "Claude Code 正在重试请求",
      );
      assert.equal(retries.length, 1);
      assert.equal(retries[0].type, type);
      const payload = JSON.parse(retries[0].payload);
      assert.deepEqual(payload, {
        providerRetry: true,
        quietMs: payload.quietMs,
      });
      assert.ok(Number.isSafeInteger(payload.quietMs) && payload.quietMs >= 0);
      assert.equal(db.must("SELECT sum(total) n FROM token_usage").n, 14);
      assert.deepEqual(
        db.all("SELECT total FROM model_calls").map((c) => c.total),
        [14],
      );
    },
  );
}

test("Claude records only matched top-level lookup outcomes without private tool data", async (t) => {
  const { send, worker, db, home, s } = await fixture(t);
  const path = join(home, "lookup");
  mkdirSync(path);
  const bot = await send({
    name: "Analyst", role: "lookup-probe", provider: "claude",
    folders: [{ path, writable: true }],
  }, "/bots");
  assert.equal(bot.statusCode, 200, bot.body);
  const request = await send(
    { key: uid(), text: "核对文件" },
    "/bots/" + bot.json().data + "/messages",
  );
  assert.equal(request.statusCode, 200, request.body);
  await worker.tick();
  const run = db.must("SELECT id FROM agent_runs");
  await until(() => s.run(run.id).finished);
  assert.equal(s.run(run.id).status, "succeeded");
  const events = db.all("SELECT * FROM raw_events ORDER BY seq");
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE-LOOKUP/);
  assert.ok(!events.some((e) => e.type === "file.changed"));
  const activities = events
    .filter((e) => e.type === "team.activity")
    .map((e) => JSON.parse(e.payload));
  assert.deepEqual(
    activities.filter((a) => a?.lookup || a?.outcome),
    ["Read", "Glob", "Grep"].flatMap((lookup) => [
      { lookup, outcome: "completed" },
      { lookup, outcome: "failed" },
    ]),
  );
  const previews = activities.filter((a) => a?.total != null);
  assert.ok(previews.length >= 6 && previews.every((a) => a.total === 14));
  assert.equal(db.must("SELECT sum(total) n FROM token_usage").n, 14);
});

test("Claude hands off confirmed writes and edits without a filename in the reply", async (t) => {
  const { send, worker, db, conversation } = await fixture(t);
  for (const name of ["Archive", "Audit"]) {
    const bot = await send(
      { name, role: name, provider: "claude", access: { readOnly: name === "Audit" } },
      "/bots",
    );
    assert.equal(bot.statusCode, 200);
  }
  await conversation.send({
    key: uid(),
    text: "@Archive archive-probe\n→ @Audit archive-probe",
    sharedTaskFolder: true,
    documents: [{ name: "source.txt", text: "sample" }],
  });
  await worker.tick();
  await until(() => !!db.one("SELECT 1 FROM agent_runs WHERE status='succeeded'"));
  const writes = () => db.all("SELECT title,payload FROM raw_events WHERE type='file.changed' ORDER BY seq");
  const failures = () =>
    db
      .all("SELECT payload FROM raw_events WHERE type='team.activity' ORDER BY seq")
      .map((e) => JSON.parse(e.payload))
      .filter((p) => p?.write);
  assert.deepEqual(failures(), [
    { write: "Write", outcome: "failed" },
    { write: "Edit", outcome: "failed" },
  ]);
  assert.deepEqual(writes().map((r) => JSON.parse(r.payload)), [
    { status: "completed", path: "note.md" },
    { status: "completed", path: "edit.md" },
  ]);
  await worker.tick();
  await until(() => db.all("SELECT * FROM agent_runs WHERE status='succeeded'").length === 2);
  await worker.tick();
  assert.equal(writes().length, 2);
  assert.equal(failures().length, 2);
  assert.doesNotMatch(JSON.stringify(db.all("SELECT title,payload FROM raw_events")), /PRIVATE-WRITE|private argument|internal (result|body)|failed\.md|late\.md|\.secret\.md|alias\.md/);
  const result = db.must(
    "SELECT kind,body,receipt FROM main_messages JOIN delivery_checks USING(origin) WHERE origin LIKE 'plan:%'",
  );
  assert.equal(result.kind, "result");
  assert.doesNotMatch(result.body, /\.md/);
  assert.deepEqual(JSON.parse(result.receipt).map((r: { path: string, downloadable: boolean }) => r.downloadable && r.path).sort(), ["edit.md", "note.md"]);
});

test("Claude team checks and delivers the real file when no additional input is requested", async (t) => {
  const { send, worker, db, conversation } = await fixture(t);
  for (const name of ["Write", "Check"]) {
    const bot = await send(
      {
        name,
        role: name,
        provider: "claude",
        access: { readOnly: name === "Check" },
      },
      "/bots",
    );
    assert.equal(bot.statusCode, 200);
  }
  await conversation.send({
    key: uid(),
    text: "@Write write-csv-probe\n→ @Check no-answer-probe\n交付文件：qa.csv",
    sharedTaskFolder: true,
    documents: [{ name: "source.csv", text: "id,items\nx,3" }],
  });
  for (const count of [1, 2]) {
    await worker.tick();
    await until(
      () =>
        db.all("SELECT * FROM agent_runs WHERE status='succeeded'").length ===
        count,
    );
  }
  await worker.tick();
  const result = db.must(
    "SELECT kind,body,receipt FROM main_messages JOIN delivery_checks USING(origin) WHERE origin LIKE 'plan:%'",
  );
  assert.equal(result.kind, "result");
  assert.match(result.body, /待补充：无。/);
  assert.equal(JSON.parse(result.receipt)[0].downloadable, true);
  assert.equal(db.all("SELECT * FROM followup_questions").length, 0);
});

for (const [prompt, question] of [
  ["none-probe", null],
  ["condition-probe", "无发票时，报销还需要附件吗？"],
  ["compound-probe", "无其他问题，请确认发票日期。"],
] as const)
  test("Claude preserves input semantics for " + prompt, async (t) => {
    const { send, conversation, worker, db } = await fixture(t);
    await send({ provider: "claude" });
    await conversation.send({
      key: uid(),
      text: prompt,
      documents: [{ name: "invoice.csv", text: "id,cost\n1,23" }],
    });
    await worker.tick();
    await until(
      () => !!db.one("SELECT 1 FROM agent_runs WHERE status='succeeded'"),
    );
    const row = db.must(
      "SELECT m.kind, q.question FROM main_messages m LEFT JOIN followup_questions q ON q.message_id=m.id WHERE m.origin LIKE 'run:%'",
    );
    assert.equal(row.question, question);
    assert.equal(row.kind, question ? "question" : "result");
  });

for (const mode of [
  "passed",
  "failed",
  "cancel",
  "cancel baseline",
  "disabled",
  "desktop",
  "build",
  "revoke",
]) {
  test(
    "Claude developer runs only the pinned project test / " + mode,
    async (t) => {
      const { send, conversation, worker, db, home, s } = await fixture(t);
      const path = join(home, "team");
      mkdirSync(path);
      const team: TeamStep[] = [];
      const argv =
        mode === "build" ? ["pnpm", "build"] : ["node", "--test", "unit.mjs"];
      for (const [name, provider] of [
        ["archive-probe", "claude"],
        ["Audit", "codex"],
      ]) {
        const readOnly = provider === "codex";
        const bot = await send(
          {
            name,
            role: name,
            provider,
            automatic: true,
            folders: [{ path, writable: !readOnly }],
            access: { readOnly, checks: mode !== "disabled" },
          },
          "/bots",
        );
        assert.equal(bot.statusCode, 200);
        team.push({
          botId: bot.json().data as string,
          task: name,
          parallel: false,
          development: !readOnly,
          readOnly,
        });
      }
      const workspace = db.workspace(path).id;
      const route = "/workspaces/" + workspace + "/check";
      const grant = await send(
        { argv, once: true, desktop: mode === "desktop" },
        route,
      );
      assert.equal(grant.statusCode, 200);
      const requiredId = grant.json().data.id;
      conversation.route = async () => [
        {
          type: "work",
          text: "团队任务",
          team,
          target: "",
          cadence: "once",
          at: "",
          notify: "always",
        },
      ];
      await conversation.send({ key: uid(), text: "请开发并独立验收" });
      if (["disabled", "desktop", "build"].includes(mode)) {
        await worker.tick();
        assert.equal(db.must("SELECT status FROM agent_runs").status, "failed");
        assert.equal(
          db.all("SELECT * FROM model_calls WHERE total>0").length,
          0,
        );
        return;
      }
      const probe = join(home, "checks");
      writeFileSync(
        join(home, "..", "codex"),
        `#!${process.execPath}
const fs=require("node:fs"),assert=require("node:assert/strict");
const probe=${JSON.stringify(probe)},mode=${JSON.stringify(mode)};
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  const reply=result=>console.log(JSON.stringify({id,result}));
  if(method==="initialize")return reply({});
  if(method==="initialized")return;
  if(method==="command/exec/terminate")return reply({});
  assert.equal(method,"command/exec");
  assert.deepEqual(params.command,${JSON.stringify(argv)});
  const {sandboxPolicy:s,cwd}=params;
  assert.equal(s.type,"workspaceWrite");
  assert.equal(s.networkAccess,false);
  assert.deepEqual(s.writableRoots,[cwd,params.env.TMPDIR]);
  const baseline=!fs.existsSync("note.md");
  fs.appendFileSync(probe,baseline?"B":"F");
  if(mode==="cancel baseline"&&baseline || mode==="cancel"&&!baseline)return;
  reply({exitCode:baseline||mode==="failed"?1:0});
});
`,
        { mode: 0o700 },
      );
      let review = "";
      s.adapters.codex.start = async (c) => {
        review = c.instruction;
        c.reference(uid(), c.id);
        c.emit({ key: "start", type: "run.started", title: "start" });
        c.emit({
          key: "reply",
          type: "agent.message",
          title: "验收结论：通过",
        });
        c.emit({ key: "end", type: "run.completed", title: "done" });
      };
      const record = () =>
        existsSync(probe) ? readFileSync(probe, "utf8") : "";
      const tick = worker.tick();
      const first = () =>
        db.must("SELECT * FROM agent_runs ORDER BY rowid LIMIT 1");
      if (mode.startsWith("cancel")) {
        const expected = mode === "cancel" ? "BF" : "B";
        await until(() => record() === expected);
        await s.adapters.claude.interrupt(first().id);
        await tick;
        await until(() => first().finished);
        assert.equal(first().status, "interrupted");
        assert.equal(record(), expected);
        assert.equal(review, "");
        assert.equal(existsSync(join(path, "note.md")), mode === "cancel");
        return;
      }
      await tick;
      if (mode === "revoke")
        assert.equal(
          (await send({ revoke: requiredId }, route)).statusCode,
          200,
        );
      await until(() => first().finished);
      assert.equal(record(), mode === "revoke" ? "B" : "BF");
      const events = db.all(
        "SELECT seq,type,payload FROM raw_events WHERE run_id=? ORDER BY seq",
        first().id,
      );
      const before = events.find((e) => JSON.parse(e.payload).baselineCheck);
      const change = events.find((e) => e.type === "file.changed");
      const after = events.find(
        (e) => JSON.parse(e.payload).requiredId === requiredId,
      );
      assert.ok(
        before &&
          change &&
          after &&
          before.seq < change.seq &&
          change.seq < after.seq,
      );
      assert.equal(JSON.parse(after.payload).passed, mode === "passed");
      await worker.tick();
      await worker.tick();
      assert.match(review, /requiredCheck/);
      const state = db.must("SELECT state FROM team_verifications").state;
      assert.equal(state, mode === "revoke" ? "blocked" : mode);
      assert.equal(record(), mode === "revoke" ? "B" : "BF");
    },
  );
}


test("Claude gets no file tools on a dedicated team synthesis step", async t => {
  const { send, conversation, worker, db, home } = await fixture(t);
  const path = join(home, "team");
  mkdirSync(path);
  const team: { botId: string; task: string; parallel: boolean; readOnly: boolean; reportOnly: boolean }[] = [];
  for (const name of ["writer", "report-probe"]) {
    const bot = await send({ name, role: name, provider: "claude", automatic: true,
      folders: [{ path, writable: true }] }, "/bots");
    const reportOnly = team.length === 1;
    team.push({ botId: bot.json().data as string, task: name, parallel: false, readOnly: reportOnly, reportOnly });
  }
  conversation.route = async () => [{ type: "work", text: "团队任务", team,
    target: "", cadence: "once", at: "", notify: "always" }];
  await conversation.send({ key: uid(), text: "请开发并汇总" });
  for (const count of [1, 2]) {
    await worker.tick();
    await until(() => db.all("SELECT * FROM agent_runs WHERE status='succeeded'").length === count);
    const call = db.must("SELECT * FROM model_calls ORDER BY seq DESC LIMIT 1");
    assert.deepEqual([call.input_tokens, call.output_tokens, call.cached_input, call.total], [10, 4, 3, 14]);
  }
  const activities = db.all("SELECT title,payload FROM raw_events WHERE type='team.activity'");
  assert.deepEqual(activities.map(row => row.title), [
    "正在查阅项目文件", "正在整理结果", "正在查阅项目文件", "正在写入项目文件", "正在修改项目文件",
  ]);
  assert.deepEqual(activities.map(row => JSON.parse(row.payload).total), [14,28,28,28,28]);
  assert.equal(db.must("SELECT sum(total) n FROM token_usage").n, 28);
  assert.doesNotMatch(JSON.stringify(activities), /private path|internal draft|private body|call-w/);
});

test("a live Claude threshold stops further work, preserves provisional usage and blocks dependent delivery",async t=>{
  const { send,conversation,worker,db,home }=await fixture(t);
  const path=join(home,"budget");
  mkdirSync(path);
  const team: { botId:string;task:string;parallel:boolean;readOnly:boolean;reportOnly:boolean }[]=[];
  for(const name of ["budget-probe","second"]){
    const bot=await send({name,role:name,provider:"claude",automatic:true,folders:[{path,writable:true}]},"/bots");
    team.push({botId:bot.json().data as string,task:name,parallel:false,readOnly:false,reportOnly:false});
  }
  conversation.route=async()=>[{type:"work",text:"团队任务",team,target:"",cadence:"once",at:"",notify:"always"}];
  await conversation.send({key:uid(),text:"请团队开发"});
  await worker.tick();
  await until(()=>!!db.one("SELECT 1 FROM agent_runs WHERE status='interrupted'"));
  await worker.tick();
  assert.equal(db.all("SELECT * FROM agent_runs").length,1);
  assert.match(db.must("SELECT body FROM main_messages WHERE kind='problem'").body,/预算/);
  assert.equal(db.all("SELECT * FROM token_usage").length,0);
  assert.equal(db.must("SELECT max(json_extract(payload,'$.total')) n FROM raw_events").n,2300011);
  const checkpoints=db.all("SELECT title FROM raw_events WHERE type='team.checkpoint'");
  assert.equal(checkpoints.length,1);
  assert.match(checkpoints[0].title,/已核对样本/);
  assert.doesNotMatch(JSON.stringify(checkpoints),/internal draft|secret reasoning|sensitive-marker/);
});

test("Claude limits read-only exploration and retains measured usage without accepting a partial answer",async t=>{
  const {send,conversation,worker,db,home}=await fixture(t);
  const path=join(home,"limited");
  mkdirSync(path);
  const team:{botId:string;task:string;parallel:boolean;readOnly:boolean;reportOnly:boolean}[]=[];
  for(const name of ["limited-reader","writer"]){
    const bot=await send({name,role:name,provider:"claude",automatic:true,folders:[{path,writable:true}]},"/bots");
    team.push({botId:bot.json().data as string,task:name,parallel:false,readOnly:!team.length,reportOnly:false});
  }
  conversation.route=async()=>[{type:"work",text:"团队任务",team,target:"",cadence:"once",at:"",notify:"always"}];
  await conversation.send({key:uid(),text:"请团队核实"});
  await worker.tick();
  await until(()=>!!db.one("SELECT 1 FROM agent_runs WHERE status='interrupted'"));
  assert.equal(db.must("SELECT total FROM model_calls WHERE kind!='route' ORDER BY seq DESC LIMIT 1").total,14);
  assert.equal(JSON.parse(db.must("SELECT payload FROM raw_events WHERE type='run.interrupted'").payload).budgetStop,true);
  assert.equal(db.all("SELECT * FROM raw_events WHERE type='agent.message'").length,0);
  await worker.tick();
  await until(()=>!!db.one("SELECT 1 FROM agent_runs WHERE status='succeeded'"));
  await worker.tick();
  const calls=db.all("SELECT total FROM model_calls WHERE total IS NOT NULL ORDER BY seq");
  assert.deepEqual(calls.slice(0,2).map(c=>c.total),[14,14]);
  assert.equal(db.must("SELECT count(*) n FROM team_recoveries").n,1);
  assert.equal(db.must("SELECT count(DISTINCT thread_id) n FROM agent_runs WHERE goal_id=(SELECT goal_id FROM agent_runs WHERE status='interrupted')").n,1);
});

test("independent inspections have room for a verdict without unbounded tool loops",async ()=>{
  const {inspectionRounds}=await import("../packages/claude-adapter/src/index.ts");
  assert.equal(inspectionRounds(160000),4);
  assert.equal(inspectionRounds(160000,"local"),5);
  assert.equal(inspectionRounds(160000,"broad"),6);
  assert.equal(inspectionRounds(160000,"gap"),6);
  assert.equal(inspectionRounds(48000,"gap"),2);
  assert.equal(inspectionRounds(1000000,"gap"),12);
});

test("solo Claude assignments stop at the next tool cycle with a visible warning",async t=>{
  const {s,db,send}=await fixture(t);
  await send({provider:"claude"});
  const goal=s.commission("budget-probe",uid());
  const run=await s.start(goal.id,uid());
  await until(()=>!!s.run(run.id).finished);
  assert.equal(s.run(run.id).status,"interrupted");
  const log=db.all("SELECT title FROM raw_events WHERE run_id=? ORDER BY seq",run.id);
  assert.match(JSON.stringify(log),/75%.*本轮预算已用完/);
  assert.equal(db.all("SELECT * FROM team_recoveries").length,0);
});

test("Bot file and search limits reach the Claude subprocess",async t=>{
 const {send,worker,db}=await fixture(t);
 for(const claudeFiles of [false,true]){
 const name=claudeFiles?"SearchOff":"FilesOff";
 const res=await send({name,role:claudeFiles?"no-search-probe":"no-tools-probe",provider:"claude",access:{claudeFiles,claudeSearch:false,readOnly:claudeFiles}},"/bots");
 assert.equal(res.statusCode,200);
 const key=uid();
 await send({key,text:"check"},"/bots/"+res.json().data+"/messages");
 await worker.tick();
 await until(()=>!!db.one("SELECT 1 FROM agent_runs WHERE key=? AND finished IS NOT NULL",key));
 assert.equal(db.must("SELECT status FROM agent_runs WHERE key=?",key).status,"succeeded");
 }
});


for (const exhausted of [false, true]) {
  test(
    "Claude preserves the evidence budget for a read and reply, exhausted=" +
      exhausted,
    async (t) => {
      const { send, conversation, worker, db, home } = await fixture(t);
      const path = join(home, "reader");
      mkdirSync(path);
      const team: TeamStep[] = [];
      for (const name of ["调研", "编辑"]) {
        const bot = await send(
          {
            name,
            role: name,
            provider: "claude",
            automatic: true,
            folders: [{ path, writable: false }],
          },
          "/bots",
        );
        team.push({
          botId: bot.json().data as string,
          task: name,
          parallel: false,
          readOnly: true,
        });
      }
      const text =
        "整理读者反馈，注明样本量 evidence-probe" +
        (exhausted ? " exhaust-probe" : "");
      conversation.route = async () => [
        {
          type: "work",
          text,
          team,
          target: "",
          cadence: "once",
          at: "",
          notify: "always",
        },
      ];
      await conversation.send({ key: uid(), text });
      for (let n = 1; n <= (exhausted ? 3 : 4); n++) {
        await worker.tick();
        await until(
          () =>
            db.must(
              "SELECT COUNT(*) n FROM agent_runs WHERE status IN ('succeeded','failed','interrupted')",
            ).n >= n,
        );
        const run = db.must(
          "SELECT status FROM agent_runs ORDER BY rowid DESC LIMIT 1",
        );
        assert.equal(
          run.status,
          exhausted && n === 3 ? "interrupted" : "succeeded",
          "step " + n,
        );
      }
      await worker.tick();
      await worker.tick();
      assert.equal(
        db.must(
          "SELECT allowance FROM team_evidence e JOIN bot_task_budgets b ON b.task_key=e.supply",
        ).allowance,
        64000,
      );
      assert.equal(db.must("SELECT COUNT(*) n FROM team_evidence").n, 1);
      assert.equal(
        db.must("SELECT COUNT(*) n FROM agent_runs").n,
        exhausted ? 3 : 4,
      );
      assert.equal(
        db.must("SELECT kind FROM main_messages WHERE origin LIKE 'plan:%'")
          .kind,
        exhausted ? "problem" : "result",
      );
    },
  );
}

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexAdapter } from "../packages/codex-adapter/src/index.ts";
import { readDelivery } from "../packages/codex-adapter/src/delivery.ts";
import type { Context } from "../packages/agent-core/src/index.ts";

test("Codex steers only the identified live turn and verifies the acknowledgement", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ct-steer-"));
  const previous = process.env.PATH;
  const adapter = new CodexAdapter();
  t.after(() => {
    adapter.close();
    process.env.PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "calls");
  writeFileSync(
    join(dir, "codex"),
    `#!${process.execPath}
 const send=p=>console.log(JSON.stringify(p));
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,id,params}=JSON.parse(line);
 if(id===undefined)return;
 if(method==="turn/start")send({id,result:{turn:{id:"now",status:"inProgress"}}});
 else if(method==="turn/steer"){
 require("node:fs").appendFileSync(${JSON.stringify(file)},JSON.stringify(params)+"\\n");
 if(params.clientUserMessageId==="reject")send({id,error:{code:-32602,message:"closed"}});
 else send({id,result:{turnId:params.clientUserMessageId==="bad"?"other":"now"}});
 }else if(method==="model/list")send({id,result:{data:[],nextCursor:null}});
 else send({id,result:{account:{},thread:{id:"thread"},modelProvider:"openai"}});
 });`,
    { mode: 0o700 },
  );
  process.env.PATH = dir + ":" + previous;
  await adapter.start({
    id: "a",
    workspace: dir,
    instruction: "first",
    reference: () => {},
    emit: () => {},
  });
  assert.equal(
    await adapter.steer("a", "thread", "old", "one", "no"),
    "rejected",
  );
  assert.equal(
    await adapter.steer("a", "thread", "now", "one", "second"),
    "accepted",
  );
  assert.equal(
    await adapter.steer("a", "thread", "now", "reject", "no"),
    "rejected",
  );
  await assert.rejects(
    adapter.steer("a", "thread", "now", "bad", "lost"),
    /acknowledgement/,
  );
  const sent = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0], {
    threadId: "thread",
    expectedTurnId: "now",
    clientUserMessageId: "one",
    input: [{ type: "text", text: "second", text_elements: [] }],
  });
});

test("Only a complete envelope for this execution is decoded", () => {
  const value = {
    continuumRun: "this-run",
    message: '{"question":"Example?"}',
    requiredInput: "",
  };
  assert.deepEqual(readDelivery(JSON.stringify(value), "this-run"), {
    message: value.message,
    requiredInput: "",
  });
  for (const body of [
    JSON.stringify(value),
    "null",
    "{}",
    "{incomplete",
    "Plain text",
    JSON.stringify({ ...value, continuumRun: "another" }),
  ])
    assert.equal(readDelivery(body, "unrelated-run"), undefined);
  assert.equal(
    readDelivery(JSON.stringify({ ...value, requiredInput: 2 }), "this-run"),
    undefined,
  );
});

test(
  "Required questions, literal JSON and a pre-start format rejection survive live delivery and replay",
  { timeout: 25000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "ct-worker-delivery-"));
    const previousPath = process.env.PATH;
    const adapter = new CodexAdapter();
    t.after(() => {
      adapter.close();
      process.env.PATH = previousPath;
      rmSync(dir, { recursive: true, force: true });
    });
    const record = join(dir, "turn.json");
    const attempts = join(dir, "attempts");
    const optional = '{"message":"Would you like another example?"}';
    const ask = "Please send one reference.";
    writeFileSync(
      join(dir, "codex"),
      `#!${process.execPath}
const fs=require("node:fs");
const send=p=>console.log(JSON.stringify(p));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {method,id,params}=JSON.parse(line);
  if(id===undefined) return;
  const threadId="fixture", turnId="turn";
  if(method==="turn/start"){
    const schema=params.outputSchema;
    fs.appendFileSync(${JSON.stringify(attempts)},JSON.stringify(!!schema)+"\\n");
    const input=params.input[0].text;
    if(input.startsWith("unsupported") && schema){
      send({id,error:{code:-32602,message:"unknown field outputSchema"}}); return;
    }
    const waiting=input.startsWith("blocked");
    const message=waiting?"I need a source to finish.":${JSON.stringify(optional)};
    const text=schema?JSON.stringify({continuumRun:schema.properties.continuumRun.enum[0],message,requiredInput:waiting?${JSON.stringify(ask)}:""}):"旧接口\\n待补充：需要哪一份？";
    const item={id:"message",type:"agentMessage",phase:"final_answer",text};
    const turn={id:turnId,status:"completed",items:[item]};
    fs.writeFileSync(${JSON.stringify(record)},JSON.stringify(turn));
    send({id,result:{turn:{id:turnId,status:"inProgress"}}});
    send({method:"turn/started",params:{threadId,turn:{id:turnId,status:"inProgress"}}});
    send({method:"item/completed",params:{threadId,turnId,item}});
    send({method:"turn/completed",params:{threadId,turn}});
  }else if(method==="thread/read"){
    send({id,result:{thread:{id:threadId,turns:[JSON.parse(fs.readFileSync(${JSON.stringify(record)},"utf8"))]}}});
  }else if(method==="model/list")send({id,result:{data:[],nextCursor:null}});
  else send({id,result:{account:{},thread:{id:threadId},modelProvider:"openai"}});
});
`,
      { mode: 0o700 },
    );
    process.env.PATH = dir + ":" + previousPath;
    for (const scenario of ["blocked", "complete", "unsupported"]) {
      let finish!: () => void;
      const finished = new Promise<void>((ok) => {
        finish = ok;
      });
      type Event = Parameters<Context["emit"]>[0];
      const events: Event[] = [];
      const ctx: Context = {
        id: scenario,
        workspace: dir,
        instruction: scenario,
        reference: (thread, turn) => {
          ctx.thread = thread;
          if (turn) ctx.turn = turn;
        },
        emit: (e) => {
          events.push(e);
          if (e.type === "run.completed") finish();
        },
      };
      await adapter.start(ctx);
      await finished;
      const message = events.find((e) => e.type === "agent.message")!;
      assert.equal(
        message.title,
        scenario === "blocked"
          ? "I need a source to finish."
          : scenario === "complete"
            ? optional
            : "旧接口\n待补充：需要哪一份？",
      );
      assert.equal(
        message.data?.followup,
        scenario === "blocked"
          ? ask
          : scenario === "unsupported"
            ? "需要哪一份？"
            : undefined,
      );
      assert.equal(
        message.data?.structuredDelivery,
        scenario === "unsupported" ? undefined : true,
      );
      const replay: Event[] = [];
      assert.equal(
        await adapter.reconcile({ ...ctx, emit: (e) => replay.push(e) }),
        "succeeded",
      );
      assert.deepEqual(
        replay.find((e) => e.type === "agent.message"),
        message,
      );
    }
    assert.deepEqual(readFileSync(attempts, "utf8").trim().split("\n"), [
      "true",
      "true",
      "true",
      "false",
    ]);
  },
);

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { uid } from "../apps/api/src/db.ts";
import { progress, timeline } from "../apps/api/src/main-conversation.ts";
import { createServer } from "../apps/api/src/server.ts";

// The provider remembers its final turn independently of whether the client
// received the terminal notification before exiting. Its start count stands
// in for an operation that must not be repeated by recovery.
test("Provider completion and readable delivery are independent, live and after restart", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ct-empty-output-"));
  const path = process.env.PATH;
  process.env.PATH = root + ":" + path;
  t.after(() => {
    process.env.PATH = path;
    rmSync(root, { recursive: true, force: true });
  });
  const scenarioFile = join(root, "scenario.json");
  const starts = join(root, "starts");
  const turnFile = join(root, "turn.json");
  writeFileSync(
    join(root, "codex"),
    `#!${process.execPath}
const fs = require('node:fs');
const send = packet => console.log(JSON.stringify(packet));
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line);
  if(id===undefined) return;
  const threadId='thread',turnId='turn';
  if(method==='turn/start') {
    fs.appendFileSync(${JSON.stringify(starts)}, 'start\\n');
    const {text,question,commentary,earlier,omitFinal,replay}=JSON.parse(fs.readFileSync(${JSON.stringify(scenarioFile)}));
    const items=[];
    if(commentary) items.push({type:'agentMessage',id:'note',phase:'commentary',text:commentary});
    if(earlier) items.push({type:'agentMessage',id:'first-reply',phase:'final_answer',text:earlier});
    if(!omitFinal) items.push({type:'agentMessage',id:'reply',phase:'final_answer',text:JSON.stringify({
      continuumRun:params.outputSchema.properties.continuumRun.enum[0],message:text,requiredInput:question||''})});
    const turn={id:turnId,status:'completed',items:items.flatMap(item=>[item,item])};
    fs.writeFileSync(${JSON.stringify(turnFile)},JSON.stringify(turn));
    send({id,result:{turn:{id:turnId,status:'inProgress'}}});
    send({method:'turn/started',params:{threadId,turn:{id:turnId,status:'inProgress'}}});
    if(!replay) for(const item of turn.items) send({method:'item/completed',params:{threadId,turnId,item}});
    if(!replay) send({method:'turn/completed',params:{threadId,turn}});
  } else if(method==='thread/read') send({id,result:{thread:{id:threadId,turns:[JSON.parse(fs.readFileSync(${JSON.stringify(turnFile)}))]}}});
  else if(method==='model/list')send({id,result:{data:[],nextCursor:null}});
  else send({id,result:{account:{},thread:{id:threadId},modelProvider:'openai'}});
});`,
    { mode: 0o700 },
  );
  const noReply = "本轮已结束，没有可阅读的回复。";
  const cases = [
    { name: "empty", text: "", body: noReply, kind: "problem" },
    {
      name: "legacy placeholder",
      legacy: true,
      text: "",
      body: noReply,
      kind: "problem",
    },
    { name: "whitespace", text: " \r\n\t　", body: noReply, kind: "problem" },
    {
      name: "progress only",
      text: "",
      commentary: "Working on it",
      omitFinal: true,
      body: noReply,
      kind: "problem",
    },
    {
      name: "progress then empty",
      text: "",
      commentary: "Working on it",
      body: noReply,
      kind: "problem",
    },
    {
      name: "question only",
      text: "  ",
      question: "Which region?",
      body: "Which region?",
      kind: "question",
    },
    {
      name: "valid then empty",
      text: "",
      earlier: "A complete report",
      body: "A complete report",
      kind: "result",
    },
    {
      name: "complete",
      text: "  # Report\n\nDone",
      body: "  # Report\n\nDone",
      kind: "result",
    },
    {
      name: "literal text",
      text: "Codex 消息",
      body: "Codex 消息",
      kind: "result",
    },
  ];
  for (const replay of [false, true])
    for (const sample of cases) {
      if (sample.legacy && !replay) continue;
      await t.test(
        sample.name + (replay ? " after restart" : " live"),
        async () => {
          const opts = {
            home: mkdtempSync(join(root, "data-")),
            worker: false,
            seed: false,
          };
          let server = await createServer(opts);
          try {
            writeFileSync(scenarioFile, JSON.stringify({ ...sample, replay }));
            writeFileSync(starts, "");
            const goal = server.s.createCommission(
              "Report execution evidence",
              uid(),
              undefined,
              false,
            );
            const run = await server.s.start(goal.id, uid());
            if (replay) {
              if (sample.legacy)
                server.s.event(run.id, {
                  key: "item/completed:reply",
                  method: "item/completed",
                  type: "agent.message",
                  title: "Codex 消息",
                  data: { structuredDelivery: true, phase: "final_answer" },
                });
              await server.app.close();
              server = await createServer(opts);
            }
            for (let i = 0; i < 100 && !server.s.run(run.id).finished; i++)
              await delay(10);
            assert.equal(server.s.run(run.id).status, "succeeded");
            for (let restart = 0; restart < 2; restart++) {
              const replies = timeline(server.db);
              assert.deepEqual(
                replies.map((m) => [m.kind, m.body]),
                [[sample.kind, sample.body]],
              );
              if (sample.kind === "problem")
                assert.ok(progress(server.db, goal).includes(noReply));
              if (sample.kind === "question")
                assert.equal(
                  server.db.must("SELECT question FROM followup_questions")
                    .question,
                  sample.question,
                );
              assert.equal(
                server.db.must("SELECT count(*) n FROM agent_runs").n,
                1,
              );
              assert.equal(
                server.db.must(
                  "SELECT count(*) n FROM user_messages WHERE status='queued'",
                ).n,
                0,
              );
              if (!restart) {
                await server.app.close();
                server = await createServer(opts);
              }
            }
            assert.equal(readFileSync(starts, "utf8"), "start\n");
          } finally {
            await server.app.close();
          }
        },
      );
    }
});

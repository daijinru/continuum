// Opt-in acceptance through the real interpreter and one real worker.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "../apps/api/src/server.ts";

const root = mkdtempSync(join(tmpdir(), "continuum-investigation-"));
const open = () => createServer({home:join(root, "data"), worker:false, seed:false});
let server = await open();
async function api(path, payload, method = payload ? "POST" : "GET") {
  const res = await server.app.inject({url:"/api/v1" + path, method, payload,
    headers:{"x-continuum-token":server.token}});
  assert.equal(res.statusCode, 200, res.body);
  return res.json().data;
}
async function send(text) {
  await api("/conversation/messages", {key:randomUUID(), text});
  return (await api("/conversation")).at(-1);
}
const marker = randomUUID();
async function project(name, value) {
  const path = join(root, name);
  mkdirSync(path);
  writeFileSync(join(path, "agent.log"), "subagent interrupted, batch " + value + "\n");
  return api("/workspaces", {path, name});
}
try {
  const selected = await project("Harbor", marker);
  const forest = await project("Forest", randomUUID());
  const samples = [
    "分析用户 alpha@example.test 昨天的日志，分析问题：两个子代理被打断",
    "分析用户 beta@example.test 今天的日志，分析问题：两个子代理被打断",
    "查查 gamma@example.test 的运行记录，帮我弄清楚子智能体为什么执行到一半就停了。",
  ];
  for (const [index, text] of samples.entries()) {
    const card = await send(text);
    assert.equal(card.kind, "project");
    assert.equal(card.project, "?");
    await api("/conversation/projects/" + card.id, {kind:"select", workspaceId:selected.id});
    // Keep these three accepted examples out of the final worker dispatch.
    const [goal] = await api("/goals");
    await api("/goals/" + goal.id + "/pause", {});
    const offers = (await api("/conversation")).filter(m => m.origin?.startsWith("project-memory-suggestion:"));
    assert.equal(offers.length, index === 2 ? 1 : 0, JSON.stringify(server.db.all("SELECT subject,cue,selections FROM project_choice_patterns")));
    if (index === 2) {
      assert.equal((await api("/memory")).length, 0);
      await api("/conversation/memory/" + offers[0].id, {apply:true});
      const [rule] = await api("/memory");
      assert.equal(rule.value, selected.id);
      assert.doesNotMatch(rule.subject + rule.cue, /@|alpha|beta|gamma|今天|昨天/u);
      console.log("Learned after three choices:", rule.subject, rule.cue);
    }
  }
  await server.app.close();
  server = await open();
  const suggestion = await send("查 delta@example.test 的日志，看看子代理为何中途停止。");
  assert.equal(suggestion.kind, "project");
  assert.equal(suggestion.project, selected.name);
  const [match] = suggestion.projectMemories;
  const detail = await api("/conversation/project-memory/" + match.id);
  assert.equal(detail.origin, "learned");
  assert.deepEqual(detail.sources.map(s => s.text), samples);
  await api("/conversation/projects/" + suggestion.id, {kind:"cancel"});
  await api("/settings", {memoryMode:"automatic"}, "PATCH");
  for (const unrelated of [
    "排查用户 epsilon@example.test 的日志，看看子代理为什么报权限不足。",
    "请在已有项目中分别排查子代理中断和数据库连接超时这两个独立故障。",
  ]) {
    const card = await send(unrelated);
    assert.equal(card.kind, "project");
    assert.equal(card.project, "?");
    assert.deepEqual(card.projectMemories, []);
    await api("/conversation/projects/" + card.id, {kind:"cancel"});
  }
  assert.equal((await api("/goals")).length, 3);
  const ack = await send("分析 zeta@example.test 的运行记录，排查子代理执行中断。读取本地 agent.log，在答复中给出实际批次号。");
  assert.equal(ack.kind, "ack");
  const goals = await api("/goals");
  assert.equal(goals.length, 4);
  const goal = goals.find(g => g.state !== "paused");
  assert.equal(goal?.workspace_id, selected.id);
  await server.worker.tick();
  const end = Date.now() + 150000;
  let runs;
  do {
    runs = await api("/goals/" + goal.id + "/runs");
    if (runs.some(r => r.finished)) break;
    await delay(500);
  } while (Date.now() < end);
  assert.deepEqual(runs.map(r => r.status), ["succeeded"]);
  assert.equal((await api("/conversation")).filter(m => m.kind === "result" && m.body.includes(marker)).length, 1);
  const [used] = ack.projectMemories;
  assert.equal(used.projectName, selected.name);
  await api("/conversation/project-memory/" + used.id, {workspaceId:forest.id});
  const next = await send("查 eta@example.test 的运行记录，排查子代理为什么中途停止。");
  assert.equal(next.kind, "ack");
  assert.equal(next.projectMemories[0].projectName, forest.name);
  assert.equal((await api("/goals")).find(g => g.id === next.refs[0].id)?.workspace_id, forest.id);
  assert.equal((await api("/goals")).find(g => g.id === goal.id)?.workspace_id, selected.id);
  console.log("Verified three original selections, restart, paraphrase, different and mixed incidents, a real worker result, and routing to the corrected project.");
} finally {
  await server.app.close();
  rmSync(root, {recursive:true, force:true});
}

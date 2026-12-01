import assert from "node:assert/strict";
import test from "node:test";
import { namedContinuationCandidate } from "../apps/api/src/main-model.ts";

const selected = { id: "a", title: "Rotary Catalog", state: "active", addressedByUser: true };
const other = { id: "b", title: "Night Shift, June", state: "active" };
const goals = [selected, other];

test("Only an authored continuation and a different named assignment can override the reply target", () => {
  const clause = "Pick up where the “Night Shift, June” assignment left off.";
  assert.deepEqual(namedContinuationCandidate("Leave “Rotary Catalog” as it is. " + clause, goals),
    { target: other.id, title: other.title, clause });
  const request = "请继续「Night Shift, June」原来的工作。";
  assert.deepEqual(namedContinuationCandidate(request, goals), { target: other.id, title: other.title, clause: request });
  const linked = "继续我回复的这一项。";
  assert.deepEqual(namedContinuationCandidate("引文提到了「Night Shift, June」。" + linked, goals),
    { target: selected.id, title: selected.title, clause: linked, linked: true });
  for (const text of [
    "Continue the one I selected.",
    "请把例句“继续 Night Shift, June”翻成中文。",
    "Do not resume “Night Shift, June”.",
    "如果获得同意，再继续「Night Shift, June」。",
    "Only after my manager replies: resume “Night Shift, June”.",
    "等我确认再去继续「Night Shift, June」。",
    "Where was “Night Shift, June” interrupted?",
  ]) assert.equal(namedContinuationCandidate(text, goals), undefined, text);
});

test("An unlinked, duplicate, ended or merely similar assignment never grants an override", () => {
  const text = "Please continue “Night Shift, June”.";
  for (const catalog of [
    [other],
    [...goals, { ...other, id: "duplicate" }],
    [selected, { ...other, state: "archived" }],
    [selected, { ...other, title: "Night Shift" }],
    [selected, { ...other, title: "Please continue" }],
  ]) assert.equal(namedContinuationCandidate(text, catalog), undefined);
});

test("A complete descriptive resume can use the selected assignment, but an actual title retains its meaning", async () => {
  const { describesSelectedRun, directNamedResume, namedLifecycleRequest } = await import("../apps/api/src/assignment-controls.ts");
  for (const request of ["现在继续这条线路的原委托。","先继续这份盘点的原委托。","请接着办这份校样的原任务。","Please resume this checklist’s original assignment."])
    assert.equal(describesSelectedRun(request,goals),true,request);
  for (const request of ["先别继续这条线路的原委托。","如果继续这条线路的原委托，会怎样？","继续「这条线路的原委托」。","看看这份盘点的原委托","暂停这份盘点的原委托。"])
    assert.equal(describesSelectedRun(request,goals),false,request);
  assert.equal(describesSelectedRun("继续这条线路的原委托。",[...goals,{id:"c",title:"这条线路的原委托"}]),false);
  const catalog = [selected, {id:"b",title:"Harbor",state:"active"}, {id:"c",title:"Harbor Now",state:"active"}];
  const text = "Leave the quoted assignment alone. Resume Harbor Now.";
  const exact = directNamedResume(text,catalog);
  assert.equal(exact?.target,"c");
  assert.equal(exact?.clause,"Resume Harbor Now.");
  assert.equal(directNamedResume(text,catalog.slice(0,2))?.target,"b");
  assert.equal(namedLifecycleRequest("Resume “Harbor Now” now.",catalog)?.name,"Harbor Now");
  for (const request of ["If I approve later, resume Harbor now.","Just explain: “Resume Harbor now.”","Don't resume Harbor now.","Leave the selected assignment alone. Resume Rotary Catalog now.","Resume Harbor now and start the next job."])
    assert.equal(directNamedResume(request,catalog),undefined,request);
  assert.equal(directNamedResume("Resume Harbor now.",[selected,{...catalog[1],state:"archived"}]),undefined);
  assert.equal(directNamedResume("Resume Harbor now.",[selected,catalog[1],{...catalog[1],id:"another"}]),undefined);
});

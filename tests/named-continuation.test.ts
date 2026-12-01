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

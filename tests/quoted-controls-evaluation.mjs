// Opt-in replay with the signed-in interpreter. All inputs are synthetic.
// Only initial commission creation is stubbed; the control message uses the real router.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";
import { post, timeline } from "../apps/api/src/main-conversation.ts";

const cases = [
  ["cancel via quote", "这份撤回，另一份照常。", "archived", "reply"],
  [
    "pause via focus",
    "Pause this assignment. Everything else stays as it is.",
    "paused",
    "focus",
  ],
  ["unmentioned siblings", "其他的保持原样，把这项取消。", "archived", "reply"],
  ["reversed referent", "这份照常，另外那一份撤回。", "active", "reply"],
  [
    "quoted language",
    "请解释“撤回这份委托”的意思，我只是问用法。",
    "active",
    "reply",
  ],
  ["conditional", "如果以后撤回这项，原记录还在吗？", "active", "reply"],
  ["negative", "别撤回这份，也别改其他的。", "active", "focus"],
  ["unbound ambiguity", "那份先撤回。", "active", "none"],
];

for (const [label, text, state, binding] of cases) {
  test("Directed commission control: " + label, async (t) => {
    const home = mkdtempSync(join(tmpdir(), "ct-directed-control-"));
    const server = await createServer({ home, seed: false, worker: false });
    t.after(async () => {
      await server.app.close();
      rmSync(home, { recursive: true, force: true });
    });
    const api = async (path, payload) => {
      const response = await server.app.inject({
        method: payload ? "POST" : "GET",
        url: "/api/v1" + path,
        headers: { "x-continuum-token": server.token },
        payload,
      });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().data;
    };
    const route = server.conversation.route;
    const seeded = [];
    for (const title of ["编校索引", "排印清单", "会务摘要"]) {
      server.conversation.route = async () => [
        {
          type: "work",
          target: "",
          text: title,
          at: "",
          cadence: "once",
          notify: "always",
        },
      ];
      await api("/conversation/messages", { key: randomUUID(), text: title });
      const ack = (await api("/conversation")).at(-1);
      seeded.push({ goal: ack.refs[0].id, ack: ack.id });
    }
    server.conversation.route = route;
    const [target, activeSibling, pausedSibling] = seeded;
    await api("/goals/" + pausedSibling.goal + "/pause", {});
    const payload = {
      key: randomUUID(),
      text,
      ...(binding === "reply"
        ? { replyTo: target.ack }
        : binding === "focus"
          ? { focus: target.goal }
          : {}),
    };
    await api("/conversation/messages", payload);
    await api("/conversation/messages", payload);
    const result = (await api("/conversation")).at(-1).body;
    const goals = await api("/goals");
    assert.equal(goals.length, 3, result);
    assert.equal(goals.find((g) => g.id === target.goal).state, state, result);
    assert.equal(
      goals.find((g) => g.id === activeSibling.goal).state,
      "active",
      result,
    );
    assert.equal(
      goals.find((g) => g.id === pausedSibling.goal).state,
      "paused",
      result,
    );
  });
}

for (const message of [
  "请先告诉我「河谷校样」进展如何，再把「夜班索引」暂停。",
  "Give me the progress of “河谷校样” and then put “夜班索引” on pause.",
  "Pause “夜班索引”. Then tell me where “河谷校样” stands.",
]) {
  test("A read and a pause address their own assignments: " + message, async t => {
    const home = mkdtempSync(join(tmpdir(), "ct-paired-control-"));
    const open = () => createServer({home, seed:false, worker:false});
    let server = await open();
    t.after(async () => {
      await server.app.close();
      rmSync(home, {recursive:true, force:true});
    });
    const [read, paused, quoted] = ["河谷校样", "夜班索引", "旧港盘点"].map(
      title => server.s.createCommission(title, randomUUID(), undefined, false),
    );
    const earlier = post(server.db, "assistant", "status", "旧港盘点的状态。", [quoted.id], "fixture:" + randomUUID());
    const input = {text:message, key:randomUUID(), replyTo:earlier};
    await server.conversation.send(input);
    const receipt = timeline(server.db).at(-1);
    assert.ok(receipt.body.includes(read.title + "：尚无执行记录。"), receipt.body);
    assert.ok(receipt.body.includes(paused.title + "：已暂停新的执行。"), receipt.body);
    assert.ok(!receipt.body.includes(quoted.title), receipt.body);
    await server.app.close();
    server = await open();
    await server.conversation.send(input);
    assert.equal(timeline(server.db).at(-1).id, receipt.id);
    assert.deepEqual([read, paused, quoted].map(g => server.s.goal(g.id).state), ["active", "paused", "active"]);
    assert.equal(server.db.must("SELECT count(*) n FROM agent_runs").n, 0);
  });
}

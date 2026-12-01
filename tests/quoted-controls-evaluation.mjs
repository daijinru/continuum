// Opt-in replay with the signed-in interpreter. All inputs are synthetic.
// Only initial commission creation is stubbed; the control message uses the real router.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";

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

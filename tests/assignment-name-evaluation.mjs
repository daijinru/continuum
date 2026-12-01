// Opt-in live interpretation on synthetic data. No worker runs.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../apps/api/src/server.ts";

const samples = [
  {
    text: "新建一份独立委托，名字叫“松塔索引”。在山茶项目里按从小到大的顺序列出前三个质数，整理成一行。",
    name: "松塔索引",
    instruction: /质数/,
  },
  {
    text: "Create an assignment named “Amber Calendar”. List the four seasons in chronological order as a single line.",
    name: "Amber Calendar",
    instruction: /seasons/i,
  },
  {
    text: "把这项委托命名为“白沙名录”，在已有项目中核对码表的行数。",
    name: "白沙名录",
    instruction: /码表/,
    selectProject: true,
  },
  {
    text: "新建一项独立委托：为一本名叫“落叶”的绘本写两句简介，把简介存到 blurb.txt。",
    subject: "落叶",
    instruction: /blurb\.txt/,
  },
];

for (const sample of samples) {
  test("Main chat preserves the distinction between assignment and subject — " + (sample.name ?? sample.subject), async (t) => {
    const home = await mkdtemp(join(tmpdir(), "ct-named-work-"));
    const open = () => createServer({ home, seed: false, worker: false });
    let server = await open();
    t.after(async () => {
      await server.app.close();
      await rm(home, { recursive: true, force: true });
    });
    async function api(path, body) {
      const response = await server.app.inject({
        method: body ? "POST" : "GET", url: "/api/v1" + path, payload: body,
        headers: { "x-continuum-token": server.token },
      });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().data;
    }
    const dir = join(home, "project");
    await mkdir(dir);
    const project = await api("/workspaces", { name: "山茶项目", path: dir });
    const input = { text: sample.text, key: randomUUID() };
    await api("/conversation/messages", input);
    const message = (await api("/conversation")).at(-1);
    if (sample.selectProject) assert.equal(message.kind, "project", message.body);
    if (message.kind === "project")
      await api("/conversation/projects/" + message.id, { kind: "select", workspaceId: project.id });
    await api("/conversation/messages", input);
    const goals = await api("/goals");
    assert.equal(goals.length, 1);
    const [goal] = goals;
    assert.match(goal.description, sample.instruction);
    if (!sample.name) {
      assert.notEqual(goal.title, sample.subject);
      return;
    }
    assert.equal(goal.title, sample.name);
    const other = server.s.commission("独立的另一项委托", randomUUID());
    await server.app.close();
    server = await open();
    await api("/conversation/messages", { text: "暂停「" + sample.name + "」这项委托。", key: randomUUID() });
    const states = await api("/goals");
    assert.equal(states.find(g => g.id === goal.id).state, "paused");
    assert.equal(states.find(g => g.id === other.id).state, "active");
  });
}

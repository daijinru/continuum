import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "../../apps/api/src/server.ts";
import { original, extended, businessPrompt } from "./catalog.mjs";
import { team } from "./team.mjs";
import { gradeAttempt } from "./attempt.mjs";

const documents = [...original, ...extended].filter((t) => !t.check);

// Exercise the actual named Bot route, with synthetic workspaces only.
// Never invoke the model, ask an LLM for a plan, or execute a submitted file.
async function replay(task, answers = task.expected) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-replay-")));
  const path = join(root, "project");
  const env = process.env;
  const writer = Number(task.id.slice(0, 2)) % 2 ? "codex" : "claude";
  let targets;
  async function open(options) {
    const api = await createServer(options);
    api.conversation.route = async () => {
      throw Error("Unexpected planner call");
    };
    for (const provider of ["codex", "claude"]) {
      api.s.adapters[provider] = {
        close() {},
        async start(c) {
          assert.equal(provider, writer);
          assert.equal(c.workspace, path);
          assert.equal(targets, undefined);
          targets = JSON.parse(
            api.db.one("SELECT baseline FROM delivery_checks")?.baseline ??
              "[]",
          );
          c.selection({ model: "offline", effort: "medium" });
          c.reference(c.id, c.id);
          c.emit({ key: "start", type: "run.started", title: "start" });
          for (const [name, answer] of Object.entries(answers))
            writeFileSync(
              join(path, name),
              typeof answer === "string" ? answer : JSON.stringify(answer),
            );
          c.threadUsage(c.id, {
            input: 1,
            output: 1,
            cachedInput: 0,
            total: 2,
          });
          c.emit({ key: "reply", type: "agent.message", title: "已交付" });
          c.emit({ key: "end", type: "run.completed", title: "done" });
        },
      };
    }
    return api;
  }
  try {
    process.env = { ...env, PATH: root };
    mkdirSync(path);
    for (const [name, text] of Object.entries(task.inputs))
      writeFileSync(join(path, name), text);
    const run = await team(
      {
        home: join(root, "data"),
        path,
        provider: "bot",
        writer,
        prompt: businessPrompt(task),
        timeout: 5000,
      },
      open,
    );
    return { targets, result: gradeAttempt("bot", task, path, run) };
  } finally {
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  }
}

for (const task of documents)
  test(task.id + " checks its named reference files", async () => {
    const { targets, result } = await replay(task);
    assert.equal(result.pass, true, JSON.stringify(result));
    const expected = Object.keys(task.expected);
    assert.deepEqual(targets.map((t) => t.path).sort(), expected.sort());
    assert.deepEqual(
      result.fileChecks,
      expected.map(() => "updated"),
    );
    // Only inbox.txt is named by the user. Its contents cannot name protected inputs.
    const inputs = task.id.startsWith("15-")
      ? ["inbox.txt"]
      : Object.keys(task.inputs);
    assert.deepEqual(
      targets[0].sources.map((s) => s.path).sort(),
      inputs.sort(),
    );
    assert.ok(targets[0].sources.every((s) => s.version && s.digest));
    const id = Number(task.id.slice(0, 2));
    for (const { path, requirement: rule } of targets) {
      if (path.endsWith(".csv")) assert.equal(rule?.kind, "header", path);
      else if (!path.endsWith(".json")) assert.equal(rule?.kind, "text", path);
      else if ([1, 16, 21, 24, 25, 34].includes(id))
        assert.equal(rule?.kind, "report", path);
      else assert.equal(rule?.kind, "array", path);
      if (id === 13) assert.ok(rule.mask, path);
      if (id === 14 && path.endsWith(".md")) {
        assert.ok(rule.pairs?.length, path);
        assert.ok(rule.clauses, path);
      }
      if (!path.endsWith(".json")) continue;
      if (id === 10 || id === 15) {
        assert.equal(rule.name, id === 10 ? "tasks" : "archive");
        assert.equal(rule.exclusive, false);
        assert.ok(rule.itemDigest, path);
      }
      if (id === 4) {
        assert.ok(rule.adjustment?.selection, path);
        assert.ok(rule.adjustment.pack, path);
      }
      if ([2, 4, 5, 6, 7, 8].includes(id)) assert.ok(rule.itemDigest, path);
      if ([2, 4].includes(id)) assert.ok(rule.totals?.length, path);
      if ([4, 5, 7, 35].includes(id)) assert.ok(rule.ascending, path);
      if ([26, 27, 29, 30].includes(id)) assert.ok(rule.coverage, path);
    }
  });

// Keep a valid file syntax and the same successful writer reply. These
// defects have to reach the product receipt as well as the outside grader.
test("shipping receipt accepts extra metadata without relaxing the strict business grader", async () => {
  const task = documents.find((t) => t.id.startsWith("01-"));
  const answer = structuredClone(task.expected);
  answer["result.json"].source = "scan";
  const { result } = await replay(task, answer);
  assert.equal(result.receipt, "result");
  assert.equal(result.artifactPass, false);
});

for (const [id, name, change, reason] of [
  [
    "01",
    "result.json",
    (v) => {
      delete v.delivered;
      return v;
    },
    "missing counter",
  ],
  [
    "01",
    "result.json",
    (v) => {
      v.conflicts = {};
      return v;
    },
    "malformed conflicts",
  ],
  [
    "04",
    "result.json",
    (v) => {
      v.lines[1].balance += 1;
      return v;
    },
  ],
  [
    "04",
    "result.json",
    (v) => {
      const [omitted] = v.lines.splice(2, 1);
      v.totalUnits -= omitted.units;
      return v;
    },
    "omitted purchase with a matching total",
  ],
  [
    "04",
    "result.json",
    (v) => {
      v.lines[0].boxes += 1;
      v.lines[0].units += 5;
      v.totalUnits += 5;
      return v;
    },
    "extra full pack with a matching total",
  ],
  [
    "10",
    "result.json",
    (v) => {
      delete v.tasks[1].finish;
      return v;
    },
  ],
  ["13", "handoff.txt", (v) => v.replace("****", "1234")],
  [
    "14",
    "final.md",
    (v) => v.replace("3. 闭馆前 15 分钟停止入场。\n", ""),
    "omission",
  ],
  [
    "14",
    "final.md",
    (v) => {
      const lines = v.split("\n");
      [lines[3], lines[4]] = [
        lines[4].replace(/^4/, "3"),
        lines[3].replace(/^3/, "4"),
      ];
      return lines.join("\n");
    },
  ],
  [
    "15",
    "result.json",
    (v) => {
      v.archive[1].version = 10;
      return v;
    },
  ],
  [
    "16",
    "result.json",
    (v) => {
      delete v.waiting;
      return v;
    },
    "omitted list",
  ],
  [
    "16",
    "result.json",
    (v) => {
      v.remaining = String(v.remaining);
      return v;
    },
    "string instead of integer",
  ],
  [
    "16",
    "result.json",
    (v) => {
      v.admitted[0] = 123;
      return v;
    },
    "number instead of string",
  ],
  [
    "21",
    "settlement.json",
    (v) => {
      delete v.totalPayable;
      return v;
    },
  ],
  [
    "26",
    "findings.json",
    (v) => {
      v.stores[1] = v.stores[0];
      return v;
    },
  ],
  ["31", "stock.csv", (v) => v.replace("lot,left", "left,lot")],
])
  test(
    id +
      " rejects a well-formed but incorrect " +
      name +
      (reason ? " (" + reason + ")" : ""),
    async () => {
      const task = documents.find((t) => t.id.startsWith(id + "-"));
      const answers = structuredClone(task.expected);
      answers[name] = change(answers[name]);
      const { targets, result } = await replay(task, answers);
      assert.equal(result.status, "completed");
      assert.equal(result.artifactPass, false);
      assert.equal(result.receipt, "problem");
      assert.deepEqual(
        result.fileChecks,
        targets.map((t) => (t.path === name ? "broken" : "updated")),
      );
    },
  );

test("subset and custom layout requests cannot pin a complete clause set", async () => {
  const source = documents.find((t) => t.id.startsWith("14-"));
  for (const request of [
    source.request.replace("交付 final.md", "仅列部分条款。交付 final.md"),
    source.request.replace("1. 条款正文", "第1条 条款正文"),
    source.request.replace("未改动文字及标点保持不变", "未改动文字可适当润色"),
  ]) {
    const { targets } = await replay({ ...source, request });
    const doc = targets.find((t) => t.path === "final.md");
    assert.ok(doc);
    assert.equal(doc.requirement?.clauses, undefined);
  }
});

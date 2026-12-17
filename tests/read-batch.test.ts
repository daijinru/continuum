import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { BatchReader } from "../packages/codex-adapter/src/read-batch.ts";
import type { Observation, Context } from "../packages/agent-core/src/index.ts";

function setup(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ct-read-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reader = new BatchReader();
  const events: Observation[] = [];
  const ctx: Context = {
    id: "test",
    workspace: dir,
    instruction: "",
    reference() {},
    emit: (e) => events.push(e),
  };
  let count = 0;
  async function run(id: string, slices: unknown[], refresh = false) {
    return reader.read(
      {
        async call(method, args) {
          count++;
          assert.equal(method, "command/exec");
          if (!args || !("command" in args) || !("sandboxPolicy" in args))
            throw Error();
          assert.deepEqual(args.sandboxPolicy, {
            type: "readOnly",
            networkAccess: false,
          });
          assert.equal(args.cwd, dir);
          const [bin, ...argv] = args.command as string[];
          assert.equal(bin, process.execPath);
          return {
            exitCode: 0,
            stdout: execFileSync(bin, argv, { cwd: dir, encoding: "utf8" }),
          };
        },
      },
      ctx,
      id,
      { slices, refresh },
    );
  }
  const read = async (id: string, slices: unknown[], refresh = false) =>
    (await run(id, slices, refresh)).contentItems[0].text;
  return { dir, reader, ctx, events, read, run, calls: () => count };
}

test("one read-only command merges overlapping ranges and literal context from multiple files without logging text", async (t) => {
  const f = setup(t);
  writeFileSync(
    join(f.dir, "a.txt"),
    "private one\nprivate two\nthird\npassword=never-share\nlast",
  );
  writeFileSync(join(f.dir, "two words"), "a\nb\n$(echo untrusted)\nd\ne");
  const text = await f.read("a", [
    { path: "a.txt", start: 1, end: 2 },
    { path: "./a.txt", start: 2, end: 4 },
    { path: "two words", find: ["$(echo untrusted)"], around: 1 },
  ]);
  assert.equal(f.calls(), 1);
  assert.equal(text.match(/private two/g)?.length, 1);
  assert.match(
    text,
    /1:private one.*3:third.*已隐藏.*2:b.*3:\$\(echo untrusted\).*4:d/s,
  );
  assert.doesNotMatch(text, /last|5:e|never-share/);
  assert.doesNotMatch(
    JSON.stringify(f.events),
    /private|a.txt|untrusted|never-share/,
  );
  assert.equal(f.events[0].data?.files, 2);
  assert.equal(f.events[0].data?.slices, 3);
});

test("repeat compression re-reads disk, respects refresh, edits and compaction, and never suppresses a clipped result", async (t) => {
  const f = setup(t),
    file = join(f.dir, "a");
  const slices = [{ path: "a" }];
  writeFileSync(file, "old");
  assert.match(await f.read("a", slices), /1:old/);
  assert.match(await f.read("b", slices), /unchanged/);
  assert.match(await f.read("c", slices, true), /1:old/);
  f.reader.reset();
  assert.match(await f.read("d", slices), /1:old/);
  writeFileSync(file, "new");
  assert.match(await f.read("e", slices), /1:new/);
  writeFileSync(file, "line\n".repeat(5000));
  for (const key of ["f", "g"])
    assert.match(await f.read(key, slices), /1:line.*truncated/s);
  assert.equal(f.calls(), 7);
});

test("batch reads reject escaped paths, links, private files, malformed ranges, replay and withdrawals", async (t) => {
  const f = setup(t);
  for (const path of [
    "../outside",
    "safe/../../file",
    ".git/config",
    "/etc/hosts",
    "C:/home",
    ".env",
    "a\0b",
  ])
    assert.equal((await f.run("bad", [{ path }])).success, false);
  assert.equal(
    (await f.run("range", [{ path: "a", start: 9, end: 2 }])).success,
    false,
  );
  assert.equal(
    (await f.run("large", Array(9).fill({ path: "a" }))).success,
    false,
  );
  assert.equal(f.calls(), 0);
  writeFileSync(join(f.dir, "target"), "secret content");
  symlinkSync("target", join(f.dir, "link"));
  writeFileSync(
    join(f.dir, "key"),
    "-----BEGIN PRIVATE KEY-----\nsecret content",
  );
  assert.doesNotMatch(
    await f.read("denied", [{ path: "link" }, { path: "key", start: 2 }]),
    /secret content/,
  );
  assert.equal((await f.run("denied", [{ path: "target" }])).success, false);
  f.ctx.withdrawalRequested = () => true;
  assert.equal((await f.run("late", [{ path: "target" }])).success, false);
  assert.equal(f.calls(), 1);
});

test("large early ranges cannot crowd out later anchors and omissions remain visible", async (t) => {
  const f = setup(t);
  const path = "long.txt";
  writeFileSync(
    join(f.dir, path),
    ["x".repeat(4400), ...Array(80).fill("y".repeat(100)), "final match"].join(
      "\n",
    ),
  );
  const text = await f.read("ranges", [
    { path, start: 1, end: 80 },
    { path, find: ["final match"] },
  ]);
  assert.match(text, /82:final match/);
  assert.match(text, /truncated.*Missing anchors: 1/);
  assert.equal(f.events[0].data?.clipped, 1);
});

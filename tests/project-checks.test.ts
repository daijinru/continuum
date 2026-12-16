import test, { type TestContext } from "node:test";
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import {
  ProjectChecks,
  isTestCommand,
} from "../packages/codex-adapter/src/check.ts";
import type { Observation } from "../packages/agent-core/src/index.ts";

const policy = {
  type: "workspaceWrite" as const,

  networkAccess: false,
  excludeTmpdirEnvVar: true,
  excludeSlashTmp: true,
};
function setup(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-check-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sandboxPolicy = { ...policy, writableRoots: [root] };
  let scratch = "";
  const events: Observation[] = [];
  const methods: string[] = [];
  let resolve!: (value: { exitCode: number }) => void,
    reject!: (error: Error) => void;
  const promise = new Promise<{ exitCode: number }>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  let pid = "";
  const checks = new ProjectChecks(
    {
      async call(method, params) {
        methods.push(method);
        if (method === "command/exec") {
          assert.ok(
            params &&
              "processId" in params &&
              "env" in params &&
              params.env?.TMPDIR,
          );
          scratch = params.env.TMPDIR;
          assert.equal(dirname(scratch), root);
          writeFileSync(join(scratch, "probe"), "cache");
          assert.deepEqual(params, {
            processId: params.processId,
            command: ["pnpm", "test"],
            cwd: root,
            sandboxPolicy,
            streamStdoutStderr: true,
            disableOutputCap: true,
            timeoutMs: 600000,
            env: { CI: "1", TMPDIR: scratch, TEMP: scratch, TMP: scratch },
          });
          pid = params.processId!;
          return promise;
        }
        assert.deepEqual(params, { processId: pid });
      },
    },
    {
      workspace: root,
      id: "r",
      instruction: "",
      reference() {},
      emit: (e) => events.push(e),
    },
    sandboxPolicy,
  );
  const output = (text: string, processId = pid) =>
    checks.output({
      processId,
      stream: "stdout",
      deltaBase64: Buffer.from(text).toString("base64"),
      capReached: false,
    });
  const run = () => checks.run("one", { argv: ["pnpm", "test"] });
  return {
    root,
    scratch: () => scratch,
    checks,
    events,
    methods,
    resolve,
    reject,
    run,
    output,
  };
}

test("one sandboxed check waits without polling, passes only exit zero and retains a bounded diagnostic tail", async (t) => {
  for (const exitCode of [0, 1, 124]) {
    const f = setup(t);
    const pending = f.run();
    assert.equal((await f.run()).success, false);
    f.output("x".repeat(40000) + "\npassword=do-not-store\nsummary");
    if (exitCode === 1) f.output(" EPERM: operation not permitted");
    f.output("other-process", "wrong");
    f.resolve({ exitCode });
    const result = await pending;
    assert.equal(existsSync(f.scratch()), false);
    assert.equal(result.success, exitCode === 0);
    const text = result.contentItems[0].text;
    assert.ok(text.length < 2200);
    assert.match(text, /truncated.*\n.*summary/s);
    assert.doesNotMatch(text, /do-not-store|other-process/);
    if (exitCode === 124) assert.match(text, /超时/);
    assert.equal(f.events[1].data?.exitCode, exitCode);
    assert.equal(f.events[1].data?.blocked, exitCode === 1);
    assert.equal(f.events[1].data?.checkType, "test");
    assert.doesNotMatch(JSON.stringify(f.events), /summary|do-not-store/);
    assert.equal((await f.run()).success, false);
    assert.deepEqual(f.methods, ["command/exec"]);
  }
});

test("cancellation targets the running process, a late zero or transport loss is never success", async (t) => {
  const f = setup(t);
  assert.equal(
    (await f.checks.run("invalid", { argv: "pnpm test" })).success,
    false,
  );
  const pending = f.run();
  await f.checks.cancel();
  f.resolve({ exitCode: 0 });
  assert.equal((await pending).success, false);
  assert.deepEqual(f.methods, ["command/exec", "command/exec/terminate"]);
  const lost = setup(t);
  const p = lost.run();
  lost.reject(Error("connection lost"));
  assert.equal((await p).success, false);
  assert.equal(existsSync(f.scratch()), false);
  assert.equal(existsSync(lost.scratch()), false);
  assert.equal(lost.events[1].data?.passed, false);
});

test("a replaced temporary directory is never followed or removed", async (t) => {
  const f = setup(t);
  const pending = f.run();
  const scratch = f.scratch();
  assert.equal(dirname(scratch), f.root);
  renameSync(scratch, join(f.root, "kept"));
  symlinkSync(join(f.root, "kept"), scratch, "dir");
  f.resolve({ exitCode: 0 });
  const result = await pending;
  assert.equal(existsSync(join(scratch, "probe")), true);
  assert.match(result.contentItems[0].text, /临时目录/);
});

test("only a test invocation can supply managed test evidence", () => {
  for (const argv of [
    ["pnpm", "run", "test:client"],
    ["node", "--test"],
    ["pnpm", "exec", "vitest", "run"],
    ["go", "test", "./..."],
  ])
    assert.ok(isTestCommand(argv));
  for (const argv of [
    ["echo", "test"],
    ["pnpm", "lint", "foo.test.ts"],
    ["vitest", "--help"],
    ["pnpm", "build"],
  ])
    assert.ok(!isTestCommand(argv));
});

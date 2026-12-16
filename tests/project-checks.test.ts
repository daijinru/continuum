import test from "node:test";
import assert from "node:assert/strict";
import { ProjectChecks } from "../packages/codex-adapter/src/check.ts";
import type { Observation } from "../packages/agent-core/src/index.ts";

const policy = {
  type: "workspaceWrite" as const,
  writableRoots: ["/repo"],
  networkAccess: false,
  excludeTmpdirEnvVar: true,
  excludeSlashTmp: true,
};
function setup() {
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
          assert.ok(params && "processId" in params);
          assert.deepEqual(params, {
            processId: params.processId,
            command: ["pnpm", "test"],
            cwd: "/repo",
            sandboxPolicy: policy,
            streamStdoutStderr: true,
            disableOutputCap: true,
            timeoutMs: 600000,
            env: { CI: "1", TMPDIR: "/repo", TEMP: "/repo", TMP: "/repo" },
          });
          pid = params.processId!;
          return promise;
        }
        assert.deepEqual(params, { processId: pid });
      },
    },
    {
      workspace: "/repo",
      id: "r",
      instruction: "",
      reference() {},
      emit: (e) => events.push(e),
    },
    policy,
  );
  const output = (text: string, processId = pid) =>
    checks.output({
      processId,
      stream: "stdout",
      deltaBase64: Buffer.from(text).toString("base64"),
      capReached: false,
    });
  const run = () => checks.run("one", { argv: ["pnpm", "test"] });
  return { checks, events, methods, resolve, reject, run, output };
}

test("one sandboxed check waits without polling, passes only exit zero and retains a bounded diagnostic tail", async () => {
  for (const exitCode of [0, 1, 124]) {
    const f = setup();
    const pending = f.run();
    assert.equal((await f.run()).success, false);
    f.output("x".repeat(40000) + "\npassword=do-not-store\nsummary");
    f.output("other-process", "wrong");
    f.resolve({ exitCode });
    const result = await pending;
    assert.equal(result.success, exitCode === 0);
    const text = result.contentItems[0].text;
    assert.ok(text.length < 2200);
    assert.match(text, /truncated.*\n.*summary/s);
    assert.doesNotMatch(text, /do-not-store|other-process/);
    if (exitCode === 124) assert.match(text, /超时/);
    assert.equal(f.events[1].data?.exitCode, exitCode);
    assert.doesNotMatch(JSON.stringify(f.events), /summary|do-not-store/);
    assert.equal((await f.run()).success, false);
    assert.deepEqual(f.methods, ["command/exec"]);
  }
});

test("cancellation targets the running process, a late zero or transport loss is never success", async () => {
  const f = setup();
  assert.equal(
    (await f.checks.run("invalid", { argv: "pnpm test" })).success,
    false,
  );
  const pending = f.run();
  await f.checks.cancel();
  f.resolve({ exitCode: 0 });
  assert.equal((await pending).success, false);
  assert.deepEqual(f.methods, ["command/exec", "command/exec/terminate"]);
  const lost = setup();
  const p = lost.run();
  lost.reject(Error("connection lost"));
  assert.equal((await p).success, false);
  assert.equal(lost.events[1].data?.passed, false);
});

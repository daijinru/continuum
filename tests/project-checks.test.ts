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
  checkKind,
} from "../packages/codex-adapter/src/check.ts";
import type { Observation } from "../packages/agent-core/src/index.ts";

const policy = {
  type: "workspaceWrite" as const,

  networkAccess: false,
  excludeTmpdirEnvVar: true,
  excludeSlashTmp: true,
};
function setup(t: TestContext, checkProgress?: () => "current" | "failed", second?: string[]) {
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
          assert.equal(dirname(scratch), realpathSync(tmpdir()));
          writeFileSync(join(scratch, "probe"), "cache");
          assert.deepEqual(params, {
            processId: params.processId,
            command: second && methods.length === 2 ? second : ["pnpm", "test"],
            cwd: root,
            sandboxPolicy: { ...sandboxPolicy, writableRoots: [root, scratch] },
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
      checkProgress,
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
  await Promise.all([f.checks.cancel(), f.checks.cancel()]);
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
  assert.deepEqual(lost.methods, ["command/exec", "command/exec/terminate"]);
});

test("a replaced temporary directory is never followed or removed", async (t) => {
  const f = setup(t);
  const pending = f.run();
  const scratch = f.scratch();
  assert.equal(dirname(scratch), realpathSync(tmpdir()));
  t.after(() => rmSync(scratch, { force: true }));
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

test("only the post-turn check can use an owner's exact test environment", async (t) => {
  for (const mode of ["sandbox", "desktop", "revoked", "changed", "cancel"]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-trusted-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const sandbox = { ...policy, writableRoots: [root] };
    const events: Observation[] = [];
    const argv = ["pnpm", "test", "two words"];
    const calls: any[] = [];
    const checks = new ProjectChecks(
      {
        async call(method, params) {
          calls.push({ method, params });
          return { exitCode: 0 };
        },
      },
      {
        id: "run",
        workspace: root,
        instruction: "",
        reference() {},
        emit: (e) => events.push(e),
        requiredTest: {
          id: "check",
          command: JSON.stringify(argv),
          authorize(path) {
            assert.equal(path, root);
            return mode === "revoked"
              ? undefined
              : {
                  argv: mode === "changed" ? [...argv, "extra"] : argv,
                  desktop: mode === "desktop",
                };
          },
        },
      },
      sandbox,
    );
    await checks.run("model", { argv, desktop: true });
    assert.deepEqual(calls[0].params.sandboxPolicy, {
      ...sandbox,
      writableRoots: [root, calls[0].params.env.TMPDIR],
    });
    assert.equal(events.at(-1)?.data?.requiredId, undefined);
    const pending = checks.finishTest();
    if (mode === "cancel") await checks.cancel();
    await pending;
    await checks.finishTest();
    const data = events.at(-1)?.data;
    assert.equal(data?.requiredId, "check");
    if (["revoked", "changed"].includes(mode)) {
      assert.equal(calls.length, 1);
      assert.equal(data?.blocked, true);
      continue;
    }
    const p = calls[1].params;
    assert.deepEqual(p.command, argv);
    assert.equal(p.cwd, root);
    assert.equal(dirname(p.env.TMPDIR), realpathSync(tmpdir()));
    assert.equal(existsSync(p.env.TMPDIR), false);
    assert.deepEqual(
      p.sandboxPolicy,
      mode === "desktop"
        ? { type: "dangerFullAccess" }
        : { ...sandbox, writableRoots: [root, p.env.TMPDIR] },
    );
    assert.equal(data?.passed, mode !== "cancel");
    assert.equal(calls.length, mode === "cancel" ? 3 : 2);
    if (mode === "cancel")
      assert.equal(calls[2].method, "command/exec/terminate");
  }
});

test("desktop confirmation is bound to one unused grant, directory and exact argument vector", async (t) => {
  if (process.platform === "win32") return;
  const { Store, uid } = await import("../apps/api/src/db.ts");
  const { desktopReceipt, receiptPath } = await import(
    "../apps/api/src/desktop-test.ts"
  );
  const { setProjectCheck } = await import("../apps/api/src/project-checks.ts");
  const { spawnSync } = await import("node:child_process");
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ct-confirm-")));
  const path = realpathSync(mkdtempSync(join(tmpdir(), "ct-client-")));
  const db = new Store(home);
  t.after(() => {
    db.close();
    for (const dir of [home, path])
      rmSync(dir, { recursive: true, force: true });
  });
  const project = db.workspace(path);
  const argv = ["pnpm", "test", "two words"];
  const register = () =>
    setProjectCheck(db, project.id, { argv, desktop: true, once: true }).id!;
  assert.throws(() =>
    setProjectCheck(db, project.id, { argv, desktop: true, once: false }),
  );
  assert.throws(() =>
    setProjectCheck(db, project.id, {
      argv: ["sh", "-c", "pnpm test"],
      once: true,
    }),
  );
  const id = register();
  const approve = (args: string[]) =>
    spawnSync(process.execPath, [
      "scripts/authorize-desktop-test.ts",
      "--trust-local-code",
      home,
      path,
      "--",
      ...args,
    ]);
  assert.notEqual(approve([...argv, "extra"]).status, 0);
  assert.equal(existsSync(receiptPath(home, id)), false);
  const ok = approve(argv);
  assert.equal(ok.status, 0, ok.stderr.toString());
  const raw = JSON.stringify(argv);
  assert.equal(desktopReceipt(home, id, path, raw), true);
  assert.equal(desktopReceipt(home, id, home, raw), false);
  assert.equal(desktopReceipt(home, id, path, raw + " "), false);
  assert.equal(desktopReceipt(home, uid(), path, raw), false);
  setProjectCheck(db, project.id, { revoke: id });
  assert.equal(existsSync(receiptPath(home, id)), false);
  const next = register();
  assert.equal(desktopReceipt(home, next, path, raw), false);
  const single = spawnSync(process.execPath, [
    "scripts/authorize-desktop-test.ts",
    "--single-run",
    "--trust-local-code",
    home,
    path,
    "--",
    ...argv,
  ]);
  assert.equal(single.status, 0, single.stderr.toString());
  const { projectGrant } = await import("../apps/api/src/project-checks.ts");
  const grant = projectGrant(db, next, project.id);
  assert.ok(grant.authorize(path));
  assert.ok(grant.authorize(path, true));
  assert.equal(existsSync(receiptPath(home, next)), false);
  assert.equal(grant.authorize(path, true), undefined);
});

test("permission failures suppress identical attempts and temporary-directory wrappers within this turn", async (t) => {
  const f = setup(t);
  const run = f.run();
  f.output("EPERM: operation not permitted");
  f.resolve({ exitCode: 1 });
  assert.equal((await run).success, false);
  for (const [i, argv] of [
    ["pnpm", "test"],
    ["env", "TMPDIR=/tmp", "pnpm", "test"],
  ].entries()) {
    const reply = await f.checks.run("again" + i, { argv });
    assert.equal(reply.success, false);
    assert.match(reply.contentItems[0].text, /本轮不再启动/);
  }
  assert.equal(f.methods.length, 1);
});

test("project checks distinguish sandbox validations from tests and unknown commands", () => {
  for (const argv of [
    ["pnpm", "run", "build:client"],
    ["pnpm", "exec", "tsc", "--noEmit"],
    ["npm", "run", "lint"],
    ["cargo", "check"],
    ["pnpm", "typecheck"],
  ])
    assert.equal(checkKind(argv), "validation");
  for (const argv of [
    ["pnpm", "lint", "--fix"],
    ["sh", "-c", "pnpm build"],
    ["git", "push"],
    ["tsc"],
    ["echo", "lint"],
  ])
    assert.equal(checkKind(argv), "other");
});

test("a busy port blocks just that check and independent commands keep their own scratch space", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-build-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dirs: string[] = [];
  const events: Observation[] = [];
  const checks: ProjectChecks = new ProjectChecks(
    {
      async call(_method, p: any) {
        dirs.push(p.env.TMPDIR);
        assert.deepEqual(p.sandboxPolicy, {
          ...policy,
          writableRoots: [root, p.env.TMPDIR],
        });
        if (dirs.length === 1)
          checks.output({
            processId: p.processId,
            stream: "stderr",
            capReached: false,
            deltaBase64: Buffer.from("listen EADDRINUSE").toString("base64"),
          });
        return { exitCode: dirs.length === 1 ? 1 : 0 };
      },
    },
    {
      workspace: root,
      id: "build",
      instruction: "",
      reference() {},
      emit: (e) => events.push(e),
    },
    { ...policy, writableRoots: [root] },
  );
  const args = { argv: ["pnpm", "run", "build"] };
  assert.equal((await checks.run("first", args)).success, false);
  assert.equal(events.at(-1)?.data?.blocked, true);
  assert.equal(events.at(-1)?.data?.checkType, "validation");
  assert.equal((await checks.run("again", args)).success, false);
  assert.equal(
    (await checks.run("other", { argv: ["pnpm", "test"] })).success,
    true,
  );
  assert.equal(new Set(dirs).size, 2);
  for (const dir of dirs) assert.equal(existsSync(dir), false);
});

test("a suite directory in the Vitest config slot does not start a process or create a failed receipt", async (t) => {
  const f = setup(t);
  const result = await f.checks.run("bad", {
    argv: ["pnpm", "exec", "vitest", "run", "--config", "."],
  });
  assert.equal(result.success, false);
  assert.match(result.contentItems[0].text, /配置文件/);
  assert.equal(f.methods.length, 0);
  assert.deepEqual(f.events, []);
  const good = f.run();
  f.resolve({ exitCode: 0 });
  assert.equal((await good).success, true);
});

test("sandbox failure receipts keep one masked diagnostic for repair",async t=>{
  const f=setup(t);
  const result=f.run();
  f.output("private trace\nsrc/file.ts:42 error TS2339 password=hunter2\nother output");
  f.resolve({exitCode:1});
  await result;
  assert.match(String(f.events.at(-1)?.data?.failure),/file.ts:42 error TS2339/);
  assert.doesNotMatch(JSON.stringify(f.events),/hunter2|private trace|other output/);
});

test("baseline runs once before development, never consumes desktop permission or replaces acceptance", async (t) => {
  for (const desktop of [false, true]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-base-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const events: Observation[] = [];
    const argv = ["pnpm", "exec", "vitest", "run"];
    const launches: boolean[] = [];
    const checks: ProjectChecks = new ProjectChecks(
      {
        async call(_method, params) {
          assert.ok(params && "processId" in params);
          checks.output({
            processId: params.processId!,
            stream: "stdout",
            capReached: false,
            deltaBase64: Buffer.from(
              " FAIL  src/a.test.ts > old case\nAssertionError: expected false to be true\n Tests  1 failed | 3 passed (4)\n",
            ).toString("base64"),
          });
          return { exitCode: 1 };
        },
      },
      {
        id: "test",
        workspace: root,
        reference() {},
        instruction: "",
        emit: (e) => events.push(e),
        requiredTest: {
          id: "preset",
          desktop,
          command: JSON.stringify(argv),
          authorize(_path, launch) {
            launches.push(!!launch);
            return { argv, desktop };
          },
        },
      },
      { ...policy, writableRoots: [root] },
    );
    await checks.baseline();
    await checks.baseline();
    assert.deepEqual(launches, desktop ? [] : [false]);
    assert.ok(!events.some((e) => e.data?.managedCheck));
    await checks.finishTest();
    assert.deepEqual(launches, desktop ? [true] : [false, true]);
    const receipt = events.at(-1)!;
    assert.equal(receipt.data?.passed, false);
    assert.equal(receipt.data?.requiredId, "preset");
    if (!desktop) {
      const baseline = events.find((e) => e.data?.baselineCheck);
      assert.ok(baseline?.data?.assertionHash);
      assert.deepEqual(
        baseline.data.assertionHash,
        receipt.data?.assertionHash,
      );
    }
  }
});

test("a focused desktop Vitest grant preserves its filter and rejects an empty green run",async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"ct-focused-")));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const argv=["pnpm","exec","vitest","run","editor.test.ts","-t","draft Escape"];
  for(const log of ["Tests  2 passed | 4 skipped (6)","Tests  6 skipped (6)","No test files found","Tests  0 passed (0)"]){
    const events:Observation[]=[];
    const commands:unknown[]=[];
    const checks:ProjectChecks=new ProjectChecks({async call(_method,p){
      assert.ok(p && "processId" in p && "command" in p);
      commands.push(p.command);
      checks.output({processId:p.processId!,stream:"stdout",capReached:false,
        deltaBase64:Buffer.from(log).toString("base64")});
      return {exitCode:0};
    }},{id:"test",workspace:root,reference(){},instruction:"",emit:e=>events.push(e),
      requiredTest:{id:"focus",desktop:true,command:JSON.stringify(argv),authorize:()=>({argv,desktop:true})}
    },{...policy,writableRoots:[root]});
    await checks.finishTest();
    assert.deepEqual(commands,[argv]);
    const receipt=events.at(-1)!;
    assert.equal(receipt.data?.passed,log.startsWith("Tests  2"));
    assert.match(receipt.title,/定向/);
    if(!receipt.data?.passed)assert.match(receipt.title,/未确认/);
  }
});

test("a developer batch runs sequentially in the sandbox and retains each result including earlier failures", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ct-group-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const events: Observation[] = [];
  const commands: string[][] = [];
  const checks: ProjectChecks = new ProjectChecks({
    async call(method, p) {
      assert.equal(method, "command/exec");
      assert.ok(p && "processId" in p && "command" in p);
      assert.equal(p.sandboxPolicy?.type, "workspaceWrite");
      assert.equal(events.filter(e => e.data?.managedCheck).length, commands.length);
      commands.push(p.command);
      const log = commands.length === 1
        ? " FAIL  editor.test.ts > keeps cursor\nAssertionError: expected 38 to be 29\n" + "noise ".repeat(500) + "\n Tests  1 failed | 2 passed (3)"
        : "Tests  27 passed (27)\n" + "timing ".repeat(120);
      checks.output({ processId: p.processId!, stream: "stdout", capReached: false,
        deltaBase64: Buffer.from(log).toString("base64") });
      return { exitCode: commands.length === 1 ? 1 : 0 };
    }
  }, { id: "group", workspace: root, reference() {}, instruction: "", emit: e => events.push(e),
    checkComparison(checkId) {
      const receipt = events.at(-1)?.data;
      assert.equal(receipt?.checkId, checkId);
      assert.equal(receipt?.exitCode, 1);
      return "开工前已有相同断言失败 · 1 项失败，通过 2 → 2";
    } },
  { ...policy, writableRoots: [root] });
  const args = { argv: ["pnpm","test"], also: [["pnpm","test","editor"]], desktop: true };
  const result = await checks.run("one", args);
  assert.deepEqual(commands, [args.argv, ...args.also]);
  assert.deepEqual(events.filter(e=>e.data?.checkStarted).map(e=>e.data?.batchIndex),[1,2]);
  assert.equal(result.success, false);
  const summary = result.contentItems[0].text;
  assert.match(summary, /1\/2.*exitCode=1.*expected 38 to be 29.*2\/2.*27 项通过.*exitCode=0/s);
  assert.match(summary, /开工前已有相同断言失败/);
  assert.ok(summary.length < 1000);
  const receipts = events.filter(e => e.data?.managedCheck);
  assert.deepEqual(receipts.map(e => e.data?.passed), [false,true]);
  assert.ok(receipts[0].data?.assertionHash);
  assert.ok(receipts.every(e => !e.data?.requiredId));
  await checks.run("one", args);
  assert.equal(commands.length, 2);
});

test("invalid batches start nothing and cancellation prevents queued checks", async t => {
  const f = setup(t);
  const argv = ["pnpm", "test"];
  for (const [i, also] of [null, [argv, []], Array(4).fill(argv), ["shell"]].entries())
    assert.equal((await f.checks.run(String(i), {argv, also})).success, false);
  assert.deepEqual(f.methods, []);
  const duplicate = await f.checks.run("duplicate", {argv, also:[[...argv]]});
  assert.match(duplicate.contentItems[0].text,/Repeated command/);
  assert.deepEqual(f.methods, []);
  const batch = f.checks.run("group", {argv, also:[["pnpm","lint"]]});
  await f.checks.cancel();
  f.resolve({ exitCode: 0 });
  const result = await batch;
  assert.equal(result.success, false);
  assert.match(result.contentItems[0].text, /2\/2.*No new process/);
  assert.deepEqual(f.methods, ["command/exec","command/exec/terminate"]);
});

test("a successful single check returns counts once without repeating the log",async t=>{
  const f=setup(t);
  const pending=f.run();
  f.output("long output from a passing suite\nTests  7 passed | 2 skipped (9)\n");
  f.resolve({exitCode:0});
  const text=(await pending).contentItems[0].text;
  assert.match(text,/7 项通过，2 项跳过.*\nexitCode=0/);
  assert.doesNotMatch(text,/long output|Tests/);
  assert.equal(f.events[1].data?.passed,true);
});

test("one post-batch hand-in suggestion, never on a failed or denied check",async t=>{
  let calls=0;
  const second = ["pnpm","lint"];
  const f=setup(t,()=>{ calls++; return "current"; },second);
  const argv=["pnpm","test"];
  const pending=f.checks.run("batch",{argv,also:[second]});
  f.resolve({exitCode:0});
  const result=await pending;
  assert.equal(calls,1);
  assert.equal(result.success,true);
  assert.match(result.contentItems[0].text,/2\/2.*exitCode=0.*直接交卷/s);
  assert.doesNotMatch((await f.checks.run("again",{argv})).contentItems[0].text,/直接交卷/);
  assert.equal(f.events.filter(e=>e.key.startsWith("progress:")).length,1);
  const failed=setup(t,()=>"current");
  const red=failed.run();
  failed.resolve({exitCode:1});
  assert.doesNotMatch((await red).contentItems[0].text,/直接交卷/);
});

test("diagnostics are explicit before launch and cannot include a test or saved check",async t=>{
  const {root}=setup(t);
  const events:Observation[]=[];
  const argv=["probe","--config"];
  const checks=new ProjectChecks({async call(){return {exitCode:1};}},
    {id:"probe",workspace:root,reference(){},instruction:"",emit:e=>events.push(e),
      requiredTest:{id:"saved",command:JSON.stringify(["custom"]),desktop:false,authorize(){return undefined;}}},
    {...policy,writableRoots:[root]});
  for(const extra of [["pnpm","test"],["pnpm","lint"],["custom"]]){
    await checks.run(extra.join(" "),{argv,purpose:"diagnostic",also:[extra]});
  }
  await checks.run("unknown",{argv,purpose:"optional"});
  assert.equal(events.length,0);
  const result=await checks.run("probe",{argv,purpose:"diagnostic"});
  assert.equal(result.success,false);
  assert.equal(events.length,2);
  assert.ok(events.every(e=>e.data?.diagnostic===true));
  assert.equal(events[1].data?.exitCode,1);
  assert.match(result.contentItems[0].text,/可选诊断失败/);
  await checks.run("real",{argv});
  assert.equal(events.at(-1)?.data?.diagnostic,undefined);
});

test("overlapping identical batches share one wait and one receipt per process, never a completed pass", async t=>{
  const second = ["pnpm","lint"];
  const f = setup(t, undefined, second);
  const argv = ["pnpm","test"];
  const first = f.checks.run("a", {argv, also:[second]});
  const joined = f.checks.run("b", {purpose:"verification", argv:[...argv], also:[[...second]]});
  const other = await f.checks.run("c", {argv});
  assert.match(other.contentItems[0].text,/Do not poll/);
  assert.deepEqual(f.methods, ["command/exec"]);
  f.resolve({exitCode:0});
  const results = await Promise.all([first, joined]);
  assert.equal(results[0].success,true);
  assert.deepEqual(results[0],results[1]);
  assert.deepEqual(f.methods, ["command/exec","command/exec"]);
  assert.equal(f.events.filter(e=>e.data?.managedCheck).length,2);
  assert.equal((await f.checks.run("b",{argv})).success,false);
  assert.equal((await f.checks.run("fresh",{argv})).success,true);
  assert.equal(f.methods.length,3);
});

test("a shared timeout or cancellation never becomes successful and releases the owned scratch directory",async t=>{
  for(const mode of ["timeout","cancel"]){
    const f = setup(t);
    const a = f.run();
    const b = f.checks.run("two",{argv:["pnpm","test"],also:[]});
    if(mode==="cancel")await f.checks.cancel();
    f.resolve({exitCode:mode==="cancel"?0:124});
    const results = await Promise.all([a,b]);
    assert.ok(results.every(r=>!r.success));
    assert.deepEqual(results[0],results[1]);
    assert.equal(f.events.filter(e=>e.data?.managedCheck).length,1);
    assert.equal(existsSync(f.scratch()),false);
    if(mode==="cancel"){
      assert.equal((await f.checks.run("later",{argv:["pnpm","test"]})).success,false);
      assert.deepEqual(f.methods,["command/exec","command/exec/terminate"]);
    }else assert.deepEqual(f.methods,["command/exec"]);
  }
});

test("a diagnostic cannot join verification and a second run has its own process",async t=>{
  const {root}=setup(t);
  let launches=0;
  let resolve!: (value:{exitCode:number})=>void;
  const promise=new Promise<{exitCode:number}>(done=>{resolve=done;});
  const create=(id:string)=>new ProjectChecks({async call(){
    launches++;
    return promise;
  }},{id,workspace:root,reference(){},instruction:"",emit(){}},
  {...policy,writableRoots:[root]});
  const first=create("first"), other=create("other");
  const argv=["extra-tool"];
  const a=first.run("a",{argv});
  const b=other.run("a",{argv});
  const conflict=await first.run("probe",{argv,purpose:"diagnostic"});
  assert.equal(conflict.success,false);
  assert.equal(launches,2);
  resolve({exitCode:0});
  assert.ok((await Promise.all([a,b])).every(r=>r.success));
  assert.equal((await first.run("new",{argv})).success,true);
  assert.equal(launches,3);
});

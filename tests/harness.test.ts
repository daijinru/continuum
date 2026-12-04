import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const cli = fileURLToPath(new URL("../scripts/harness.ts", import.meta.url));
function fixture(t: import("node:test").TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "continuum-harness-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    PATH: dir + ":" + process.env.PATH,
  };
  const exec = (tool: string, args: string[], input?: string) =>
    spawnSync(tool, args, { cwd: dir, encoding: "utf8", env, input });
  const git = (...args: string[]) => {
    const r = exec("git", args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  git("init", "-qb", "main");
  git("config", "user.name", "Harness Test");
  git("config", "user.email", "test@example.invalid");
  git("remote", "add", "origin", "https://github.com/daijinru/continuum.git");
  const file = (name: string, body: string) =>
    writeFileSync(join(dir, name), body);
  file(
    "issues.mjs",
    `globalThis.fetch = async url => {
    const path = new URL(url).pathname;
    if (path === "/repos/daijinru/continuum/issues/42")
      return Response.json({number:42,html_url:"https://github.com/daijinru/continuum/issues/42"});
    if (path === "/repos/daijinru/continuum/issues/43")
      return Response.json({pull_request:{}});
    return new Response(null, {status:404});
  };`,
  );
  const harness = (...args: string[]) =>
    exec(process.execPath, [
      "--import",
      pathToFileURL(join(dir, "issues.mjs")).href,
      cli,
      ...args,
    ]);
  return { git, file, dir, harness, exec };
}
test("release verifies its origin and publishes a verified Mac ZIP", (t) => {
  const { git, harness, exec } = fixture(t);
  assert.match(harness("release", "--resume").stderr, /Invalid arguments/);
  git("remote", "set-url", "--push", "origin", "https://github.com/someone/else.git");
  assert.match(harness("release").stderr, /origin points to daijinru\/continuum/);
  const suite = fileURLToPath(new URL("./test_release.py", import.meta.url));
  const result = exec("python3", ["-B", suite]);
  assert.equal(result.status, 0, result.stderr);
});
test("提交严格匹配暂存范围；保留同文件的未暂存修改；按 Issue 回查", (t) => {
  const { git, file, harness } = fixture(t);
  file("a.txt", "staged\n");
  file("b.txt", "other\n");
  git("add", "a.txt", "b.txt");
  const args = [
    "commit",
    "create",
    "--issue",
    "42",
    "fix: preserve partial changes",
    "--",
    "a.txt",
  ];
  assert.notEqual(harness(...args).status, 0);
  assert.deepEqual(git("diff", "--cached", "--name-only").trim().split("\n"), [
    "a.txt",
    "b.txt",
  ]);
  git("rm", "--cached", "b.txt");
  file("a.txt", "staged\nnot staged\n");
  for (const [flags, error] of [
    [[], /Missing --issue/],
    [["--issue", "43"], /is a PR/],
    [["--issue", "44"], /404/],
  ] as const) {
    const invalid = harness(
      "commit",
      "create",
      ...flags,
      "变更",
      "--",
      "a.txt",
    );
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, error);
    assert.equal(git("diff", "--cached", "--name-only").trim(), "a.txt");
  }
  const r = harness(...args);
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.pushed, false);
  assert.equal(git("show", "HEAD:a.txt"), "staged\n");
  assert.match(git("status", "--short"), / M a.txt/);
  assert.equal(
    JSON.parse(harness("commit", "log", "--issue", "42").stdout)[0].sha,
    result.sha,
  );
  assert.deepEqual(
    JSON.parse(harness("commit", "log", "--issue", "4").stdout),
    [],
  );
  assert.notEqual(harness("commit", "push").status, 0);
  git("remote", "set-url", "origin", "https://github.com/someone/else.git");
  assert.notEqual(harness("status").status, 0);
});
test("Issue 读写：区分 PR，正文以 JSON 传输，评论失败不重试", (t) => {
  const { git, file, dir, exec } = fixture(t);
  git("commit", "--allow-empty", "-qm", "init");
  file(
    "api.mjs",
    `globalThis.fetch=async url=>{
    const u=new URL(url);if(u.host!=="api.github.com") throw Error("wrong host");
    return Response.json(u.pathname.endsWith("/comments")?[]:u.pathname.endsWith("/42")?{number:42,title:"Example",state:"open",comments:0,html_url:"https://github.com/daijinru/continuum/issues/42"}:u.pathname.endsWith("/43")?{pull_request:{}}:[{number:43,pull_request:{}},{number:42,state:"open",title:"Example"}]);
  }`,
  );
  file(
    "gh",
    `#!/usr/bin/env node
const fs=require("node:fs");fs.appendFileSync("calls",JSON.stringify({args:process.argv.slice(2),body:JSON.parse(fs.readFileSync(0,"utf8"))})+"\\n");
if(process.argv.includes("repos/daijinru/continuum/issues/42/comments"))process.exit(1);
console.log(JSON.stringify({number:42,html_url:"https://github.com/daijinru/continuum/issues/42",state:"open"}));
`,
  );
  chmodSync(join(dir, "gh"), 0o700);
  const issue = (args: string[], body?: string) =>
    exec(
      process.execPath,
      [
        "--import",
        pathToFileURL(join(dir, "api.mjs")).href,
        cli,
        "issue",
        ...args,
      ],
      body,
    );
  assert.deepEqual(
    JSON.parse(issue(["list"]).stdout).map((i: { number: number }) => i.number),
    [42],
  );
  assert.notEqual(issue(["close", "43"]).status, 0);
  const body = "用户需求\n\n检查 `$(echo hello)` 原样保留。";
  const created = issue(["create", "一个需求"], body);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(JSON.parse(created.stdout).number, 42);
  assert.notEqual(issue(["comment", "42"], "验证失败").status, 0);
  const calls = readFileSync(join(dir, "calls"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.body, body);
  assert.deepEqual(calls[0].args, [
    "api",
    "--hostname",
    "github.com",
    "--method",
    "POST",
    "repos/daijinru/continuum/issues",
    "--input",
    "-",
  ]);
});

test("按 PR 编号接续：失败非零退出并定位作业；修复后仅实际合并回执成功", (t) => {
  const { file, dir, harness } = fixture(t);
  file(
    "gh",
    `#!${process.execPath}
const args = process.argv.slice(2);
if (args.slice(0,6).join(" ") !== "pr view 42 -R daijinru/continuum --json") process.exit(3);
process.stdout.write(require("node:fs").readFileSync("remote.json"));
`,
  );
  chmodSync(join(dir, "gh"), 0o700);
  const job = "https://github.com/daijinru/continuum/actions/runs/123/job/456";
  const pr = {
    number: 42,
    baseRefName: "main",
    isCrossRepository: false,
    state: "OPEN",
    headRefOid: "a".repeat(40),
    autoMergeRequest: {},
    mergeStateStatus: "BLOCKED",
    statusCheckRollup: [
      { name: "lint", conclusion: "FAILURE", detailsUrl: job },
    ],
  };
  file("remote.json", JSON.stringify(pr));
  const failed = harness("pr", "watch", "42");
  assert.equal(failed.status, 1, failed.stderr);
  assert.deepEqual(JSON.parse(failed.stdout).failures, [
    { name: "lint", result: "FAILURE", url: job },
  ]);
  file(
    "remote.json",
    JSON.stringify({
      ...pr,
      state: "MERGED",
      headRefOid: "b".repeat(40),
      mergeCommit: { oid: "d".repeat(40) },
      autoMergeRequest: null,
      statusCheckRollup: [],
    }),
  );
  const fixed = harness("pr", "watch", "42");
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(JSON.parse(fixed.stdout).outcome, "merged");
  assert.equal(JSON.parse(fixed.stdout).headRefOid, "b".repeat(40));
});

test("本地清理只删已合并、远端已删、PR 尖端一致且无 worktree 的分支", (t) => {
  const { git, dir, exec } = fixture(t);
  git("commit", "--allow-empty", "-qm", "base");
  const sha = git("rev-parse", "HEAD").trim();
  git("update-ref", "refs/remotes/origin/main", sha);
  for (const b of [
    "merged",
    "changed",
    "remote-exists",
    "checked-out",
    "master",
    "unpublished",
    "ahead",
  ])
    git("branch", b);
  git("switch", "-q", "ahead");
  git("commit", "--allow-empty", "-qm", "not merged");
  git("switch", "-q", "main");
  const wt = mkdtempSync(join(tmpdir(), "continuum-occupied-"));
  t.after(() => rmSync(wt, { recursive: true, force: true }));
  git("worktree", "add", wt, "checked-out");
  const helper = new URL("../scripts/merged-branches.mjs", import.meta.url)
    .href;
  const source = `import {cleanLocal} from ${JSON.stringify(helper)};
    import {execFileSync} from 'node:child_process';
    const git=(...args)=>args[0]==='ls-remote'?'${sha}\\trefs/heads/remote-exists':execFileSync('git',args,{encoding:'utf8'}).trimEnd();
    const prs=name=>name==='unpublished'?[]:[{headRefName:name,headRefOid:name==='changed'?'other':'${sha}',isCrossRepository:false,baseRefName:'main',state:'MERGED'}];
    console.log(JSON.stringify(cleanLocal(git,prs,'main',process.argv[1]==='preview')));`;
  for (const mode of ["preview", "apply"]) {
    const r = exec(process.execPath, [
      "--input-type=module",
      "-e",
      source,
      mode,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const result = JSON.parse(r.stdout);
    assert.deepEqual(mode === "preview" ? result.eligible : result.deleted, [
      "merged",
    ]);
    assert.equal(existsRef("merged"), mode === "preview");
    for (const b of [
      "changed",
      "remote-exists",
      "checked-out",
      "master",
      "unpublished",
      "ahead",
      "main",
    ])
      assert.ok(existsRef(b), b);
  }
  function existsRef(name: string) {
    return (
      spawnSync(
        "git",
        ["show-ref", "--verify", "--quiet", "refs/heads/" + name],
        { cwd: dir },
      ).status === 0
    );
  }
});

function publicationFixture(t: import("node:test").TestContext) {
  const { git, dir, file, harness } = fixture(t);
  git("commit", "--allow-empty", "-qm", "base");
  git("init", "--bare", "-qb", "main", "upstream.git");
  git("push", "./upstream.git", "HEAD:refs/heads/main");
  git("switch", "-qc", "feature");
  const realGit = spawnSync("which", ["git"], {
    encoding: "utf8",
  }).stdout.trim();
  file(
    "git",
    `#!${process.execPath}
const fs = require("node:fs"), cp = require("node:child_process");
const args = process.argv.slice(2);
if (args[0] === "fetch") args[args.indexOf("origin")] = "./upstream.git";
if (args[0] === "ls-remote" && args[1] === "--heads") process.stdout.write(cp.execFileSync(${JSON.stringify(realGit)},["ls-remote","--heads","./upstream.git"]));
else if (args[0] === "ls-remote") console.log(cp.execFileSync(${JSON.stringify(realGit)}, ["rev-parse","HEAD"], {encoding:"utf8"}).trim()+"\\t"+args[2]);
else if (args[0] === "push" && args[1] === "origin") fs.appendFileSync("writes","push\\n");
else process.exit(cp.spawnSync(${JSON.stringify(realGit)},args,{stdio:"inherit"}).status);
`,
  );
  chmodSync(join(dir, "git"), 0o700);
  const url = "https://github.com/daijinru/continuum/pull/55";
  const target = "https://github.com/daijinru/continuum/issues/42";
  file(
    "gh",
    `#!${process.execPath}
const fs = require("node:fs"), args = process.argv.slice(2), url = ${JSON.stringify(url)};
const pr=JSON.parse(fs.readFileSync("pr.json"));
const write=op=>fs.appendFileSync("writes",op+"\\n");
let output;
if(args.includes("repos/daijinru/continuum/rules/branches/main")) output=[{type:"required_status_checks",parameters:{
  required_status_checks:pr.checks ?? ["lint","typecheck","approvals","restart-recovery","duplicate-execution","doc-links"].map(context=>({context,integration_id:15368}))
}}];
else if(args[0]==="repo" && args[1]==="view") output={defaultBranchRef:{name:"main"}};
else if(args[1]==="list" && args.includes("merged")){
  if(pr.cleanupOffline) process.exit(1);
  output=pr.receipt?[pr.receipt]:[];
}
else if(args[1]==="list") output=pr.exists?[{url,headRepositoryOwner:{login:"daijinru"}}]:[];
else if(args[1]==="create"){write("create");pr.body=args.at(-1);pr.exists=true;output=url;}
else if(args.includes("PATCH")){write("patch");pr.body=JSON.parse(fs.readFileSync(0)).body;output={};}
else if(args[1]==="merge"){
  write("merge");
  if(pr.receipt) require("node:child_process").execFileSync(${JSON.stringify(realGit)}, ["push","./upstream.git","HEAD:refs/heads/main"]);
  output="";
}
else if(args[1]==="view" && args.at(-1).includes("closingIssuesReferences"))
  output={number:55,body:pr.body,closingIssuesReferences:pr.links ?? (pr.body.endsWith("Closes #42")?[{url:${JSON.stringify(target)}}]:[])};
else if(args[1]==="view") output=pr.receipt ?? {state:"MERGED",baseRefName:"main",mergeCommit:{oid:"merged"}};
else process.exit(2);
fs.writeFileSync("pr.json",JSON.stringify(pr));
console.log(typeof output === "string" ? output : JSON.stringify(output));`,
  );
  chmodSync(join(dir, "gh"), 0o700);
  file("writes", "");
  const writes = () => readFileSync(join(dir, "writes"), "utf8");
  const submit = () => harness("pr", "submit", "--issue", "42");
  const push = () => harness("commit", "push");
  return { git, dir, file, harness, writes, submit, push, target };
}

test("发布前检查全部任务提交，包括合入的侧分支，允许同题多提交及同步 main", (t) => {
  const { git, harness, writes, submit, push } = publicationFixture(t);
  const rejected = (reason: RegExp) => {
    for (const run of [push, submit]) {
      const result = run();
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
    }
    assert.equal(writes(), "");
  };
  rejected(/No task commits to deliver/);
  assert.match(harness("pr", "submit").stderr, /Missing --issue/);
  git("commit", "--allow-empty", "-qm", "wrong issue", "-m", "Refs: #43");
  assert.match(push().stderr, /is a PR/);
  assert.match(submit().stderr, /belongs to #43 but this delivery is for #42/);
  const wrong = git("rev-parse", "--short", "HEAD").trim();
  git("commit", "--allow-empty", "-qm", "latest", "-m", "Refs: #42");
  rejected(new RegExp(wrong + ".*#43.*#42"));

  for (const [name, trailer] of [
    ["unassigned", ""],
    ["two-trailers", "Refs: #42\nRefs: #42"],
    ["mixed-trailer", "Refs: #42, #44"],
  ]) {
    git("switch", "-qc", name, "main");
    git("commit", "--allow-empty", "-qm", name, "-m", trailer);
    const invalid = git("rev-parse", "--short", "HEAD").trim();
    git("switch", "-qc", "merge-" + name, "main");
    git("commit", "--allow-empty", "-qm", "task", "-m", "Refs: #42");
    git("merge", "--no-ff", "-qm", "include side branch", name);
    rejected(new RegExp(invalid + ".*Refs"));
  }

  git("switch", "-qc", "one-task", "main");
  git("commit", "--allow-empty", "-qm", "implementation", "-m", "Refs: #42");
  git("commit", "--allow-empty", "-qm", "regression", "-m", "Refs: #42");
  git("switch", "-q", "main");
  git(
    "commit",
    "--allow-empty",
    "-qm",
    "another merged task",
    "-m",
    "Refs: #44",
  );
  git("push", "./upstream.git", "HEAD:refs/heads/main");
  git("switch", "-q", "one-task");
  git("merge", "--no-ff", "-qm", "sync main", "main");
  const pushed = push();
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(JSON.parse(pushed.stdout).issue, 42);
  assert.equal(writes(), "push\n");
});

test("PR submission requires every core check from GitHub Actions", (t) => {
  const { git, file, writes, submit } = publicationFixture(t);
  git("commit", "--allow-empty", "-qm", "task", "-m", "Refs: #42");
  const checks = [
    { context: "lint", integration_id: 15368 },
    { context: "approvals", integration_id: 15368 },
    { context: "typecheck", integration_id: 999 },
  ];
  file("pr.json", JSON.stringify({ checks }));
  const result = submit();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing required GitHub Actions checks on main: typecheck, restart-recovery, duplicate-execution, doc-links/i);
  assert.equal(writes(), "");
});

test("发布使用同一真实 Issue，核对 GitHub 关联后才开启合并", (t) => {
  const { git, dir, file, writes, submit, push, target } =
    publicationFixture(t);
  git("commit", "--allow-empty", "-qm", "task", "-m", "Refs: #42");
  const pushed = push();
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(
    JSON.parse(pushed.stdout).next,
    "pnpm harness pr submit --issue 42",
  );
  for (const exists of [false, true]) {
    file("pr.json", JSON.stringify({ exists, body: "相关背景 #41" }));
    file("writes", "");
    const result = submit();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(writes(), exists ? "patch\nmerge\n" : "create\nmerge\n");
    const { body } = JSON.parse(readFileSync(join(dir, "pr.json"), "utf8"));
    assert.equal(body, exists ? "相关背景 #41\n\nCloses #42" : "Closes #42");
    file("writes", "");
    assert.equal(submit().status, 0);
    assert.equal(writes(), "merge\n");
  }
  for (const links of [
    [],
    [{ url: "https://github.com/another/repo/issues/42" }],
    [
      { url: target },
      { url: "https://github.com/daijinru/continuum/issues/44" },
    ],
  ]) {
    file("writes", "");
    file(
      "pr.json",
      JSON.stringify({ exists: true, body: "Closes #42", links }),
    );
    assert.equal(submit().status, 1);
    assert.equal(writes(), "");
  }
});

for (const interrupted of [false, true]) {
  test(
    interrupted
      ? "已合入的 PR 可在处理本地改动及网络恢复后接续收尾"
      : "pr submit 合入后切回 main、仅快进并自动清理",
    (t) => {
      const { git, file, dir, harness, submit } = publicationFixture(t);
      mkdirSync(join(dir, "scripts"));
      copyFileSync(
        new URL("../scripts/merged-branches.mjs", import.meta.url),
        join(dir, "scripts/merged-branches.mjs"),
      );
      file("delivery.txt", "deliver\n");
      git("add", "delivery.txt");
      git("commit", "-qm", "deliver", "-m", "Refs: #42");
      const sha = git("rev-parse", "HEAD").trim();
      const pr = {
        exists: true,
        body: "Closes #42",
        cleanupOffline: false,
        receipt: {
          number: 55,
          state: "MERGED",
          baseRefName: "main",
          headRefName: "feature",
          headRefOid: sha,
          mergeCommit: { oid: sha },
          isCrossRepository: false,
          statusCheckRollup: [],
        },
      };
      file("pr.json", JSON.stringify(pr));
      file("keep.txt", "my index");
      git("add", "keep.txt");
      file("keep.txt", "my working copy");
      if (interrupted) file("delivery.txt", "my changes");
      const submitted = submit();
      assert.equal(submitted.status, 0, submitted.stderr);
      let receipt = JSON.parse(submitted.stdout);
      assert.equal(receipt.outcome, "merged");
      const resume = () =>
        JSON.parse(harness("pr", "watch", "55", "--finish").stdout);
      if (interrupted) {
        assert.equal(receipt.local.status, "pending");
        assert.match(receipt.local.reason, /Uncommitted changes/);
        assert.equal(receipt.local.next, "pnpm harness pr watch 55 --finish");
        assert.equal(git("branch", "--show-current").trim(), "feature");
        assert.equal(
          readFileSync(join(dir, "delivery.txt"), "utf8"),
          "my changes",
        );
        git("restore", "--", "delivery.txt");
        const observed = harness("pr", "watch", "55");
        assert.equal(observed.status, 0);
        assert.equal(JSON.parse(observed.stdout).local, undefined);
        assert.equal(git("branch", "--show-current").trim(), "feature");
        git("switch", "-qc", "another-task");
        assert.equal(resume().local.status, "pending");
        assert.equal(git("branch", "--show-current").trim(), "another-task");
        git("switch", "-q", "feature");
        file("pr.json", JSON.stringify({ ...pr, cleanupOffline: true }));
        receipt = resume();
        assert.equal(receipt.mergeCommit.oid, sha);
        assert.equal(receipt.local.status, "pending");
        assert.equal(git("branch", "--show-current").trim(), "main");
        assert.equal(git("rev-parse", "feature").trim(), sha);
        file("pr.json", JSON.stringify(pr));
        receipt = resume();
      }
      assert.equal(
        receipt.local.status,
        "complete",
        JSON.stringify(receipt.local),
      );
      assert.equal(receipt.local.main, sha);
      assert.deepEqual(receipt.local.cleanup.deleted, ["feature"]);
      assert.equal(git("branch", "--show-current").trim(), "main");
      assert.equal(git("rev-parse", "HEAD").trim(), sha);
      assert.equal(git("show", ":keep.txt"), "my index");
      assert.equal(
        readFileSync(join(dir, "keep.txt"), "utf8"),
        "my working copy",
      );
      assert.equal(git("branch", "--list", "feature"), "");
      assert.equal(resume().local.status, "complete");
    },
  );
}

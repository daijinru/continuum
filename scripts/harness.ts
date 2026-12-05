import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { watchFields, watchPr } from "./pr-watch.ts";

const repo = "daijinru/continuum";
const requiredChecks = ["lint", "typecheck", "approvals", "restart-recovery", "duplicate-execution", "doc-links"];
const help = `Continuum repository harness · pnpm harness <command>
For change requests, run status, then issue list open. Reuse or create an issue for each
independent outcome before investigating the implementation, branching, or editing.

  status                               Show the branch, working changes, and staged paths
  issue list [open|closed|all]         List up to 50 recently updated issues
  issue show N                         Read the body, comments, and related local commits
  issue create "English title"         Read the issue body from stdin
  issue comment N                      Read the comment from stdin
  issue close N | issue reopen N       Update the issue state
  commit log [--issue N]               Show the latest 30 matching commits on this branch
  commit show HEAD|SHA                 Show a commit and its file statistics
  commit create --issue N "English subject" -- paths...
                                       Commit the reviewed index
  commit push                          Verify all task commits belong to one issue, then push
  pr submit --issue N                  Submit, watch for merge, sync main, and clean up
  pr watch N [--finish]                Watch a PR, or resume local cleanup with --finish
  release [--resume TAG]               Publish remote main or finish a tag and verify its public Mac ZIP
  branch cleanup [--dry-run]           Check and remove eligible merged local branches
  branch auto on|off|status            Manage automatic cleanup for this checkout on macOS
Write commit messages, issue titles, bodies, and delivery comments primarily in English.
Paths are relative to the repository root. Receipts are JSON. Errors use stderr and a nonzero exit code.`;

function run(tool: string, args: string[], cwd: string, input?: string) {
  const p = spawnSync(tool, args, {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  if (p.error || p.status !== 0)
    throw Error(
      `${tool}: ${(p.stderr || p.error?.message || `exit code ${p.status}`).trim()}${tool === "gh" ? "\nCheck `gh auth status` and repository write access." : ""}`,
    );
  return p.stdout;
}
function number(s?: string) {
  if (!s || !/^[1-9]\d{0,9}$/.test(s)) throw Error("Supply a positive integer issue number.");
  return s;
}
function requiredIssue(args: string[]) {
  if (args[0] !== "--issue" || !args[1])
    throw Error(
      "Missing --issue N. Find the matching issue or create one with harness issue create.",
    );
  return number(args[1]);
}
function requireArgs(ok: unknown): asserts ok {
  if (!ok) throw Error(`Invalid arguments.\n${help}`);
}
function input() {
  if (process.stdin.isTTY)
    throw Error("Supply the Markdown body on stdin through a pipe or file redirection.");
  const text = readFileSync(0, "utf8").trim();
  if (!text || text.length > 65536)
    throw Error("Supply a body between 1 and 65536 characters.");
  return text;
}
function checkRemote(urls: string) {
  if (
    !urls.trim() ||
    urls
      .trim()
      .split(/\r?\n/)
      .some(
        (url) =>
          !/^((https:\/\/github\.com\/)|(git@github\.com:)|(ssh:\/\/git@github\.com\/))daijinru\/continuum(?:\.git)?\/?$/.test(
            url,
          ),
      )
  )
    throw Error(`This command requires a checkout whose origin points to ${repo}.`);
}
const base = `https://api.github.com/repos/${repo}`;
async function get(path: string) {
  const r = await fetch(base + path, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "continuum-repo-harness",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 403 || r.status === 429) {
    try {
      return JSON.parse(
        run(
          "gh",
          ["api", "--hostname", "github.com", `repos/${repo}${path}`],
          process.cwd(),
        ),
      );
    } catch {
      throw Error(
        `Public GitHub access was limited (HTTP ${r.status}) and authenticated access failed. Run gh auth login -h github.com and retry.`,
      );
    }
  }
  if (!r.ok) throw Error(`GitHub read failed: HTTP ${r.status} ${r.statusText}`);
  return r.json();
}
async function issue(n: string) {
  const i = await get("/issues/" + n);
  if (i.pull_request) throw Error(`#${n} is a PR. Supply the linked issue number.`);
  if (i.html_url !== `https://github.com/${repo}/issues/${n}`)
    throw Error(`The URL for #${n} does not match this repository's issue URL. Check the number.`);
  return i;
}
async function main(args: string[]) {
  if (!args.length || ["--help", "help", "-h"].includes(args[0]))
    return console.log(help);
  const root = run(
    "git",
    ["rev-parse", "--show-toplevel"],
    process.cwd(),
  ).trim();
  const git = (...a: string[]) => run("git", a, root);
  checkRemote(git("remote", "get-url", "--all", "origin"));
  const [area, op, ...rest] = args;
  if (area === "release") {
    requireArgs(args.length === 1 || (op === "--resume" && rest.length === 1));
    checkRemote(git("remote", "get-url", "--push", "--all", "origin"));
    const child = spawnSync("python3", [
      fileURLToPath(new URL("./release.py", import.meta.url)), repo, ...rest,
    ], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  const branchCommand = (operation: string, ...args: string[]) =>
    JSON.parse(
      run(
        process.execPath,
        [resolve(root, "scripts/merged-branches.mjs"), operation, ...args],
        root,
      ),
    );
  if (area === "branch") {
    requireArgs(op === "cleanup" || op === "auto");
    return branchCommand(op, ...rest);
  }
  const staged = () =>
    git("diff", "--cached", "--no-renames", "--name-only", "-z")
      .split("\0")
      .filter(Boolean);
  const branch = () => git("branch", "--show-current").trim();
  function requireIdleGit(...extraStates: string[]) {
    if (
      [
        ...extraStates,
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-apply",
        "rebase-merge",
        "sequencer",
      ].some((name) =>
        existsSync(resolve(root, git("rev-parse", "--git-path", name).trim())),
      )
    )
      throw Error("Finish the Git operation already in progress.");
    if (git("ls-files", "-u")) throw Error("Resolve outstanding conflicts first.");
  }
  const branchIssue = (sha: string, expected?: string) => {
    git(
      "fetch",
      "--no-tags",
      "origin",
      "refs/heads/main:refs/remotes/origin/main",
    );
    // Exclude commits already on main, including those brought in by a sync merge.
    // Traverse all parents so merging a second task branch cannot hide its commits.
    const commits = git(
      "log",
      "--no-merges",
      "-z",
      "--format=%h %(trailers:key=Refs,valueonly,separator=%x2c)",
      `refs/remotes/origin/main..${sha}`,
      "--",
    )
      .split("\0")
      .filter(Boolean);
    let task: string | undefined;
    for (const commit of commits) {
      const match = /^([0-9a-f]+) #([1-9]\d{0,9})$/.exec(commit);
      if (!match)
        throw Error(
          `Commit ${commit.split(" ", 1)[0]} needs exactly one Refs: #N trailer. Check which issue it belongs to.`,
        );
      const [, id, issueNumber] = match;
      const required = expected ?? task;
      if (required && required !== issueNumber)
        throw Error(
          `Commit ${id} belongs to #${issueNumber} but this delivery is for #${required}. Submit separate task branches.`,
        );
      task = issueNumber;
    }
    if (!task) throw Error("No task commits to deliver relative to origin/main.");
    return task;
  };
  const log = (n?: string) =>
    git(
      "log",
      "-30",
      ...(n ? [`--grep=^Refs: #${number(n)}$`] : []),
      "--format=%H%x09%s",
    )
      .trimEnd()
      .split("\n")
      .filter(Boolean)
      .map((line) => ({ sha: line.slice(0, 40), subject: line.slice(41) }));
  if (area === "status" && !op)
    return {
      repo,
      branch: branch(),
      staged: staged(),
      changes: git("status", "--short", "--untracked-files=all")
        .trimEnd()
        .split("\n")
        .filter(Boolean),
    };
  if (area === "issue") {
    if (op === "list") {
      const state = rest[0] || "open";
      requireArgs(
        rest.length <= 1 && ["open", "closed", "all"].includes(state),
      );
      const result = [];
      for (let page = 1; result.length < 50; page++) {
        const rows = await get(
          `/issues?state=${state}&sort=updated&per_page=50&page=${page}`,
        );
        for (const i of rows)
          if (!i.pull_request)
            result.push({
              number: i.number,
              title: i.title,
              state: i.state,
              url: i.html_url,
            });
        if (rows.length < 50) break;
      }
      return result.slice(0, 50);
    }
    requireArgs(rest.length === 1);
    const write = (method: string, path: string, body: object) =>
      JSON.parse(
        run(
          "gh",
          [
            "api",
            "--hostname",
            "github.com",
            "--method",
            method,
            `repos/${repo}${path}`,
            "--input",
            "-",
          ],
          root,
          JSON.stringify(body),
        ),
      );
    if (op === "create") {
      requireArgs(rest[0].trim() && rest[0].length <= 256);
      const i = write("POST", "/issues", { title: rest[0], body: input() });
      return { number: i.number, url: i.html_url, state: i.state };
    }
    requireArgs(["show", "comment", "close", "reopen"].includes(op));
    const n = number(rest[0]),
      i = await issue(n);
    if (op === "show") {
      const comments = i.comments
        ? await get(`/issues/${n}/comments?per_page=100`)
        : [];
      return {
        number: i.number,
        title: i.title,
        state: i.state,
        body: i.body,
        url: i.html_url,
        comments: comments.map((c: any) => ({
          author: c.user?.login,
          body: c.body,
          url: c.html_url,
        })),
        totalComments: i.comments,
        commits: log(n),
      };
    }
    if (op === "comment") {
      const c = write("POST", `/issues/${n}/comments`, { body: input() });
      return { number: i.number, url: c.html_url };
    }
    const state = op === "close" ? "closed" : "open";
    const updated =
      i.state === state ? i : write("PATCH", `/issues/${n}`, { state });
    return { number: i.number, state: updated.state, url: updated.html_url };
  }
  if (area === "pr") {
    const gh = (...args: string[]) => run("gh", args, root).trim();
    const view = (ref: string) =>
      JSON.parse(gh("pr", "view", ref, "-R", repo, "--json", watchFields));
    const finish = (pr: Awaited<ReturnType<typeof watchPr>>) => {
      const merged = pr.mergeCommit?.oid;
      if (!merged || !pr.headRefOid || !pr.headRefName)
        throw Error("Missing PR commit information for checking the local branch.");
      git(
        "fetch",
        "--no-tags",
        "origin",
        "refs/heads/main:refs/remotes/origin/main",
      );
      const target = git("rev-parse", "refs/remotes/origin/main").trim();
      if (git("merge-base", merged, target).trim() !== merged)
        throw Error("origin/main does not yet contain the reported merge commit.");
      requireIdleGit("BISECT_START");
      const current = branch();
      if (
        current !== "main" &&
        (current !== pr.headRefName ||
          git("rev-parse", "HEAD").trim() !== pr.headRefOid)
      )
        throw Error(
          "This checkout has moved away from the PR commit. Resume from the original checkout or main.",
        );
      const main = git("rev-parse", "refs/heads/main").trim();
      if (git("merge-base", main, target).trim() !== main)
        throw Error("Local main has independent commits and cannot fast-forward.");

      // Even a non-forced checkout can absorb a staged edit identical to a
      // destination file. Preserve edits across both transitions, including renames.
      const changed = (...args: string[]) =>
        git("diff", "--no-renames", "--name-only", "-z", ...args, "--")
          .split("\0")
          .filter(Boolean);
      const edits = [...staged(), ...changed()];
      if (edits.length) {
        const touched = new Set([
          ...changed("HEAD", main),
          ...changed(main, target),
        ]);
        if (edits.some((path) => touched.has(path)))
          throw Error(
            "Uncommitted changes affect paths that would be updated. Resolve them before switching or fast-forwarding.",
          );
      }
      if (current !== "main") git("switch", "--no-overwrite-ignore", "main");
      git(
        "merge",
        "--ff-only",
        "--no-autostash",
        "--no-overwrite-ignore",
        target,
      );
      return {
        status: "complete",
        main: target,
        cleanup: branchCommand("cleanup"),
      };
    };
    const watch = async (ref: string, finishLocal: boolean) => {
      const flag = finishLocal ? " --finish" : "";
      console.error(
        `Watching ${ref}. Resume with pnpm harness pr watch <PR-number>${flag}.`,
      );
      const result = await watchPr(
        () => view(ref),
        (message) => console.error(message),
      );
      if (result.outcome !== "merged") process.exitCode = 1;
      else if (finishLocal) {
        try {
          return { ...result, local: finish(result) };
        } catch (err) {
          return {
            ...result,
            local: {
              status: "pending",
              reason: (err as Error).message,
              next: `pnpm harness pr watch ${result.number} --finish`,
            },
          };
        }
      }
      return result;
    };
    if (op === "watch") {
      requireArgs(
        /^[1-9]\d{0,9}$/.test(rest[0]) &&
          (rest.length === 1 || (rest.length === 2 && rest[1] === "--finish")),
      );
      return watch(rest[0], rest[1] === "--finish");
    }
    requireArgs(op === "submit");
    const n = requiredIssue(rest);
    requireArgs(rest.length === 2);
    const b = branch();
    if (!b || ["main", "master"].includes(b))
      throw Error("Submit the PR from a pushed work branch.");
    const sha = git("rev-parse", "HEAD").trim();
    branchIssue(sha, n);
    const target = await issue(n);
    if (git("ls-remote", "origin", `refs/heads/${b}`).split("\t")[0] !== sha)
      throw Error("The remote branch differs from HEAD. Check it and run commit push first.");
    const rules = JSON.parse(gh("api", `repos/${repo}/rules/branches/main`));
    const enforced = new Set<string>();
    for (const rule of rules) {
      if (rule.type !== "required_status_checks") continue;
      for (const check of rule.parameters.required_status_checks) {
        if (check.integration_id === 15368) enforced.add(check.context);
      }
    }
    const missing = requiredChecks.filter(name => !enforced.has(name));
    if (missing.length)
      throw Error(`Missing required GitHub Actions checks on main: ${missing.join(", ")}. Auto-merge is disabled.`);
    const found = JSON.parse(
      gh(
        "pr",
        "list",
        "-R",
        repo,
        "--base",
        "main",
        "--head",
        b,
        "--state",
        "open",
        "--json",
        "url,headRepositoryOwner,autoMergeRequest",
      ),
    ).find(
      (p: any) => p.headRepositoryOwner?.login?.toLowerCase() === "daijinru",
    );
    const url =
      found?.url ||
      gh(
        "pr",
        "create",
        "-R",
        repo,
        "--base",
        "main",
        "--head",
        b,
        "--title",
        git("log", "-1", "--format=%s").trim(),
        "--body",
        `Closes #${n}`,
      );
    const readLink = () =>
      JSON.parse(
        gh(
          "pr",
          "view",
          url,
          "-R",
          repo,
          "--json",
          "number,body,closingIssuesReferences",
        ),
      );
    const linked = (pr: { closingIssuesReferences: { url: string }[] }) => {
      const other = pr.closingIssuesReferences.find(
        (ref) => ref.url !== target.html_url,
      );
      if (other)
        throw Error(
          `PR ${url} would also close ${other.url}. Split the tasks so this PR closes only #${n}.`,
        );
      return pr.closingIssuesReferences.length > 0;
    };
    let pr = readLink();
    if (!linked(pr) && found) {
      // Preserve the description. Skip a second append after a lost write or a
      // delay in GitHub's link index, but always verify the actual relation.
      if (
        !pr.body
          .split(/\r?\n/)
          .some((line: string) => line.trim() === `Closes #${n}`)
      ) {
        const body = pr.body + (pr.body ? "\n\n" : "") + `Closes #${n}`;
        try {
          run(
            "gh",
            [
              "api",
              "--hostname",
              "github.com",
              "--method",
              "PATCH",
              `repos/${repo}/pulls/${pr.number}`,
              "--input",
              "-",
            ],
            root,
            JSON.stringify({ body }),
          );
        } catch (err) {
          if (!linked(readLink())) throw err;
        }
      }
      pr = readLink();
    }
    if (!linked(pr))
      throw Error(`GitHub has not confirmed that ${url} links to issue #${n}. Check before submitting again.`);
    if (!found?.autoMergeRequest) {
      try {
        gh("pr", "merge", url, "--auto", "--merge", "--match-head-commit", sha);
      } catch (err) {
        // A lost write response (or a concurrent merge) is not a reason to write again.
        const current = view(url);
        if (current.state !== "MERGED" && !current.autoMergeRequest)
          throw Error(
            `${(err as Error).message}\nInspect ${url} before resubmitting.`,
          );
      }
    }
    return watch(url, true);
  }
  requireArgs(area === "commit");
  if (op === "log") {
    requireArgs(!rest.length || (rest.length === 2 && rest[0] === "--issue"));
    return log(rest[1]);
  }
  if (op === "show") {
    requireArgs(rest.length === 1 && /^(HEAD|[0-9a-f]{7,40})$/i.test(rest[0]));
    return {
      sha: git("rev-parse", "--verify", rest[0] + "^{commit}").trim(),
      summary: git(
        "show",
        "--stat",
        "--format=fuller",
        rest[0],
        "--",
      ).trimEnd(),
    };
  }
  if (op === "push") {
    requireArgs(!rest.length);
    const b = branch();
    if (!b || ["main", "master"].includes(b))
      throw Error("Push from a work branch. The default branch and detached HEAD are excluded.");
    checkRemote(git("remote", "get-url", "--push", "--all", "origin"));
    const sha = git("rev-parse", "HEAD").trim();
    const n = branchIssue(sha);
    await issue(n);
    git("push", "origin", `${sha}:refs/heads/${b}`);
    return {
      branch: b,
      sha,
      url: `https://github.com/${repo}/commit/${sha}`,
      issue: Number(n),
      next: `pnpm harness pr submit --issue ${n}`,
    };
  }
  requireArgs(op === "create");
  const n = requiredIssue(rest);
  const [title, sep, ...files] = rest.slice(2);
  requireArgs(
    title?.trim() && !/[\r\n]/.test(title) && sep === "--" && files.length,
  );
  if (!branch()) throw Error("Switch to a work branch first.");
  requireIdleGit();
  await issue(n);
  const actual = staged().sort();
  if (JSON.stringify(actual) !== JSON.stringify([...new Set(files)].sort()))
    throw Error(
      `Declared paths differ from the index. No commit created. Staged paths:${JSON.stringify(actual)}`,
    );
  git("diff", "--cached", "--check");
  git("commit", "-m", title, "-m", `Refs: #${n}`);
  return {
    sha: git("rev-parse", "HEAD").trim(),
    subject: title,
    issue: Number(n),
    files: actual,
    pushed: false,
  };
}
try {
  const result = await main(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}

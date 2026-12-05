# Working on Continuum

**English** | [简体中文](AGENTS.zh-CN.md)

Start with `pnpm harness status`. For repository changes, follow the steps below and the [repository harness](docs/harness.md). For questions about product behavior, consult the [developer handoff](docs/development-handoff.md).

**Release requests.** When the user asks to publish a version (for example, “发版”), run `pnpm harness release` and report the verified tag and public Mac download from its receipt. See [release and recovery](docs/harness.md#publish-a-release).

**Deliver repository changes to main by default.** A request to change code, tests, docs, or collaboration rules authorizes committing, pushing, opening or updating a PR, and merging under branch protection. Stop at an explicitly requested stage such as local edits, commit only, draft, review only, or hold for merge. Answer read-only investigations directly.

**Write commit messages and GitHub issues primarily in English**, including issue titles, bodies, and delivery comments. Preserve original quotations, UI labels, and error text when they help identify or verify the issue.

1. **Record the request first.** For a clear change request, check open issues immediately after `status`. Reuse a match or create an issue from the request. Give it an outcome-based title and describe the background and how to verify the result. If the request contains independently shippable results, first tell the user the outcomes, acceptance checks, and delivery order, then claim one issue per result. See the [splitting examples](docs/harness.md#split-a-request) for umbrella issues, dependencies, and results discovered later.
2. **Investigate once you have the issue number.** Read the issue and recent commits to confirm scope. For product changes, use the developer handoff to locate the implementation and tests. Decide how to implement the change and keep each result’s frontend, backend, tests, and instructions in one branch and PR.
3. **Work on one result at a time.** Inspect the checkout. Branch from the latest `origin/main`, or resume the issue’s existing branch and PR. Stage only changes for this issue. Use `git add -p` for mixed files. Avoid `git add .`, resetting the checkout, or clearing someone else’s index.
4. **Verify before committing.** Run the relevant checks and inspect `git diff --cached`. Run `pnpm harness commit create --issue N "English subject" -- paths…` and confirm the receipt contains the new SHA and the commit has `Refs: #N`. Report actual evidence. Keep local databases, credentials, and real assignment content off GitHub.
   When product behavior, usage, or the development workflow changes, review and update the affected documentation in the same PR. When a design trade-off needs explaining, record the reason and link to the relevant implementation or tests.
5. **Submit the PR.** After obtaining the local SHA, review every change against `origin/main` and the issue's acceptance criteria. Split out independent results. Run `pnpm harness commit push`, then its returned `next` command, `pnpm harness pr submit --issue N`.
6. **Follow through to merge.** Submission watches the PR. Inspect failed checks, fix on the same branch, verify, push, and resume with `pr watch N --finish`. Sync with `origin/main` and reverify when behind. Resume interrupted work by PR number. If `local.status` is `pending`, address the reason and run `local.next`. Report a merge only on `outcome: merged` with a merge SHA. Identify the blocker if another person's approval, permission, or decision is required.
7. **Report from receipts.** Post one result comment with links on each issue and close it once resolved. Continue until each result reaches the requested stage. Report the issue, PR, merge SHA, and actual verification for each. Read back an uncertain external write before retrying it.

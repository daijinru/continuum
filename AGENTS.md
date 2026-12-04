# Working on Continuum

**English** | [简体中文](AGENTS.zh-CN.md)

Start with `pnpm harness status`. To understand or change product behavior, follow the [developer handoff](docs/development-handoff.md). To deliver a change, follow the [repository harness](docs/harness.md).

**Release requests.** When the user asks to publish a version (for example, “发版”), run `pnpm harness release` and report the verified tag and public Mac download from its receipt. See [release and recovery](docs/harness.md#publish-a-release).

**Deliver repository changes to main by default.** A request to change code, tests, docs, or collaboration rules authorizes committing, pushing, opening or updating a PR, and merging under branch protection. Stop at an explicitly requested stage such as local edits, commit only, draft, review only, or hold for merge. Answer read-only investigations directly.

**Write commit messages and GitHub issues primarily in English**, including issue titles, bodies, and delivery comments. Preserve original quotations, UI labels, and error text when they help identify or verify the issue.

1. **Split before opening issues.** Identify results that can ship and be tested independently. For multiple requests or a broad improvement, tell the user the outcomes, acceptance checks, and delivery order, then proceed. Give each result one issue, branch, and PR. Keep its frontend, backend, tests, and instructions together. For umbrella issues, dependencies, or separate results discovered later, follow the [splitting examples](docs/harness.md#split-a-request).
2. **Claim each result.** Work within the user's request. Look for a matching issue and reuse it, or create one. Name the intended outcome in the title and describe the background and acceptance checks in the body. Read the issue and recent commits to confirm the scope.
3. **Work on one result at a time.** Inspect the checkout. Branch from the latest `origin/main`, or resume the issue’s existing branch and PR. Stage only changes for this issue. Use `git add -p` for mixed files. Avoid `git add .`, resetting the checkout, or clearing someone else’s index.
4. **Verify before committing.** Run the relevant checks and inspect `git diff --cached`. Run `pnpm harness commit create --issue N "English subject" -- paths…` and confirm the receipt contains the new SHA and the commit has `Refs: #N`. Report actual evidence. Keep local databases, credentials, and real assignment content off GitHub.
   When product behavior, usage, or the development workflow changes, review and update the affected documentation in the same PR. When a design trade-off needs explaining, record the reason and link to the relevant implementation or tests.
5. **Submit the PR.** After obtaining the local SHA, review every change against `origin/main` and the issue's acceptance criteria. Split out independent results. Run `pnpm harness commit push`, then its returned `next` command, `pnpm harness pr submit --issue N`.
6. **Follow through to merge.** Submission watches the PR. Inspect failed checks, fix on the same branch, verify, push, and resume with `pr watch N --finish`. Sync with `origin/main` and reverify when behind. Resume interrupted work by PR number. If `local.status` is `pending`, address the reason and run `local.next`. Report a merge only on `outcome: merged` with a merge SHA. Identify the blocker if another person's approval, permission, or decision is required.
7. **Report from receipts.** Post one result comment with links on each issue and close it once resolved. Continue until each result reaches the requested stage. Report the issue, PR, merge SHA, and actual verification for each. Read back an uncertain external write before retrying it.

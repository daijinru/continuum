# Repository development harness · v1

**English** | [简体中文](harness.zh-CN.md)

The harness serves maintainers and coding agents working on `daijinru/continuum`. [AGENTS.md](../AGENTS.md) sets the collaboration rules. `scripts/harness.ts` operates on the Git index, commit SHAs, and GitHub issue numbers. Run `pnpm harness --help` in the repository. For machine-readable JSON without the pnpm banner, run `node scripts/harness.ts …`.

Write commit messages, issue titles, descriptions, and delivery comments primarily in English. Quote original UI labels, user wording, and diagnostics when their exact text matters. Describe what the user should gain and how someone can verify it.

## Split a request

Write one acceptance condition per outcome before opening issues. If an outcome can be verified and used while another is postponed, ship it separately.

| Request | Delivery |
| --- | --- |
| Collapse repeated approvals in main chat and show sent messages immediately | Two PRs. Test consecutive approvals for the first and a slow response for the second. |
| Show a sent message immediately and keep one copy after confirmation | One PR. Optimistic display, acknowledgment, and deduplication tests cover the same send. |
| Improve related records in chat, assignment management, and delivery list borders | Three PRs. Verify long-title expansion, the management entry point, and the list borders separately. Deliver shared styles with their first consumer. |

Find or create one issue per outcome. Use an existing umbrella issue to link and track the individual issues. Give each PR its own `Closes #N`. Use ordinary links for dependencies. Close the umbrella issue after checking all outcomes.

For work that needs a handoff across PRs, keep a short plan under [docs/plans/](plans/). Record the decisions, open questions, and issue links. Keep each outcome’s delivery status on its issue, and link final evidence when the plan is complete.

Deliver sequentially in the current checkout. Merge prerequisites before branching from the updated `origin/main`. Add newly discovered independent outcomes within the request to the delivery list. Before committing, check how every change supports the current issue.

## From issue to delivery

For a clear change request, check open issues as soon as `status` returns. Reuse a match or open an issue describing the requested outcome and how to verify it. Once you have its number, investigate the implementation, choose an approach, and start work on the issue’s branch. For multiple independent outcomes, [split the request](#split-a-request) first. Answer read-only questions directly.

```sh
pnpm harness status
pnpm harness issue list open
# Only if no open issue matches:
pnpm harness issue create "Show the next reminder time in main chat" < issue-body.md
# Read the issue you reused or created (42 in this example).
pnpm harness issue show 42
```

An issue can be plain prose. For example, “When I ask about a reminder, show its next scheduled local time. Verify a weekday reminder from main chat without starting a new run.” `issue show` returns its body, the first 100 comments, the total comment count, and matching local commits with `Refs: #N`. Lists contain up to 50 issues and exclude PRs. Reads use the public GitHub REST API and fall back to local `gh` for rate limits. Creating, commenting, closing, and reopening require authenticated `gh` with the corresponding repository permissions. For authentication failures, run `gh auth login -h github.com` locally. Keep tokens out of the repository.

```sh
git fetch origin main
git switch -c codex/42-reminder-time origin/main
# After implementation, inspect the changes and stage only this issue's hunks.
git add -p -- apps/api/src/service.ts
git diff --cached
pnpm test
pnpm harness commit create --issue 42 "fix: show the next reminder time in chat" -- apps/api/src/service.ts
pnpm harness commit log --issue 42
pnpm harness commit show HEAD
```

`pnpm test` runs the offline Node suite under a new [private temporary directory](../scripts/test-suite.ts). When the runner exits normally or reports a test failure, it removes that directory, including any remaining fixture databases. Standalone commands and opt-in live benchmark workspaces keep their own lifecycles.

The declared paths must match the entire index. A partially staged file contributes only its staged hunks. Paths are relative to the repository root. Declare both old and new paths for a rename. The harness verifies the issue online and writes `Refs: #42` into the commit. Supplying a PR number aborts the commit.

```sh
pnpm harness commit push
pnpm harness pr submit --issue 42
pnpm harness issue comment 42 < delivery.md
# Closes #42 automatically closes the issue on merge. Otherwise close it after verification.
# If the problem recurs:
pnpm harness issue reopen 42
```

Push sends the current work branch to the target repository. It excludes main/master and never force-pushes. Publishing, commenting, and closing are separate operations. In the delivery comment, describe the user-visible change, checks actually run, relevant commit links, and remaining limitations. Creation and comment receipts include GitHub URLs. A network failure may occur after a remote write. Check `issue list` or `issue show` before retrying.

## Publish a release

Run `pnpm harness release` when asked to release. Use an authenticated GitHub CLI with Actions access, Git push access to origin, Python 3.9 or newer, and curl. You can run it from a work branch with local edits. It selects the commit from remote `main` and pushes a lightweight tag directly to GitHub.

A fresh release takes the next `vYEAR.MONTH.NUMBER` using the calendar in Shanghai. If the newest tag is unfinished, the command finishes that release first, even if main has advanced. If the main commit is already published, it verifies its existing download. To return to a specific existing tag after an interruption, run `pnpm harness release --resume TAG`. A failed, cancelled or timed-out Actions build gets one retry per invocation on the same tag. If it still fails, inspect the linked run.

Report success on `outcome: verified`. The receipt identifies the commit and release and includes the public ZIP URL, byte count, SHA-256, and app version read from the downloaded bundle.

## Checks and auto-merge

Review the full diff against the acceptance conditions. `commit push` and `pr submit --issue N` both update `origin/main` and check every new non-merge commit, including commits merged from another work branch. Each must have exactly one `Refs: #N` trailer for the same issue. Commits already on main are excluded. On failure, inspect the named SHA with `pnpm harness commit show SHA` and put each result on its own branch.

New PRs link their issue with `Closes #N`. When reusing a PR, the harness keeps its description and adds a missing link. Before enabling auto-merge it checks which issues GitHub will actually close. Only the current issue may be closed. Use ordinary links for umbrella issues, dependencies, and background. Stop before `pr submit` on a review-only request.

The active main ruleset requires a PR and six checks from GitHub Actions (app ID `15368`): `lint`, `typecheck`, `approvals`, `restart-recovery`, `duplicate-execution`, and `doc-links`. The [PR workflow](../.github/workflows/pr-lint.yml) runs each check on the proposed merge. New pushes trigger fresh results. The harness checks that main requires all six from GitHub Actions, verifies the pushed HEAD, and requests native auto-merge for the current branch’s PR without an administrative bypass. Other PRs receive checks and can request auto-merge separately. If required, sync a branch that is behind main and reverify the result.

The `doc-links` job checks local destinations and headings in tracked Markdown on every PR, including code-only changes. To reproduce it from the repository root, put lychee 0.24.2 on your PATH and run `bash scripts/check-doc-links.sh`. An error identifies the referring document, line and target.

After requesting auto-merge, `pr submit` polls the current PR HEAD every 15 seconds. It waits for check registration, queued checks, and GitHub’s merge confirmation even after checks pass. Changes go to stderr and the final receipt to stdout. Success requires GitHub to confirm `MERGED` into main with a `mergeCommit.oid`. Run feature-specific verification in addition to the required checks.

The submitting development session owns follow-up. `pnpm harness pr watch N` follows the PR read-only from any checkout. Here `N` is the PR number. Resume delivery and local cleanup with `pnpm harness pr watch N --finish`.

- **checks_failed** includes job names, conclusions, and links. Read the job or run `gh run view <run-id> --log-failed`. Fix code on the existing branch, verify, commit, and push. Rerun a failed job when you have identified a transient infrastructure failure. Resume watching the same PR's latest HEAD.
- **behind** or **conflicts** means sync the work branch with `origin/main`, resolve conflicts, verify, push, and resume. For **auto_merge_off**, check why it was disabled and rerun `pr submit --issue N` from the original branch if delivery should continue.
- **review**, **draft**, **closed**, or a wrong base returns a nonzero receipt. Check the necessary approval or intended stage. Transient reads back off. Three consecutive read failures or 30 minutes without progress return control to the session for diagnosis. Resume after addressing the cause.

## Branch cleanup

GitHub’s **Automatically delete head branches** setting deletes eligible same-repository source branches after merge. Local branches and protected refs have their own lifecycle. The default branch is main.

On a confirmed merge, `pr submit` switches the current checkout to main, fast-forwards to an `origin/main` containing the merge, and cleans up local branches. The `local.cleanup` receipt lists removed and retained branches. A local branch whose remote still exists remains for a later cleanup.

If the checkout has moved to another task, local edits would be overwritten, main cannot fast-forward, or the network fails, the merge SHA still identifies the remote merge. The receipt reports `outcome: merged` and explains `local.status: pending`. Resolve the cause and run the `pnpm harness pr watch N --finish` command in `local.next` from the original PR branch or main. Local completion returns `local.status: complete`.

```sh
pnpm harness branch cleanup --dry-run   # Preview retained and eligible branches
pnpm harness branch cleanup             # Apply cleanup
```

When idle branches exist, the harness refreshes remote refs and checks GitHub’s merge records. It attempts `git branch -d` only after the remote branch disappears, the local tip matches the merged PR tip, and that commit is in the default branch. Checked-out branches, main, and master are retained. Retry after network failures.

If this Mac previously ran cleanup every five minutes, `pnpm harness branch auto off` removes the checkout’s login item and dedicated script copy. Confirm with `pnpm harness branch auto status` that `installed` and `loaded` are both false. On-demand cleanup runs the repository script directly.

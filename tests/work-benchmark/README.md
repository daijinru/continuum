# Practical assignments

Use the same generated project and business request for each run. All customers, documents and transactions are fictional. Keep logs, databases and workspaces on your machine.

| IDs | Work | What the grader checks |
| --- | --- | --- |
| [01–08](operations.mjs) | Shipment status, payments, room conflicts, restocking, campaign conversions, support deadlines, procurement, dispatch | Latest events, ties, refunds, time zones, working intervals, inclusive boundaries, optimal costs and capacity |
| [09–16](office.mjs) | Meeting actions, launch plan, vendor evidence, release notes, support handoff, approved edits, archive manifest, waitlist | Corrections, dependencies, evidence dates, exclusions, redaction, version conflicts, ordering and all required files |
| [17–20](development.mjs) | Contract prices, reservations, rounding, retries | A prescribed single-token fix with unchanged tests and surrounding bytes |
| [21–23](settlements.mjs) | Merchant settlement, metered billing, expense conversion | Eligible refunds, corrected readings, price tiers and signed half-cent conversions |
| [24–25](allocations.mjs) | Shared charges and stock recalls | Largest remainders, merged weights, revised lot dates and warehouse balances |
| [26–28](decisions.mjs) | Store eligibility, release readiness and meeting actions | Conflicting records, effective dates, withdrawals and replacement decisions |
| [29–30](publications.mjs) | Customer bulletin and event invitations | Current approvals, seat priorities, source records and disclosure limits |
| [31–33](planning.mjs) | Cold storage, classroom bookings and studio production | Expiry dates, holds, turnaround time, dependencies and unavailable intervals |
| [34–35](bookings.mjs) | Freight loading and group reservations | Capacity on each leg, maximum income, tie breaking and immediate promotions after cancellation |
| [36–40](repairs.mjs) | Parking fees, feed selection, downtime, meter corrections and pickup approvals | Two related source fixes and an intact test suite |

## Run locally

Run `node --test tests/work-benchmark/*.test.mjs` to check grading and reproduce the nine failing programs and their known fixes offline. These tests also run under `pnpm test`.

The original twenty remain the default. Additional assignments require explicit IDs such as `--tasks 21` or `--tasks 24,25` on each lane. Selection follows catalog order. Unknown and repeated IDs are rejected before launch. Each reconciliation (21–25) uses three synthetic sources and needs both a JSON report and a CSV detail file. [Reference tests](reconciliation.test.mjs) recompute all five answers from the inputs. [Grading tests](catalog.test.mjs) reject missing or incorrect files, changed sources and extra output, including after approval. Keep results for these tasks separate from the six-task pilot.

Assignments 26–30 pair an internal JSON decision record with a text for a specific audience. [Evidence tests](evidence.test.mjs) derive both files directly from the three inputs for each case. [Negative controls](decisions.test.mjs) replace citations, drop rows, disclose private text and vary the ordering to check that approval cannot hide mistakes.

For 31–35 a plan must agree with its CSV detail, including resources left over and decisions at exact capacity or time limits. [Independent calculations](capacity.test.mjs) reconstruct each plan from the three source tables. [Grading tests](planning.test.mjs) check invalid plans even with a successful review.

For 36–40, change a single operator or method name in each of two source files. [Fixture tests](repairs.test.mjs) run the original local suite with each possible combination of reference patches. Each partial repair must fail. [Grading tests](repair-grade.test.mjs) reject changes outside the expected edits, including a change to the tests. Select a case with e.g. `--tasks 36`. Keep these measurements separate from the original single-file tasks.

[Receipt replays](replay.test.mjs) send each non-code business prompt through the named Bot route in a fresh local project. Both provider adapters are replaced with offline writers. The checks compare the product receipt with the external file grader for correct references and selected corruptions, including a misplaced clause. A valid receipt alone cannot establish business correctness. File names listed only inside the archive manifest do not become protected sources. Run this without model quota using `node --test tests/work-benchmark/replay.test.mjs`.

### Controlled recovery

Run a separate exercise only with `node tests/work-benchmark/live.mjs --live --user-settings --lane team --tasks 08 --revision-drill`. This consumes model quota. It asks the writer to transcribe a [synthetic dispatch draft](revision.mjs) containing one wrong assignment. The original business rules still apply to the review. Only an exact reproduction, an independent rejection and a matching project revision offer allow one confirmation for `result.json` in the disposable workspace. A correct first file or an unavailable revision does not demonstrate recovery.

The first attempt retains its own grade, receipt, time, call count and tokens in `first`. The outer measurements include the whole exercise. Count each invocation in `usage` once. A successful drill requires an actual repair, a recheck, a correct final file and an approved receipt. These follow-ups have their own purpose and do not count as transport retries. Keep the drill in its own JSONL file. Comparisons reject mixed ordinary and drill samples. The original five lanes never request a revision.

### Live measurements

Live runs send generated material to the signed-in CLIs and use model quota. Start with one ID per command. Remove `--tasks 01` for all twenty or use a comma-separated list such as `--tasks 05,17`. Each command emits one JSON line per case and exits nonzero if any case fails.

```sh
node tests/work-benchmark/live.mjs --live --user-settings --lane codex --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane claude --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane bot --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane team --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane auto --tasks 01
```

Omit `--user-settings` to keep terminal Claude overrides. Each attempt uses a new temporary folder. Use `--keep` only for local investigation. It prints a private path and retains files and any team database there until you remove them. No real project or assignment is required. Treat all generated code as untrusted.

## Interpret results

- The [solo runner](solo.mjs) invokes one production CLI adapter with a fresh thread and no Bot planning. Claude Code has file tools. Codex uses its workspace sandbox. This compares the configurations available to Continuum users.
- The [Continuum runner](team.mjs) uses a fresh project and two eligible Bots. Odd IDs use a Codex writer, even IDs a Claude Code writer. The other provider can only read. Main Bot uses the default Codex planner. `bot` addresses the writer directly. `team` asks Main Bot for sequential writing and independent review. `auto` sends just the business request. All three use normal messages without attachments. The writer, reviewer and direct CLIs use standard model selection. Worker budgets, tools, planning and routing remain live.
- [Grading](grade.mjs) checks the resulting files independently. JSON compares parsed values including array order. Text permits CRLF and one optional final newline. Unexpected files, changed inputs, symlinks and files over 256 KiB fail. Source patches must match the known repair. The grader never executes submitted code.
- `artifactPass` measures correctness. `pass` also requires completion, a result receipt in Continuum, and a real handoff with explicit approval for teams. Code tasks in `auto` and `team` also require independent review and a successful pinned test in the project sandbox. Direct CLIs and named single Bots have no such team check. Use artifact correctness across all five and compare full acceptance between team and auto. `fileChecks` lists product checks separately.
- Keep failures, timeouts and blocked assignments. Four minutes covers polling or a direct turn. Startup, outstanding calls and shutdown can add time. `ms` measures end-to-end time. Per-call timing begins at model selection for Continuum. Usage includes planning. Cached reads are part of input. Missing data stays null. [Final usage](usage.mjs) discards interim token counters from calls still running at a timeout or a stop for user input. This also applies when comparing older results. Earlier completed calls, attempts, failures and elapsed time are retained. The run total and token saving stay unknown until all counts are final. A retry is another measured attempt within the same failed model operation. Separate decisions, corrections, rechecks and recoveries have their own purposes. Provider-internal retries may be invisible. Token counts cannot establish price or remaining account quota.

For one Bot working on software, `check: "observed-pass"` records a matching managed sandbox test after the last recorded edit. This requires the command fingerprint from the same execution and a successful exit. The latest matching failure or block stays visible. Missing or stale evidence cannot establish a pass. An observed pass grants no team review or reserved acceptance credit. Older single-Bot records always reported `missing`. Retain those records when auditing their evidence separately.

## Inspect the calls

`configuredWriter` is the nominated provider. `writer` and `writerActor` identify the observed writer when all writer calls agree. In older rows `writer` represents the configured provider. Use actual `usage` entries for comparisons across versions. An initial read-only research step does not count as the independent review of a later deliverable.

Each call records `purpose`, `attempt` and `retry`. For instance, `status` and `plan` are distinct operations. A `file-plan` call asks about one already eligible writer. If the answer needs broader planning, a separate `plan` call is also counted. Report both calls and their combined time and tokens. `document-confirmation` asks the planner to confirm a work type. `verdict-confirmation` asks the original reviewer to clarify their verdict. A model fallback after rejection increments the attempt within that call. The scoped trace holds no prompts or replies. Without a trace, a planner's purpose and attempt are unknown. Legacy retry flags remain as originally recorded. Do not pool them with the new definition. A grading error preserves returned usage and fails both acceptance checks.

On instrumented Claude Code executions, `providerRetries` counts top-level CLI retry notifications observed before the run ended. `longestRetryGapMs` is the longest interval from the preceding top-level event or run start to such a notification. It includes work with no emitted events and cannot measure network latency. Zero means no notification was observed. A timeout may cut observation short. Missing measurements stay unknown, including legacy rows and planner calls. Keep these counts separate from `retries` across application attempts. No request or error payload is retained.

## Repeat a controlled comparison

Start with 01, 05, 09, 12, 14 and 20. Rotate lane order. Use `--trial 1`, then 2 and 3 with the same revision and CLI settings. Save stdout to private JSONL files outside the repository. Run `node tests/work-benchmark/compare.mjs /path/to/trial-*.jsonl` offline. The same task, trial and lane cannot occur twice.

Use one clean revision per report and one stable input fingerprint per task. Different tasks can have different inputs. If the CLI detects drift, it exits with a nonzero status and lists `conflicts` in JSON. Lane totals are withheld and otherwise eligible pairs show `mixed-scope`. Separate the records by build and input version, then rerun the offline comparison. Keep unmatched and failed runs with their own build.

[Comparison](compare.mjs) reports raw outcomes for every lane and pairs by task and trial. It checks the clean revision, business prompt, files, reference answers, grading code, settings mode and actual role and model choices. Claude Code reports no effort. Codex needs a reported effort. A different writer, fallback or model remains visible as an unpaired observation. `teamVsAuto` sums auto minus team over matched pairs only. Report their count alongside any timing or usage differences. These small public fixtures measure the sampled workflows. Repeat on unseen work before generalizing.

### Read matched outcomes

Use `matched.all` for the same task and trial pairs as `teamVsAuto`. The `single` and `team` subsets separate autonomous solo work from work that retained a team. Compare each side's file and full pass counts against the same pair count. Failed and timed-out attempts with a matching writer remain in that count. Report raw lane coverage as well, especially if the writer changed. A positive reduction percentage means the autonomous route used less than the specified team. Durations use mean elapsed time. Token percentages use total reported tokens. A missing time suppresses the time comparison. A missing invocation total, inconsistent sum, or missing run total suppresses the token comparison. No percentage is available without a nonzero baseline.

`matched.slots` lists exclusions, check and review states, and expected roles with no observed call. A missing reviewer after a writer timeout is different from an intentional solo route. New runs state whether the task requires a project check. Older runs without check evidence leave that requirement unknown. A mixed build or input scope suppresses the entire matched report.

### Check readiness before expanding the task set

Run `node tests/work-benchmark/pilot.mjs /path/to/trial-*.jsonl` offline. Use the six assignments and the three trial numbers above. The command expects exactly 90 unique observations. Invalid or duplicate records fail the command. The JSON report lists missing observations, changed inputs, mixed revisions, unexpected routes, missing roles, model or effort changes and missing acceptance evidence. The command returns a nonzero status until the quality checks pass. It consumes the original scores and does not invoke a model or rerun any submitted code.

Read the raw file and full completion counts for each task. Both team routes need at least one complete success per task and must match or beat the nominated writer's direct and single Bot counts on both measures. Autonomous work must also match or beat the specified team. Keep the other direct provider visible even when its score differs. Every team handoff needs an independent reviewer and passing verdict. The development task requires its project check and review on both planned routes, even for older observations that omit the check requirement. An intentional single Bot baseline does not claim this review.

The autonomous mean of 45 seconds or less and a reduction of at least 30 percent in reported tokens relative to the specified team are separate goals. Missing measurements yield null for the affected goal. These figures cannot establish remaining account quota.

# Twenty practical assignments

Use the same generated project and business request for each run. All customers, documents and transactions are fictional. Keep logs, databases and workspaces on your machine.

| IDs | Work | What the grader checks |
| --- | --- | --- |
| [01–08](operations.mjs) | Shipment status, payments, room conflicts, restocking, campaign conversions, support deadlines, procurement, dispatch | Latest events, ties, refunds, time zones, working intervals, inclusive boundaries, optimal costs and capacity |
| [09–16](office.mjs) | Meeting actions, launch plan, vendor evidence, release notes, support handoff, approved edits, archive manifest, waitlist | Corrections, dependencies, evidence dates, exclusions, redaction, version conflicts, ordering and all required files |
| [17–20](development.mjs) | Contract prices, reservations, rounding, retries | A prescribed single-token fix with unchanged tests and surrounding bytes |

## Run locally

Run `node --test tests/work-benchmark/*.test.mjs` to check grading and reproduce the four failing programs and their known fixes offline. These tests also run under `pnpm test`.

Live runs send generated material to the signed-in CLIs and use model quota. Start with one ID per command. Remove `--tasks 01` for all twenty or use a comma-separated list such as `--tasks 05,17`. Each command emits one JSON line per case and exits nonzero if any case fails.

```sh
node tests/work-benchmark/live.mjs --live --user-settings --lane codex --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane claude --tasks 01
node tests/work-benchmark/live.mjs --live --user-settings --lane team --tasks 01
```

Omit `--user-settings` to keep terminal Claude overrides. Each attempt uses a new temporary folder. Use `--keep` only for local investigation. It prints a private path and retains files and any team database there until you remove them. No real project or assignment is required. Treat all generated code as untrusted.

## Interpret results

- The [solo runner](solo.mjs) invokes one production CLI adapter with a fresh thread and no Bot planning. Claude Code has file tools. Codex uses its workspace sandbox. This compares the configurations available to Continuum users.
- The [team runner](team.mjs) sends Main Bot the same brief with assignment and review instructions. It also attaches a copy for handoff. The two eligible Bots share one project. Odd IDs use Codex to write, even IDs use Claude Code. The other provider reviews read-only. Development tasks also authorize the fixture test in the project sandbox.
- [Grading](grade.mjs) checks files independently of model claims. JSON compares parsed values including array order. Text permits CRLF and one optional final newline. Unexpected files, changed inputs, symlinks and files over 256 KiB fail. Source patches must match the known repair. The grader never executes submitted code.
- `artifactPass` measures files. `pass` also requires a completed run. Teams require the requested handoff, a result receipt and explicit approval. Code teams must also pass the pinned test. `fileChecks` shows document checks recorded by the product independently of the grader. An empty list means no recorded checks.
- Keep blocked, timed out and failed attempts in the denominator. Report retries separately. The four-minute target covers solo turns and team polling. Startup, outstanding API calls and shutdown can add time. `ms` includes planning and review. `tokens` sums reported usage for the lane including planning where available. Missing totals are null. Different providers count cached context differently. Token totals do not establish price.
- Use the same revision and account settings for a comparison. These are small, fixed tasks with public reference answers. They measure sampled workflows, not general model quality. Repeated runs, model routing, account limits and concurrent load can affect results.

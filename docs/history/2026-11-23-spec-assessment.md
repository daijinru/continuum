# Continuum V1.0 acceptance assessment · 2026-11-23

**English** | [简体中文](2026-11-23-spec-assessment.zh-CN.md)

**Assessment date: 2026-11-23.** Against `continuum-implementation-spec.md` (2026-11-20), especially §1.3 and §13, the demo worked with a fresh data directory. Startup from the default data directory failed and the browser acceptance run was intermittent. Overall acceptance did not pass on that date.

The original specification cited in this assessment is unavailable in this checkout.

## Results by requirement

| Scope | Evidence recorded |
| --- | --- |
| §3–4 Engineering and storage | Web, API, in-process worker, shared contracts, and two adapters were present. Five SQLite migrations ran on an empty database. Native SQLite and Node’s test runner were accepted alternatives to the suggested stack. |
| §5–6 Execution and events | The full demo passed. The live adapter included generated types, stdio handshake, thread continuation, approvals, and reconciliation through thread reads. The CLI was unavailable in this environment, so live events, files, and continuation were not reverified. |
| §7–8 Stories and briefings | Tests covered evidence upgrades and downgrades, duplicates, out-of-order events, snapshots, read cursors, and quiet states. A failure discovered during reconciliation disappeared from the current risk story. Novelty was fixed at 1. |
| §9 Inbox | Tests covered version conflicts, repeated decisions, deferral, denial, expiry, disconnects, and manual reconciliation. Demo approval passed end to end. Real requests still needed joint acceptance with the target CLI. |
| §10 Scheduling and recovery | Leases, daily quotas, backoff, pause, and restart idempotency were tested. Demo approvals recovered with the original path. Moving the project and database prevented startup recovery. |
| §11–12 API and UI | Playwright exercised the main workflow, mobile width, theme, console errors, and SSE cursor replay. Goal details included criteria, stories, artifacts, and schedules. Stories were still a flat list without milestone grouping (`apps/web/src/Goals.tsx:309–317` at the time). |
| §13 Deliverables | README, architecture, API, protocol, decisions, implementation log, historical report, and seven captures were present. Optional model-assisted copy editing was outstanding and non-blocking. |

## Findings in priority order

1. **Blocking: a stale workspace path prevented API startup (§1.3 C, §10, §13.5).** The default database contained one `waiting_approval` run and one pending request pointing to the missing pre-move `…/kl-fa/outputs/continuum/.local/demo-project`. A consistent backup exited with code 1 before listening. The message read “目录不存在或无法访问” (directory missing or inaccessible). The call chain in `apps/api/src/` was `server.ts:38 → service.ts:490 → service.ts:78 → db.ts:130`. The assessment called for per-run recovery isolation, continued settings access, explicit reauthorization, and tests for moving a pending run. Old approvals should expire before dispatch can use the new path. Follow-up verified on 2026-12-04 using a temporary database: after the project moves, the API serves history, expires the old approval and keeps a single run. [Recovery regression](../../tests/recovery.test.ts)
2. **High: a reconciled failure did not create a risk story (§7, §10).** A temporary database received `run.started → system.disconnected → system.reconciled(status=failed)`. The final run state was failed, while its only story was `change / reported`. The connection story key was reused and classification ignored the reconciled terminal state (`packages/briefing/src/index.ts:36–41,54–89`). The recommended checks extended from run state to briefing and goal health. The [recovery regression](../../tests/recovery.test.ts) now checks that a reconciled failure appears as a disputed risk in the briefing.
3. **Pending: live Codex acceptance in the target environment (§5, §13.2).** `pnpm test:codex` reported `installed:false, ready:false` and ran no model task. The November 20 report documented a file write and same-thread continuation on CLI 0.169.1. The assessment requested fresh protocol and live validation once the target CLI and login were available. [Earlier test report](2026-11-20-test-report.md)
4. **Lower priority: importance and presentation (§7, §12).** Novelty was constant despite the specified weights (`packages/briefing/src/index.ts:91–97`). The cursor filtered read events but could not distinguish a new story from a new development in an existing story. The proposed work was a cross-cursor ordering test and milestone grouping in goal details.

## Commands and observations

The checks ran on macOS, Node v24.21.0, and pnpm 10.4.1 in an isolated copy with existing dependencies. Startup against the default database used a consistent SQLite `.backup`.

| Command or check | Result |
| --- | --- |
| pnpm install --frozen-lockfile --offline | Succeeded using cached dependencies. A cold network installation was outside this run. |
| pnpm db:migrate | Migrations 1–5 succeeded on an empty database. |
| pnpm typecheck, pnpm lint, pnpm build | All passed. |
| pnpm test | 13/13 passed. |
| pnpm test:e2e | 2/2 passed in the isolated copy, producing seven images. [Captures](../screenshots/) |
| PORT=4396 pnpm dev with new data | Home page returned HTTP 200. /api/v1/health returned ready:true. The service was stopped afterward. |
| CONTINUUM_DATA=&lt;backup directory&gt; node apps/api/src/main.ts | Startup exited with code 1 because of the stale path. |
| codex --version, codex login status, pnpm test:codex | The CLI was absent from PATH. The live acceptance script exited 1. |

For a temporary independent demo, use `CONTINUUM_DATA="$(mktemp -d)" pnpm dev` and open <http://127.0.0.1:4317/>. Pending tasks remain in the original database.

## Same-day recheck

- A separate checkout passed the offline frozen install, migrations 1–5, type checking, lint, all 13 Node tests, and the production build.
- The first browser run passed 1/2 tests (SSE replay). An unchanged rerun passed 2/2. The failure at `tests/browser/ui.spec.ts:54–56` selected a workspace by index. The “Add local folder…” option was selected while the required absolute path was empty. Asynchronous loading in `apps/web/src/Goals.tsx:30,81–89` changed the meaning of the index. The assessment recommended waiting for the named/value option and showing loading state.
- A read-only consistent backup of the default database reproduced exit code 1 before listening when started on `PORT=0`. `Service.recover` reported the missing directory.
- Adding disconnect and failed reconciliation events to an isolated demo reproduced the incorrect `change / reported` story although the run had failed.
- The live script again returned `installed:false, ready:false` and exited 1. Live approval, artifact creation, and thread continuation were unverified in this recheck.

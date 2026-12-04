# Verification report · 2026-11-20

**English** | [简体中文](2026-11-20-test-report.zh-CN.md)

Recorded on **2026-11-20** on macOS with Node.js 24.21.0, pnpm 10.4.1, Codex CLI 0.169.1, and local Chrome for Playwright.

| Command | Recorded result |
| --- | --- |
| pnpm install | Resolved and installed workspace dependencies and retained pnpm-lock.yaml. |
| pnpm db:migrate | Created or upgraded the database through migrations 1–5. |
| pnpm typecheck | TypeScript strict checks passed. |
| pnpm lint | ESLint passed. |
| pnpm build | TypeScript and the Vite production build passed. |
| pnpm test | All 13 tests passed. |
| pnpm test:e2e | Both tests passed, covering the browser workflow and SSE catch-up. |
| pnpm test:codex | Live task succeeded. File contents and event evidence matched. The second run reused the same thread and finished successfully. |
| pnpm dev | Served the home page and healthy API on 127.0.0.1:4317. |

## Verified behavior

- Two processes could not hold the same data directory. Real SQLite tests covered migrations, uniqueness, duplicate and out-of-order events, evidence upgrades, and a later failure superseding an earlier conclusion.
- Automated assertions covered same-goal concurrency, isolation between goals, rejection of cross-goal instructions, symlink replacement, out-of-scope paths, session checks, and request origins.
- Approval tests covered allowing, denying, deferring, double clicks, expiration, disconnects, version conflicts, idempotent retry, and audit. Isolated adapter fixtures covered user input and manual reconciliation.
- Scheduler tests covered pause, daily quotas, cooldown, lease competition and expiry, recognizing an existing run after restart, and retry limits.
- Briefing tests covered read cursors, repeated generation, historical snapshots, quiet states, and evidence order. Browser tests created and started a goal, inspected instruction history, switched theme, and checked a 390-pixel layout. The main workflow produced no page or console errors.
- A live task created a README in a temporary Git repository. Approval allowed one addition of that file. The resulting text was `Continuum scratch check`, with an artifact row and a verified briefing item. The following run retained the thread ID and received new turn and run IDs.
- In an early control, a denied write still produced a completed provider turn while the disk check failed. Final acceptance required terminal state, file contents, artifact association, and briefing evidence.

## Screenshots from the run

| Page | Captures |
| --- | --- |
| Daily briefing | [New results](../screenshots/today.png) · [Quiet after reading](../screenshots/today-quiet.png) |
| Goal details | [Goal and criteria](../screenshots/goal.png) |
| Inbox | [Awaiting approval](../screenshots/inbox-pending.png) · [Approval completed](../screenshots/inbox-completed.png) |
| Activity | [Expanded raw event](../screenshots/activity.png) |
| Settings | [Codex unavailable](../screenshots/disconnected.png) |

For the disconnected screenshot, the test service used an isolated PATH so it could not find Codex. The live connection test used the normal local environment. Dependency installation, live model access, local test ports, and headless Chrome ran with approval outside the restricted sandbox.

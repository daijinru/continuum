# Initial implementation and verification log

**English** | [简体中文](initial-implementation.zh-CN.md)

1. **Environment and database.** The CLI generated protocol files and pnpm installed nine workspaces. `pnpm db:migrate` created version 1. Two initial database tests passed.
2. **Local protocol and adapters.** Verified generated types, JSONL request IDs, and command and file approval responses. Type checking passed. In a temporary live project, first denied a write, then approved the specific README patch and checked the file on disk.
3. **Progress and briefings.** Added work-unit aggregation, evidence history, importance ranking, snapshots, historical evidence cutoffs, and the read cursor. Real SQLite tests covered late events, duplicate notifications, recovery after failure, and quiet periods.
4. **Inbox and background work.** Added optimistic locking, audits, input responses, manual reconciliation, controlled follow-up, leases, quotas, and restart recovery. Integration tests found a mismatched constraint column during startup. After the fix, new goals and scheduled jobs passed.
5. **UI and delivery.** The initial Chinese UI included responsive layouts, light and dark themes, and contextual instructions. Two Playwright tests passed and saved seven screenshots. All 13 server tests passed. The live API workflow persisted its results and kept the same thread for the second run. [Historical test report](2026-11-20-test-report.md) · [README](../../README.md)

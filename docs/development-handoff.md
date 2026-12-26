# Developer handoff

**English** | [简体中文](development-handoff.zh-CN.md)

For a change request, run `pnpm harness status` and reuse or create an issue before using this guide to trace product behavior. [Repository collaboration rules](../AGENTS.md)

## Why Continuum exists

Continuum is a single-user, local-first assignment workspace for macOS. Give it work once and return when it has a result, needs a decision, or hits a blocker. The design draws on the [Super-agent attention principle](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/000-philosophy.md).

- Use one natural-language conversation to give several assignments, ask about progress, and adjust preferences. Select a project when needed. Open assignment details to inspect an individual record.
- Lead with a readable report or an artifact the user can open. Show what happened and what needs their attention. Keep execution evidence available on demand.
- The graphite UI uses a narrow sidebar, a fixed composer, and a compact message stream. Typography, spacing, and dividers establish hierarchy. [Design decision and screenshots](../design-demos/macos/direction-approved.md)

## One message, two assignments

> Watch GitHub Trending for new tools ordinary people can use. Tell me when something is worth trying. Also remind me on Friday morning to prepare for the weekly meeting.

The watch sends a message when it finds a worthwhile tool. A request for a daily report promises delivery even on a quiet day. The Friday reminder goes straight to chat at the scheduled time without starting Codex.

**Check progress** summarizes the stored records. Reply “fewer plugins next time” beneath a recommendation to change just the watch. If both assignments are active and “pause it” is ambiguous, ask which one. Record a failed read as a failure. Recheck state and preferences before delivering.

## Find the implementation

Each long-term assignment in chat is a `Goal`. An `AgentRun` is an execution attempt. Codex thread and turn IDs identify executor context. Delivery to chat follows the assignment’s notification agreement.

| Behavior | Where to start |
| --- | --- |
| Voluntary group participation | [Participation](../apps/api/src/participation.ts) honors explicit mentions and local rules before an optional [model assessment](../apps/api/src/main-model.ts). Only a match backed by words in this message can volunteer. [Grant revisions](../migrations/083_context_volunteers.sql) invalidate stale choices before dispatch. Verify model accounting with [Claude fixtures](../tests/claude.test.ts), and races and role boundaries with [Bot tests](../tests/bots.test.ts). |
| Persistent group chats | [Group chat](../apps/web/src/GroupChat.tsx) shares the paged conversation viewport. [Group intake](../apps/api/src/bot-groups.ts) scopes planning to opted-in members, checks membership again after planning and sends explicit mentions through the existing queue. [Group receipts](../migrations/070_bot_groups.sql) let the scheduler resume work without adding results to Main chat. |
| Automatic teams in main chat | [Interpretation](../apps/api/src/main-model.ts) proposes roles and stages in one call. [Intake](../apps/api/src/main-conversation.ts) preserves the request across project selection. [Dispatch](../apps/api/src/bot-tasks.ts) rechecks eligibility and shares earlier results with later stages. An intermediate question stops dispatch until an explicit continuation keyed to that run. [Bot tests](../tests/bots.test.ts) cover restarts and stale decisions offline. `node tests/team-live.mjs --user-settings` uses both CLI accounts and a generated read-only project. Omit the flag to use terminal overrides for Claude. |
| Project acceptance checks | [Project settings](../apps/web/src/ProjectTest.tsx) save an exact argument vector. [Reservation](../apps/api/src/project-checks.ts) binds the plan to the grant ID so revocation cannot silently remove the test requirement. [Desktop confirmation](../scripts/authorize-desktop-test.ts) requires a private local file outside the project, separate from the HTTP session. The [Codex adapter](../packages/codex-adapter/src/check.ts) accepts no tool-supplied overrides. Check the [runner tests](../tests/project-checks.test.ts) and [delivery cases](../tests/bots.test.ts). |
| Built-in Main Bot | [Settings](../apps/api/src/main-bot.ts), [chat and filtering](../apps/api/src/usage.ts) and new assignments read the built-in Bot’s provider. [Upgrades](../migrations/054_one_executor.sql) keep the work executor to preserve folder access compatibility. The singleton stays outside the custom Bot catalog. Test [routing and isolation](../tests/bots.test.ts). |
| Private project knowledge | [Study inputs](../apps/api/src/bot-study.ts) come from successful direct turns after consent. The [worker](../apps/worker/src/index.ts) claims each input once and runs a metered summary outside the dispatch loop. [Project boundaries](../migrations/084_bot_study.sql) clear consent on grant changes. Check source validation, consent races and corrections in [Bot tests](../tests/bots.test.ts). |
| Private Bot preferences | [Learning rules and user controls](../apps/api/src/bot-learning.ts) accept a closed set of choices at dispatch or acknowledged steering. Keep preferences out of shared profiles. Test thread invalidation, source boundaries and scope with [Bot tests](../tests/bots.test.ts) and [browser flows](../tests/browser/bot-work.spec.ts). |
| Bot skills, tools and connector permissions | [Tool grants](../apps/api/src/tool-library.ts) bind a Bot to one revision. [Codex extensions](../packages/codex-adapter/src/extensions.ts) recheck the grant on each call and use only existing readers and checks. Test with `tests/run-approvals.test.ts`. [Shared skills](../apps/api/src/shared-skills.ts) refresh linked profiles and their CLI revisions atomically so dispatch reads only the selected profile. [Bot capabilities](../apps/api/src/bot-capabilities.ts) track settings independently of conversation history. The [dispatcher](../apps/api/src/service.ts) checks them again before reusing a CLI thread. Apply [source restrictions](../apps/api/src/bot-connectors.ts) at subscription, intake and dispatch. [Disconnection](../migrations/072_bot_connector_revocation.sql) removes explicit grants even when reconnecting reuses the repository ID. Verify with `tests/bots.test.ts` and `tests/connectors.test.ts`. |
| Bot setup, working folders and session continuity | Start with [the editor and first task](../apps/web/src/Bots.tsx), [profile updates](../apps/api/src/bots.ts) and [folder validation](../apps/api/src/bot-folders.ts). Run [Bot regressions](../tests/bots.test.ts) and [browser coverage](../tests/browser/bots.spec.ts). |
| Bot appears in the sidebar but its conversation fails to open | [Bot detail](../apps/api/src/bots.ts) queries `bot_folder_errors` even for empty chats. Some development profiles recorded v52 without that table. [Migration 55](../migrations/055_bot_folder_errors.sql) adds it on startup. See the [v54 upgrade regression](../tests/bots.test.ts). |
| Add an external event source or diagnose a missing subscription trigger | Start with the [provider interface](../apps/api/src/connectors/provider.ts) and register the provider in [Connectors](../apps/api/src/connectors/index.ts). The [GitHub module](../apps/api/src/connectors/github/) and its [sanitized example](../apps/api/src/connectors/github/issue-labeled.json) show the first implementation. Verify `node --test tests/connectors.test.ts` and `pnpm build && pnpm test:e2e connectors.spec.ts`. For self-hosted GitLab, start with its [OAuth and reader module](../apps/api/src/connectors/gitlab/), [sanitized event](../apps/api/src/connectors/gitlab/issue-label-added.json) and [PKCE and restart regression](../tests/gitlab.test.ts). |
| Input, reply association, progress, preferences, pause and resume | `MainConversation.handle`, `progress`, and `post`. Resolve explicit targets and common read-only queries locally. Validate model-proposed actions before writing. [Main conversation](../apps/api/src/main-conversation.ts) |
| Natural-language routing and trending selection | `interpret` and `chooseRepos` propose actions and candidate projects. The service owns database writes and authorization. [Main model](../apps/api/src/main-model.ts) |
| Reminders, watches, retry, and quiet delivery | `MainAgenda` stores source snapshots and distinguishes observed from delivered items. Recheck validity before delivery. Notify once after three consecutive failures. [Agenda](../apps/api/src/main-agenda.ts) |
| Ordinary work, existing projects, and recovery | The service manages runs and transactions. The worker dispatches queued work, handles legacy schedules, and reconciles lost runs. Keep one scheduler per assignment. [Service](../apps/api/src/service.ts) · [Worker](../apps/worker/src/index.ts) · [Codex adapter](../packages/codex-adapter/src/) · [Claude Code adapter](../packages/claude-adapter/src/index.ts) · [Routing and recovery tests](../tests/claude.test.ts) |
| Missing folders and approval grants | A folder hold preserves undispatched work. Project selection determines where work runs. Approval determines allowed actions. Assignment grants bind to the current project across runs. [Folder recovery](../apps/api/src/directory-recovery.ts) · [Local API](api.md) |
| Approval scope and expiry | Start at `Service.decide` in the [service](../apps/api/src/service.ts). Run the [run approval](../tests/run-approvals.test.ts) and [assignment approval](../tests/goal-approvals.test.ts) tests to check which decisions can be reused. |
| Restart after a project folder moves | Follow `Service.recover` in the [service](../apps/api/src/service.ts). The [recovery test](../tests/recovery.test.ts) moves a demo project while approval is pending, reopens the database, then checks API access, the old decision and the number of runs. [Original startup failure](history/2026-11-23-spec-assessment.md#findings-in-priority-order) |
| Duplicate execution | Follow the dispatch key and lease in the [worker](../apps/worker/src/index.ts). The [commission test](../tests/commission.test.ts) submits the same request twice. The [restart test](../tests/recovery.test.ts) checks an already dispatched time slot after its lease expires. |
| Messages, memory, and persistence | `main_messages` and `main_refs` link one stream to assignments. `main_tasks` stores schedules and last attempt/success. `main_observations` stores observations and `main_notified` tracks delivered repositories. The read cursor is separate. [Initial chat schema](../migrations/007_main_conversation.sql) |
| Sending, synchronization, and paging | The [outbox](../apps/web/src/conversation-outbox.ts) keeps the send key and reply target. Main chat and custom Bots share [page and delta merging](../apps/web/src/useHistory.ts) and [scroll handling](../apps/web/src/HistoryViewport.tsx). While restoring a row, Virtuoso can report that the reader is at the bottom. Check the actual distance before following new messages. For a live append, align the measured end only until the height settles. User input cancels that work. Virtuoso can retry a pending index jump after older rows change height and pull the reader back down, as covered by the [long Bot chat test](../tests/browser/bots.spec.ts). [Synchronization API](api.md#main-chat-synchronization) |
| Reading position after paging back | [HistoryViewport](../apps/web/src/HistoryViewport.tsx) lets Virtuoso measure rows before paint so a late measurement cannot move the restored paragraph again. Replacing an expanded reply with the last page can briefly shrink the scroll range. Restore an exact jump to the end if that pushes the reader back, and cancel on user input. The [10,000-message test](../tests/browser/conversation-history.spec.ts) checks the paragraph immediately after a live update and across the following frames, then scrolls to the end and back. |
| Assignment details, briefings, and historical evidence | Inspect grants and delivery history in the assignment view. The briefing view and generator handle immutable snapshots. [Assignment details](../apps/web/src/Goals.tsx) · [Briefing view](../apps/web/src/Feed.tsx) · [Generator](../packages/briefing/src/index.ts) |

One local API instance owns the SQLite writer. For execution changes, verify retries, concurrent submissions, pauses, and restarts of the same instruction. [Architecture and data flow](architecture.md)

The [project runner](../packages/codex-adapter/src/check.ts) records a sandbox baseline before the first development turn. Baseline events never count as acceptance. Only complete comparable assertion summaries can classify an auxiliary failure as pre-existing. The owner check must pass even when unchanged.

Each managed command gets private scratch space outside the checkout with identity-checked cleanup. Builds and type checks can be retried in the sandbox. [Verification](../apps/api/src/team-verification.ts) requires fresh receipts for the saved check and an actual test.

A permission hold keeps the original reviewer waiting. [Check retries](../apps/api/src/check-retries.ts) reopen the same plan on successful recovery. Existing completed reviews still require a separately budgeted recheck. Keep the original problem message and never replay a test on startup.

[Permissions](../apps/api/src/permissions.ts) indexes pending decisions, recoverable checks and project access for [the permission center](../apps/web/src/Permissions.tsx). Command previews stay in Inbox. Revoke using the original decision ID to avoid clearing a replacement grant. See [approval tests](../tests/goal-approvals.test.ts).

[Project checks](../packages/codex-adapter/src/check.ts) accept one argv plus up to three additional vectors in also. A single model response covers the batch to avoid resending the full context for each check. Keep receipts, sandbox processes and exit status separate. Never combine pre-edit and post-edit checks, or include a desktop grant in the batch. Use the same checkEvidence comparison for developer feedback and independent review. Return the comparison only after recording the sandbox receipt. Resumed threads may still have the old tool schema.

[Repair context](../apps/api/src/repair-context.ts) derives a scoped digest from the original task IDs on dispatch. It shares receipt selection with verification. Only the presentation is shortened. Keep the independent recheck in a fresh session and never treat logs as instructions.

The [dispatcher](../apps/api/src/service.ts) removes exact brief duplicates from automatic assignments. A resumed team thread takes new instructions and current constraints without repeating the original step. Fresh threads still receive the assignment.

[Member handoffs](../apps/api/src/team-handoff.ts) structure complete reports at dispatch. Unrecognized replies remain free text. Treat all fields as evidence from a peer.

[Evidence coordination](../apps/api/src/team-evidence.ts) accepts a numbered request only from the designated read-only recipient. Reserve both steps atomically. Retain the original acceptance checks and require a new decision. The team card excludes both derived steps from the original allowance.

[Handoff limits](../apps/api/src/team-handoff.ts) apply to narrative fields. Keep the request, open questions and managed receipts separate. [Evidence allowances](../apps/api/src/team-evidence.ts) use prior spend as a guide and are capped by the available balance. Model usage can arrive in batches.

For interrupted teams, [dispatch](../apps/api/src/bot-tasks.ts) reads at most 480 characters of the latest public update from the same run. Do not store Claude drafts, reasoning, arguments or tool results as checkpoints.

[Codex](../packages/codex-adapter/src/index.ts) reserves 30% for a read-only finish and up to 10% (64k maximum) otherwise. It rejects new managed checks during hand-in and stops a reader starting more commands after the steer. [Claude](../packages/claude-adapter/src/index.ts) starts with one round per 36k tokens (1–12). For independent review it allows one extra round for local edits or two for broader edits, missing tests or rechecks, capped at one per 22k and 12 overall. The CLI fixes this limit at launch. Codex raises the read-only finish reserve up to 50% after two costly usage updates. A round limit is an interruption, never a successful hand-in. Usage arrives in batches and can overshoot.

[Team recovery](../apps/api/src/team-recovery.ts) atomically queues one same-thread report per plan with at least 48k remaining outside protected allocations, capped at 64k. The dispatch view preserves task identity, stage and folder locks. The ledger debits both invocations. Only the new final answer can satisfy verification. Test with `node --test tests/bots.test.ts tests/claude.test.ts`.

[Progress guidance](../apps/api/src/team-verification.ts) reads recorded edits and managed receipts after a batch. [Project checks](../packages/codex-adapter/src/check.ts) attach changed guidance to the existing response. A fresh pass can prompt hand-in only with no local failures or stale checks. It cannot certify coverage or change the verdict. The reviewer receives the current pinned check status separately from the earlier member report. A receipt preceding the latest edit or belonging to a different attempt cannot establish success.

[Batch reads](../packages/codex-adapter/src/read-batch.ts) run fixed code through Codex command/exec in read-only mode without network access. Inputs are separate JSON arguments. Only regular UTF-8 files under the primary project, up to 4 MiB each, qualify. Never treat a read as a verification receipt. [Tests](../tests/read-batch.test.ts) cover path restrictions and repeated requests. Ask members for precise references to sections or tests to avoid scanning entire documents again. Matching lines take priority over surrounding context. Truncated reads identify omitted anchors. Count readBatch events and batchIndex=1 check starts separately from native commands.

[Team budgets](../apps/api/src/team-budget.ts) persist a follow-up reserve and an in-run validation target in [migration 067](../migrations/067_team_reserves.sql). The planner selects a complexity tier per step. The server uses the higher implementation or review tier for independent reviews (200k, 224k or 240k including 80k reserved for recheck). Unrated plans keep the original limit. Subtract only the follow-up reserve for the first CLI threshold. The team total uses original allowances once. Retry and repair eligibility use measured remaining amounts. Map repair, verification and follow-up goals to their original funded step before dispatch. Resumed Codex turns use the stored cumulative token count as their starting point. Claude reports per invocation.

## Verify with isolated data

Run a linked Node regression from the repository root, for example `node --test tests/recovery.test.ts`.

Follow the [local setup](../README.md#run-locally). To check readiness, run `curl -fsS http://127.0.0.1:4317/api/v1/health` and inspect `data.ready`. For a separate empty workspace on macOS, install dependencies and run `CONTINUUM_DATA="$(mktemp -d)" CONTINUUM_SEED=0 PORT=4396 pnpm dev`.

| Behavior | Tests |
| --- | --- |
| Multiple assignments, progress, replies, and catch-up | `node --test tests/main-conversation.test.ts`. For changes to future instructions, see the commission tests. [Conversation](../tests/main-conversation.test.ts) · [Commissions](../tests/commission.test.ts) |
| Granting across runs while keeping other assignments separate | `node --test tests/goal-approvals.test.ts`. [Assignment grants](../tests/goal-approvals.test.ts) |
| Optimistic sends, failures, and collapsed approvals | [Chat interaction tests](../tests/browser/graphite.spec.ts) |
| Idle conversations, new messages, and reading position | [Sync tests](../tests/browser/conversation-sync.spec.ts) count idle requests. [Main chat](../tests/browser/conversation-history.spec.ts) and [Bot](../tests/browser/bots.spec.ts) tests use 10,000 sample messages to check how many rows render, whether paging keeps the reader in place, and whether new messages appear when the reader is at the bottom. |

Build with `pnpm build`, then run `pnpm test:e2e graphite.spec.ts conversation-sync.spec.ts conversation-history.spec.ts`. Tests start an isolated service. Use `SCREENSHOT_DIR="$(mktemp -d)" pnpm test:e2e` to keep the full suite’s screenshots in a temporary directory.

## Evaluate delivery quality

An executor’s final reply can deliver ordinary work. Inspect its report, artifact, or linked run to verify specific claims. For a watch, evaluate both the agreed notification policy and whether each message was worth opening. Observe the same watch over five workdays and record useful messages, duplicates, omissions, and occasions that required a manual progress check.

When handing off work, state the user problem and point to the relevant implementation and tests. For supported sources, schedules, and delivery channels, see the [two-assignment example](../README.md#try-two-assignments).

Independent review and repair share bounded project-relative file pointers from completed edit events. Receipt numbers identify recorded checks. Earlier attempts and passes before later edits do not establish coverage. Reviewers must verify the original sources and gaps independently.

# Architecture and data flow

**English** | [简体中文](architecture.zh-CN.md)

## Main chat and assignments

Main chat is the permanent [Main Bot](../apps/api/src/main-bot.ts). It keeps the original message stream, takes unassigned work and stays out of the delegation catalog. [Daily usage](../apps/api/src/bot-budget.ts) combines interpretation and filtering calls with its own reserved runs. Direct delegation bypasses interpretation. The service checks limits before model selection and again after asynchronous discovery so concurrent work cannot reuse the final call.

Main chat carries shared assignments and deliveries. Each [Bot](../apps/api/src/bots.ts) also has a separate conversation. A direct chat uses one private goal per executor and folder configuration revision. Editing preferences updates the active private profile without rotating the CLI thread. Assignments snapshot the Bot’s role, notes and executor. [Coordinated work](../apps/api/src/bot-tasks.ts) reuses the same run queue and passes the preceding stage’s text to the next stage. Only the last goal appears in the assignment list. A read-only step is recorded at intake and enforced on every folder at dispatch, after checking for changed bindings. This lets a team overlap readers without changing a Bot’s settings. Writers keep their place in the stage. The queue also checks active team runs for overlap across primary and secondary paths. [Dispatch](../apps/api/src/service.ts) checks current Bot limits for every attempt, including schedules and subscriptions. See [regression tests](../tests/bots.test.ts).

For a new automatic team, the composer can explicitly bind the assignment to one authorized project. The server records the directory, access and Bot configuration revision in the goal snapshot. [Dispatch](../apps/api/src/bot-folders.ts) checks the revision and project again so later edits cannot silently widen access. The grant comes only from the submission, never from model output.

Each ongoing assignment is a `Goal` with its own state, instructions, and schedule. “Investigate the update problem in Project A and remind me on Friday to prepare for the weekly meeting” creates two assignments. Reply beneath the investigation result to change that work. The Friday reminder keeps its schedule.

```mermaid
flowchart TD
    msg["Message in main chat"] --> work["Investigate an update problem"]
    msg --> remind["Friday reminder"]
    work --> project["Project A · local working directory"]
    work --> attempt["One or more attempts · AgentRun"]
    attempt --> result["Investigation result"]
    remind --> notice["Reminder when due"]
    result --> chat["Delivered in the same main chat"]
    notice --> chat
```

| Relationship | Effect in the workspace |
| --- | --- |
| Messages and assignments are many-to-many through `main_refs` | One message may request several assignments. Each assignment may have questions, approvals, and deliveries. Casual conversation may have no assignment. |
| A work assignment runs in one working directory | Assignments may share an authorized project. Independent work gets its own directory. An assignment grant covers routine actions for that assignment and project. Changing the project or revoking the grant requires fresh approval. |
| Each `AgentRun` belongs to one assignment | A rerun creates a new attempt. At most one run per assignment can be active. Codex thread and turn IDs track executor context. A reminder can be delivered directly. |

The service uses explicit reply targets and the question itself to determine scope. Common progress questions read saved records directly. When interpretation requires a model, the model proposes actions and the service checks scope and authority before writing them. If “pause it” could refer to several assignments, main chat asks which one. A unique message key allows retries after a lost response without accepting the same work twice. [Execution and delivery diagram](continuum-architecture.html)

`POST /api/v1/conversation/messages` can take only a key and message text. The service handles inputs in order and uses one transaction for assignment changes, acknowledgment, and queued instructions. `main_messages` stores the message, reply target, and unique origin key. `main_refs` records its assignments. The executor receives the instructions and preferences for its own work. [Main conversation implementation](../apps/api/src/main-conversation.ts)

**Authorized projects** in Settings stores names and local paths. The service matches each new assignment against the user’s wording and project authorization. Independent work gets a dedicated directory. Ambiguous or first-time choices go into `main_project_questions`. The user can select or authorize a project beneath the question. Confirmation and dispatch commit together, while unambiguous assignments can proceed independently. Disabling a project preserves its queue and schedule for later resumption.

Before dispatch, the service checks that the folder exists and still resolves to the expected location. On failure, `directory_holds` stores the reason and one chat notice, retaining the original instruction or scheduled job. Progress queries report the hold. Restoring the original folder lets the scheduler resume. The user can also confirm a new location for that assignment in the notice. Both paths reuse the execution key across restarts and repeated confirmations. Already dispatched work uses the run’s failure or disconnection recovery flow.

`main-agenda.ts` handles schedules created in chat. After sleep it coalesces missed runs using the local calendar. Reminders go straight to chat. Ordinary work uses a durable queue. GitHub Trending reads and model filtering have concurrency limits. Successful source snapshots go into `main_observations` and delivered repository IDs into `main_notified`, independently of the user’s read cursor. Before delivery the scheduler rechecks state, preferences, and the time slot. The result, deduplication record, and next schedule commit together. Three consecutive failures trigger one notice.

### Main chat memory

After three consecutive manual choices of the same project for similar work, chat offers to remember the association while the assignment proceeds. Click “Remember this project” or reply “yes” to accept. Dismissing the suggestion suppresses that particular association. Choices are grouped by subject and activity, or a clear activity alone. A choice marked “just this once” is left out of the count. You can include that instruction in the assignment or reply to the project question with “Use Blue, just this once.” A different destination resets the streak. Unprompted observations start over after 30 days of inactivity. Off mode pauses observation.

When upgrading an early profile that lacks the last project choice time, Continuum restores the date from recorded choices or the proposal. An unfinished streak with no dated evidence starts again at the next choice. Saved memories and pending proposals retain their IDs.

A reporting preference can apply to a subject or to all assignments in the local profile. For example, say “Remember to lead with the conclusion for all my reports” and confirm the scope shown in chat. In automatic mode, a matching subject-specific preference takes precedence over the profile default. Project selection uses its own subject rules.

In Settings, add a subject and optionally an activity keyword to a project association, fact or reporting preference. For “investigate a subagent interruption”, enter “subagent” as the subject and “interruption” as the activity. An empty keyword matches by subject alone. For a project association, choose the authorized folder containing the files for this work. You can also write “Remember that Orchid logs are in Blue” in main chat. Check the proposed subject, activity and project, then confirm. Reply to the saved receipt to correct or forget that entry. Settings shows the source and last change. The original conversation remains available as history.

For a project rule such as “Analyze user logs”, enter that activity as the subject. A request to inspect another account’s runtime records can use the same project, even for a different symptom. An optional keyword narrows the match. Quoting the activity in an example does not request it.

The default mode suggests a matching project and waits for your choice. Automatic mode can use one unambiguous authorized project and supply up to three matched notes (at most 1,200 UTF-8 bytes together) to a new execution. An explicit destination for this assignment takes precedence. Off disables retrieval. Each local data profile has its own records. The real desktop regression runs with `pnpm build && node tests/desktop-memory.mjs` and uses synthetic folders and the installed Codex.

Open **Memory manager** in the sidebar or **Settings → Main chat memory**. Both show saved entries, chat proposals awaiting a decision, and project choices still accumulating toward a suggestion. You can add, edit or forget an entry, review its sources and accept or dismiss a proposal. A project rule shows the latest recorded suggestion or automatic assignment for its current version.

Project suggestions and automatic dispatch receipts show the rule used at the time. Expand a rule to see its source, open the original choices, change its destination or forget it. Correcting a pending suggestion updates its picker and still requires confirmation. An existing assignment keeps its original folder. Older learned rules show only the choices that can be traced.

## Sending and reading long conversations

The browser immediately displays the outgoing message, clears the composer, and stores its text, key, and reply target in the tab’s outbox. Confirmation merges the optimistic row with the saved message using that key. Retrying after a lost receipt reuses the key. [Conversation outbox](../apps/web/src/conversation-outbox.ts)

Message positions use `seq`; earlier pages have smaller sequence numbers. Changes use a separate `version`. Handling an old approval changes its pending count even if nobody sends a new message. In the same SQLite transaction, the service records the latest change version for every affected row. SSE notifies the browser, which reads changes since its saved version. An idle connected conversation does not periodically reload its history. [Change tracking migration](../migrations/014_conversation_changes.sql) · [Synchronization API](api.md#main-chat-synchronization)

The UI opens on the latest page and fetches older pages on demand. It retains loaded rows in memory and renders the rows near the viewport. Prepending anchors the passage being read. Incoming replies follow automatically when the reader is at the bottom. Intent routing builds a separate context from the input, assignment summaries, project names and authorization, the quoted excerpt, and up to eight recent relevant messages of up to 400 characters each. [History list](../apps/web/src/ChatHistory.tsx) · [Intent routing](../apps/api/src/main-conversation.ts)

## Connector lifecycle

A **connector** is a built-in integration shipped with Continuum. A **connection** is one authorized source, such as a particular GitHub repository. A **subscription** belongs to a connection and selects an event, its filters, an enabled local project, and the action the user permits. Multiple subscriptions can share one source read.

```mermaid
flowchart LR
    source["GitHub issue history"] --> adapter["GitHub connector on the Mac"]
    gitlab["GitLab issues and label history"] --> gl["GitLab connector on the Mac"]
    gl --> intake
    adapter --> intake["Shared event intake in SQLite"]
    rule["User subscription"] --> intake
    intake --> queue["Ordinary commission queue"]
    queue --> result["Worker, approval and main chat"]
```

**Add a connector.** Register its name, supported events, filter fields and permission requirements. Keep authorization, source verification, event decoding and provider-specific cursor handling with the provider. Return a stable source event ID, type, occurrence time, resource and origin link. The common intake owns subscription matching, recovery and task creation. Add a sanitized provider example and exercise the same intake tests used by the other connectors. Ship updates with the application. A later messaging connector may receive events over a persistent connection while GitHub pulls from the Mac.

**Use a connection.** In Settings, choose a provider, verify access to the intended source, then preview the event condition, target project and action before enabling a subscription. Main chat can lead the user to this preview. GitHub and GitLab both offer issue creation and label addition events. Creation matches the event type alone. A label rule also matches the configured label name. Establish a baseline on initial setup. Subsequent reads cover the period since the last successful check, including time offline. Treat event text as source material. The subscription supplies the instruction and the existing project and approval checks govern execution.

**Maintain it.** Save credentials in the operating system credential store and keep only a reference in the database. Show last success, access failures, retries and history gaps per connection. Reauthorizing the same source preserves subscriptions and progress. Pausing a rule suppresses triggers while paused. Disconnecting a source stops intake, pauses its rules and preserves historical links. It releases the source’s credential reference. Other sources can continue using a shared account. A user investigating a missed trigger can follow source event → subscription decision → commission. A retry of one source event may create at most one commission per matching subscription. Commit the trigger and queue entry together, and advance the read position only after the covered events are durable. Exercise these guarantees against saved older state when changing the provider or database.

The [GitHub authorization module](../apps/api/src/connectors/github/device.ts) exchanges a one-time code and lists repositories available to both the user and the installation. The [account store](../apps/api/src/connectors/github/accounts.ts) retains authorization across restarts and an empty watch list. Repositories under the same GitHub account share one serialized credential renewal. The Mac checks each repository’s installation membership before reading issue events. The [GitHub reader](../apps/api/src/connectors/github/index.ts) passes events to the [shared intake](../apps/api/src/connectors/intake.ts). The [connector regression](../tests/connectors.test.ts) reopens a real SQLite profile and follows an event through ordinary worker delivery.

Each [GitLab account](../apps/api/src/connectors/gitlab/accounts.ts) belongs to an HTTPS service URL and a registered public OAuth client. Automatic sign-in uses a loopback callback specific to the service, with a configurable port and path. For manual sign-in, the user can supply a registered HTTPS or loopback HTTP callback for one attempt. That exact URI is used in both the authorization request and the token exchange. Accounts retain their original service URL so old credentials and numeric project IDs remain bound to their issuer after an edit. The local [PKCE flow](../apps/api/src/connectors/gitlab/pkce.ts) accepts a loopback request in automatic mode or a pasted URL in manual mode. Both paths validate the callback target and state and redeem the code once with the original verifier. Each account has its own Keychain entry and independent watches, even when two services use identical project paths and numeric IDs. The [GitLab reader](../apps/api/src/connectors/gitlab/api.ts) finds recently updated issues, compares their creation times with the saved boundary, and reads their label histories. Creation events use a distinct ID derived from the project issue number. Label additions retain the GitLab event ID. The first read establishes a baseline. A page limit reports a history gap, and a revoked grant prompts a new sign-in. [Regression and restart coverage](../tests/gitlab.test.ts)

## Processes and source layout

React assets, Fastify routes, and SSE share a port. The API owns a single SQLite writer and runs the scheduler in-process. A separate exclusive SQLite lock prevents a second service from taking over the data directory. The OS releases that lock when the process exits.

| Directory | Responsibility |
| --- | --- |
| apps/web | Main chat, assignments, briefing, inbox, monitor, and settings |
| apps/api | Routes, session protection, run lifecycle, transactions, recovery, static assets |
| apps/worker | Daily briefings, schedules, follow-up queue, deadlines, reconciliation |
| packages/contracts | Zod request and response validation |
| packages/agent-core | Provider interface, events, state transitions, redaction |
| packages/demo-adapter | Deterministic demo evidence, approvals, and recovery |
| packages/codex-adapter | Locally generated types, bidirectional JSONL, and live processes |
| packages/claude-adapter | Claude Code CLI interpretation, file tasks, session resume and per-call usage |
| packages/briefing | Evidence grouped by unit of work, scoring, immutable snapshots, read cursors |
| migrations | Ordered SQL migrations and version tracking |

## From a run to a briefing

A transaction registers the run and reserves the goal’s execution slot. The adapter records the real thread and turn IDs. Observations are deduplicated by run and fingerprint and receive a database sequence number. The same transaction updates progress, versions, evidence links, file records, and inbox items. Browser notifications follow the commit. Reconnection replays events after the last seen sequence.

Occurrence time and local receipt time are separate. Late test observations remain in the evidence history without superseding newer results. A long-lived goal can aggregate evidence about the same test or file across runs. An agent’s textual claim carries the **Agent-reported** verification level.

Each briefing saves its window, high-water sequence, progress versions, order, text at generation, pending items, and authorized plans. Marking it read advances the read cursor. Opening an old snapshot preserves the cursor. Expanded evidence is bounded by that snapshot’s cutoff sequence.

## Scheduling and recovery

One-time and interval jobs persist their next execution time, lease, attempt count, and error. The scheduler acquires the lease and identifies the run by job ID plus original due time. A restart reuses an existing run with the same key. After dispatch, an error pauses the job to prevent duplicate execution. Recoverable pre-dispatch errors retry up to three times. A paused goal, exhausted budget, cooldown, or active run prevents another run.

The demo adapter can reconstruct its wait from a persisted request. Live approval handles expire with their connection. Recovery reads provider history and fills in confirmed events. Continuing work requires an explicit new instruction.

### Trace two messages on one machine

Open **Settings → Main chat log → View log** for the latest 100 entries in write order. Times use the local zone. Expand a row for identifiers or refresh to fetch the latest entries.

The data directory’s `continuum.sqlite` retains roughly 20,000 diagnostic records. Settings lists the directory under **Local service**. From that directory run:

```sh
sqlite3 -readonly -header -column continuum.sqlite "SELECT seq,at,client_at,stage,page_id,message_id,version FROM conversation_log ORDER BY seq DESC LIMIT 100"
```

Stored times are UTC. `client_at` is the browser observation time and `at` is the service write time. Trace the same message ID, page ID, and change version:

- Follow outgoing messages from `queued → sending` on the page to `received → handling` on the service. Failures use `send_failed` or `handling_failed`. A retry keeps the ID.
- Background messages record `committed` with the transaction. Join `main_messages.id` for message kind and source. For a final reply with origin `run:<run ID>`, compare the executor reply and completion timestamps in `raw_events.received` for that run. Routine commentary stays in the run record.
- Look for `stream_write` on the SSE connection. One notification may cover several earlier versions. Find `notice` and `applied` for the same page and at least that version, then `on_screen` for the message ID. An on-screen receipt records visibility.
- Inspect `hidden / visible`, `stream_open / stream_close`, `disconnected`, `backpressure / drain`, and `load_failed` for window or connection changes. Client receipts are batched locally. A sudden exit, offline page, or older client can leave gaps.

The diagnostic table contains stages, IDs, timestamps, and versions. Message bodies, commands, approvals, and session credentials stay out of it.

### Model selection for each run

Progress shortcuts, reminders, and briefings use local logic. During natural-language interpretation the model labels each assignment light, standard, or deep. Summarization and formatting suit light workloads. Root-cause analysis, cross-module changes, and expensive rework suit deep workloads. Standard covers routine judgment or uncertainty. Schedules retain their tier. A rerun can choose another tier, while supplying information to continue a run reuses its judgment. Older assignments without a tier use the current instruction. The main chat uses the standard tier when its general planner reads an explicitly quoted message and writes the reply. It answers in the language requested by the user or the language of the current question. Other interpretation steps and trending-candidate filtering use the light tier.

The [Claude Code adapter](../packages/claude-adapter/src/index.ts) uses the CLI default model, requests structured output for interpretation and sends text and images over stdin for assignments. The session ID allows resume. Each run ID owns one usage record. A session ID alone cannot prove completion after restart, so Continuum requests manual verification. [Execution and recovery tests](../tests/claude.test.ts)

Codex `model/list` supplies visible general text models across all pages. The catalog is cached per provider and execution directory for five minutes. A failed read can retry after 15 seconds. Runs select from current candidates. Ties preserve catalog order.

| Signal in the catalog | Score |
| --- | --- |
| Default model | +2 for every tier |
| Legacy or deprecated | −8 for every tier |
| Economical or suited to simple tasks | +6 for light |
| Fast, low-latency, or mini | +3 for light |
| Highest capability, complex tasks, or advanced reasoning | +7 for deep |

Light, standard, and deep prefer low, medium, and high reasoning effort respectively. Only supported efforts are submitted. If the catalog is unavailable, Codex uses its defaults. An explicit rejection of the selected model or effort before work starts permits one retry with defaults. Mid-run connection loss uses normal reconciliation to avoid duplicate work.

**Settings → Model selection and usage** shows the catalog, three recommendations, and the most recent 20 calls. Run details retain the actual tier and model. Usage uses provider reports. Continuations take the difference between cumulative thread totals. Without a baseline, usage is marked unreported. Duration and tokens are diagnostic measurements and do not establish a billed amount.

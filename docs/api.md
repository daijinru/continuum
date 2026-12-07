# Local API

**English** | [简体中文](api.zh-CN.md)

All routes use the `/api/v1` prefix. Success returns `{"data": ...}`. Errors return `{"data": null, "error": "description"}`. Get the current process token with `GET /session` and send it as `X-Continuum-Token` for writes. Browser requests must be same-origin. The service is for the local user. The UI sends its selected language in `Accept-Language` for service-generated responses. Existing clients without a language header keep the Chinese default.

| Resource | Operations |
| --- | --- |
| GitLab registration and sign-in | POST to `/connectors/gitlab/setup` with `base` for the exact loopback redirect. POST `base` and `client_id` to `/connectors/gitlab/instances`, then POST to `/connectors/gitlab/instances/:id/authorize` for the browser URL and attempt ID. Under `/connectors/gitlab/authorization/:id`, POST to `status` or `cancel`. Successful status includes the local account ID. Send `{"manual":true}` to `authorize` for manual PKCE. This mode accepts an optional `redirect_uri` (HTTPS or loopback HTTP) for this attempt. A blank or omitted value uses the saved callback. POST `{"callback":"<complete redirected URL>"}` to `/connectors/gitlab/authorization/:id/callback`, then read `status` for the result. A pending manual attempt exposes its instance and authorization link through `status.manual` for page reloads. |
| Edit a GitLab application | `GET /connectors` returns the effective `redirect_uri` and `revision` for each instance. POST the service `base`, `client_id`, optional `redirect_uri` and current `revision` to `/connectors/gitlab/instances/:id`. Omitting the callback restores the service default. Registration and team import also accept `redirect_uri`. A stale revision or conflicting application returns HTTP 409. |
| GitLab watches | Under `/connectors/gitlab/accounts/:id`, POST to `repositories` to list member projects, `watch` with a `sources` array to add watches, or `disconnect` to remove local account authorization. Remove an individual watch with `POST /connectors/:id/disconnect`. |
| GitHub browser authorization | `POST /connectors/github/device` returns a local session ID, display code, expiry timestamp in milliseconds and polling interval in seconds. Under `/connectors/github/device/:id`, POST to `poll` until the phase is `choose`, `denied` or `expired`. POST to `repositories` to list or reload permitted repository names. POST to `connect` with `{ "source": "owner/name" }` to save a connection, or to `cancel` to discard the session. The installation URL is available from `GET /connectors`. |
| Manage watched repositories | After approval, POST to `/connectors/github/device/:id/account` to save the account in this profile. POST to `/connectors/github/manager` to reopen the saved account (or receive null). Under `/connectors/github/accounts/:id`, POST to `repositories` for the authorized list and to `watch` with a `sources` array for explicit additions. Each result contains the source and either a connection ID or an error. Remove a watch by its connection ID. |
| Connectors | `GET /connectors` lists registered providers, connection health and rules. `POST /connectors` verifies an anonymous public source with `provider` and `source`. Use the GitHub device flow for authenticated connections. `POST /connectors/:id/sync` checks now; `resetGap: true` explicitly accepts a new starting point after a gap. `POST /connectors/:id/disconnect` stops reads, pauses rules and releases the source credential reference. |
| Subscriptions | Preview from `GET /connectors/drafts/:id` for a chat proposal. `POST /connector-subscriptions` accepts a request key, connection, event, filter, project and instruction; editing also takes the subscription ID and revision. `POST /connector-subscriptions/:id` toggles enabled with a revision. `GET /connectors/:id/history?search=…` returns up to 100 recent events or exact event/resource matches, with decisions and goal IDs. |
| System | GET /health, /system/status, /settings, /agent-connections. POST /agent-connections/check. |
| Run monitor | GET /system/monitor returns `sampledAt`, `processes` (null if sampling fails), and `tasks`. Sampling is on demand. Process snapshots are reused for three seconds. |
| Restart | GET /settings exposes `service.instance` and `service.canRestart`. Same-origin POST /system/restart requires the token and `{"instance":"current UUID"}`. After acceptance, wait for GET /health to return a different instance with `ready: true`. |
| Model selection | GET /models returns visible general text models, candidates for three workload tiers, and the last 20 calls. GET /runs/:id includes this run’s choice and reported usage under `selection`, potentially null on older runs. |
| Settings | PATCH /settings. POST /workspaces. PATCH /workspaces/:id. |
| Goals | GET or POST /goals. GET or PATCH /goals/:id. POST /goals/:id/check. |
| Control | POST /goals/:id/start, /goals/:id/pause, /goals/:id/resume, /goals/:id/interrupt, /runs/:id/reconcile. |
| Runs | GET /goals/:id/runs, /runs/:id, /runs/:id/events, /runs/:id/artifacts. |
| Progress and evidence | GET /stories, /stories/:id, /stories/:id/events, /events/:id. |
| Briefings | GET /briefings, /briefings/:id. POST /briefings/generate, /briefings/:id/acknowledge. |
| Inbox | GET /inbox, /inbox/:id. POST /inbox/:id/decision. |
| Follow-up | POST /chat/messages. Goal details include instruction history. |
| Main chat | POST /conversation/messages accepts `text`, a unique UUID `key`, and an optional `replyTo` message ID or `focus` assignment ID. Success returns the saved `id`, `seq`, `created`, and `body`. Retry with the original request. See [main chat synchronization](#main-chat-synchronization). |
| Chat approvals | GET /conversation groups notified approvals by assignment, returning the assignment ID, total, pending count, and next pending ID. GET /conversation/approvals/:id returns 30 entries per page. Pass the last entry's `seq` as `before`. |
| Folder notices | GET /conversation returns the notice and original path. POST /conversation/directories/:id takes `{}` to check the original folder or `{"path":"/new/project"}` to confirm its new location. Use the notice message ID. Repeating a decision returns its existing result. |
| Schedules | POST /goals/:id/schedules, /schedules/:id/stop. PATCH /goals/:id/limits. |
| Activity | GET /activity and /stream. |

Create goals with `title, description, criteria[], workspaceId, provider`. Start a run with a UUID `key`. Use `continue:true` to resume the previous thread. Approval decisions take `decision, version, key` and accept `approve`, `deny`, or `defer`. Input requests use `answer` with `answers`. For manual reconciliation, send `record` with `observed` and `note`. Expiration or concurrent changes return 409. Invalid input and policy rejections return 422.

Codex uses on-request approval for an existing project. Routine sandbox operations proceed directly. New approval callbacks have `single_use: 1` and require a user decision. When `GET /inbox/:id` returns `allow_for_session: true`, submit `decision: "approve_session"` to send `acceptForSession` to Codex. Codex may then reuse that decision for matching requests within the current session. For a redacted command, review locally and include the `reviewKey`. The run and assignment grants below apply to older requests with `single_use: 0`.

- **Run grants.** When a pending item has `allow_for_run: 1`, `decision: "approve_run"` approves the request and qualifying commands and file changes for the same Codex run. Every response rechecks project authorization. Extra permissions and input requests still need individual decisions. Automatic decisions record `actor: "run_grant"` and the original request in `grant`. A run ending, disconnecting, or a workspace restart ends the grant.
- **Assignment grants.** The same eligible requests accept `approve_goal`. This local grant covers routine operations for the assignment in its current project, including later manual and scheduled runs. It is inactive during a pause. Ending the assignment, changing projects, or disabling the project cancels it. Audits use `actor: "goal_grant"` and the original `grant`. GET /goals/:id returns the original request ID or null in `approvalGrant`. Revoke it with POST /goals/:id/revoke-approval and `{"grant":"original approval ID"}`.
- **Redacted commands.** For a pending command with `masked_command: 1`, POST /inbox/:id/review with its current `version` to view the original command and working directory locally. Send its `reviewKey` with `approve` or `approve_goal`. An explicit extended assignment grant covers subsequent qualifying redacted commands. Existing grants keep their original scope. Goal details identify the extended approval in `maskedCommandGrant`. Revoking the assignment grant revokes this extension. History keeps the redacted preview.

Lists generally take `limit` and `offset`. Filter activity by `goalId`, `runId`, `provider`, `severity`, `type`, or `search`. Activity is newest first without a cursor. With `cursor`, it returns later events in ascending order. Story evidence accepts `until` to reproduce a snapshot.

## Main chat synchronization

For the conversation outline, `GET /conversation/turns?before=<seq>` returns up to 50 earlier user messages in ascending sequence order and a `more` flag. Each entry in `turns` has an ID, sequence number, prompt excerpt and the first directly linked assistant reply excerpt (if available).

1. **Open chat.** GET /conversation returns up to the latest 80 rows in ascending `seq` order. Action approvals for one assignment occupy a single row. Save the `X-Conversation-Version` response header.
2. **Read earlier messages.** GET /conversation?before=&lt;earliest seq&gt; returns the page strictly before that row in the same order. Prepend it and retain the change version.
3. **Catch up.** GET /stream sends a `conversation` event on connection, reconnection, and chat changes. Its data is the current change version. On a difference, call GET /conversation/changes?since=&lt;last version&gt;. The response contains `rows`, `version`, and `more`. Merge by message `id`, or by `approvalGoal` for grouped approvals. Save the returned version and keep reading while `more` is true. Several changes can collapse into one row.

History and incremental updates return `quote`. A message quote has type `message`, the original ID, role, kind, creation time, origin, and the first 240 characters. A goal quote has type `goal`, assignment ID, and current title. Both store their preview in `text`. Unquoted messages return null.

If someone handles an approval in another tab, a delta can contain just the updated group. Replace the row with the same `approvalGoal` to show the new pending count.

The same SSE connection sends activity `change` events. Their `id` is the SQLite activity sequence and their data identifies the event and goal. For replay, supply `cursor` on first connect and `Last-Event-ID` on reconnect. Track this cursor independently of the chat version. Heartbeats are SSE comments.

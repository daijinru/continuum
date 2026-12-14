import { msg, serviceLabel, connectionDetail } from "./i18n.ts";
import { ChatMemory } from "./ChatMemory.tsx";
import { ProjectFolder } from "./ProjectFolder.tsx";
import React, { useLayoutEffect, useRef, useState } from "react";
import {
  Inbox as Tray,
  Filter,
} from "lucide-react";
import {
  api,
  useData,
  useLoad,
  Head,
  Status,
  Provider,
  Badge,
  statusLabel,
  DecisionBadge,
  Action,
  dt,
  Form,
  field,
  useApp,
  type Data,
} from "./lib.tsx";
import { Limits } from "./Goals.tsx";
import { ModelRouting, Selection } from "./ModelRouting.tsx";
import { TokenUsage } from "./TokenUsage.tsx";
import { RestartService } from "./RestartService.tsx";
import { ConversationLogViewer } from "./ConversationLogViewer.tsx";
import { SettingsLayout, type SettingsGroup, type SettingsSection } from "./SettingsLayout.tsx";
import { SettingsStatus } from "./SettingsStatus.tsx";
import { decisionCopy } from "./decision-copy.ts";
const ConnectorSettings = React.lazy(() => import("./Connectors.tsx").then(m => ({ default: m.ConnectorSettings })));
export function Inbox({ id }: { id?: string }) {
  const { data, error } = useData("/inbox"),
    [tab, set] = useState("pending");
  const pending = (i: Data) => ["pending", "deferred"].includes(i.status);
  const fromList = data?.find((i) => i.id === id);
  const missing = data && id && !fromList ? id : "";
  const detail = useLoad<Data | undefined>(missing, async () => missing ? api("/inbox/" + missing) : undefined);
  const selected = fromList || detail.data;
  const rows = data && (missing && selected ? [...data, selected] : data);
  const currentTab = selected ? (pending(selected) ? "pending" : "done") : tab;
  const visible =
    rows?.filter((i) =>
      currentTab === "pending" ? pending(i) : !pending(i),
    ) || [];
  const active = id ? selected : visible[0];
  let content;
  if (!data || (missing && !selected)) {
    content = <Status error={error || detail.error} />;
  } else if (visible.length > 1 && active) {
    content = <DecisionQueue rows={visible} active={active} requestedId={id} />;
  } else {
    content = <div className="decision-single">
      {active ? <Decision key={active.id + ":" + active.version} i={active} /> :
        <div className="panel empty"><Tray />{msg(" This queue is empty")}</div>}
    </div>;
  }
  return (
    <>
      <Head
        title={msg("Decisions")}
        sub={
          data
            ? data.some(pending)
              ? msg("Review what this step will do before continuing.")
              : msg("Nothing needs your decision right now.")
            : undefined
        }
      />
      <div className="tabs line">
        {[
          ["pending", msg("Pending")],
          ["done", msg("Decision history")],
        ].map(([k, v]) => (
          <button
            className={k === currentTab ? "selected" : ""}
            aria-pressed={k === currentTab}
            key={k}
            onClick={() => {
              if (k === currentTab) return;
              set(k);
              location.hash = "inbox";
            }}
          >
            {v}{" "}
            {rows?.filter((i) => (k === "pending" ? pending(i) : !pending(i)))
              .length || 0}
          </button>
        ))}
      </div>
      <div className="inbox-scroll" key={currentTab}>{content}</div>
    </>
  );
}

function DecisionQueue({ rows, active, requestedId }: { rows: Data[]; active: Data; requestedId?: string }) {
  const picked = useRef<HTMLAnchorElement>(null);
  const clicked = useRef<{ id: string; top: number } | null>(null);

  useLayoutEffect(() => {
    const row = picked.current;
    const scroller = row?.closest(".inbox-scroll");
    if (!row || !scroller || !requestedId) return;
    const rect = row.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    if (clicked.current?.id === requestedId) {
      // In a single column, removing the previous card may shift the new row.
      scroller.scrollTop += rect.top - clicked.current.top;
    } else if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      // Direct links and browser history can select a row outside the viewport.
      scroller.scrollTop += rect.top - bounds.top;
    }
    clicked.current = null;
  }, [requestedId, active.id]);

  // The card spans the remaining rows. A final flexible track lets a long card
  // extend beyond the queue without stretching the links beside it.
  return (
    <div className="decision-queue" style={{ gridTemplateRows: `repeat(${rows.length}, max-content) 1fr` }}>
      {rows.map((item, index) => {
        const selected = item.id === active.id;
        return (
          <React.Fragment key={item.id}>
            <a className="decision-row" href={"#inbox/" + item.id} ref={selected ? picked : undefined}
              aria-current={selected ? "true" : undefined}
              onClick={event => {
                if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  clicked.current = { id: item.id, top: event.currentTarget.getBoundingClientRect().top };
                }
              }}>
              <div className="meta"><DecisionBadge value={item.status} /></div>
              <h3>{item.goal}</h3>
              <small>{decisionCopy(item).title}</small>
            </a>
            {selected && (
              <div className="decision-detail" style={{ gridRow: `${index + 1} / -1` }}>
                <Decision key={item.version} i={item} />
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
function Decision({ i }: { i: Data }) {
  const { chat, notice, update } = useApp(),
    { data } = useData<Data>("/inbox/" + i.id),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState<{command: string; cwd: string; reviewKey: string} | null>(null);
  const decide = async (d: string, extra: Data = {}) => {
    setBusy(true);
    try {
      await api("/inbox/" + i.id + "/decision", {
        decision: d,
        key: crypto.randomUUID(),
        version: i.version,
        ...extra,
      });
      notice(d === "approve" ? msg("Approval sent to the executor") : d === "deny" ? msg("Denial sent to the executor") : msg("Decision recorded"));
      setReview(null);
    } catch (error) {
      update();
      throw error;
    } finally {
      setBusy(false);
    }
  };
  const copy = decisionCopy(i);
  const open = ["pending", "deferred"].includes(i.status);
  const allowSession = data?.version === i.version && data?.allow_for_session;
  const approvalDisabled = busy || i.risk?.includes("仅可拒绝") || (!!i.masked_command && !review);
  const reason = i.reason !== "此操作需要本次授权" && i.reason;
  return (
    <section className="panel pad decision">
      <div className="meta">
        {i.kind === "input"
          ? msg("Additional information")
          : i.kind === "decision"
            ? msg("Verify run outcome")
            : msg("Action approval")}{" "}
        <Provider value={i.provider} />
        <DecisionBadge value={i.status} />
      </div>
      <p>{msg("Assignment: ")}<a href={"#goal/" + i.goal_id}>{i.goal}</a>
      </p>
      <h2>{copy.title}</h2>
      {reason && <p>{i.provider === "demo" ? serviceLabel(reason) : reason}</p>}
      {copy.facts.length > 0 && (
        <ul className="decision-facts">
          {copy.facts.map((f, n) => (
            <li key={n}>{f}</li>
          ))}
        </ul>
      )}
      {open && (
        <p className="muted">
          {i.kind === "decision"
            ? msg("New runs for this goal are blocked until you confirm the outcome.")
            : i.blocking
              ? msg("Deferring keeps the task waiting.")
              : msg("The task can continue. Your answer will be sent to the original thread.")}
        </p>
      )}
      <details className="request-details" open={copy.inspect || undefined}>
        <summary>{i.masked_command ? msg("Review redacted preview and scope") : msg("Review {0} and scope", copy.command ? msg("full command") : msg("original request"))}</summary>
        <dl>
          <dt>{msg("Requested scope")}</dt>
          <dd>{i.provider === "demo" ? serviceLabel(i.scope) : i.scope}</dd>
          <dt>{msg("Risk flags")}</dt>
          <dd>{serviceLabel(i.risk)}</dd>
          <dt>{msg("Requested at")}</dt>
          <dd>{dt(i.created)}</dd>
        </dl>
        {copy.command && <pre>{copy.command}</pre>}
        {copy.command ? (
          <details>
            <summary>{msg("View original parameters")}</summary>
            <pre>{copy.raw}</pre>
          </details>
        ) : (
          <pre>{copy.raw}</pre>
        )}
      </details>
      {open && !!i.masked_command && (
        <div>
          <p>
            {msg("The full command may contain sensitive information. It is shown only on this device. ")}
            {i.single_use
              ? msg("Review the full command before approving it.")
              : msg("An assignment grant automatically approves routine actions across runs, including commands with redacted previews.")}
          </p>
          {review && (
            <>
              <p>{msg("Working directory: ")}{review.cwd}</p>
              <pre>{review.command}</pre>
              <button onClick={() => setReview(null)}>{msg("Hide original")}</button>
            </>
          )}
        </div>
      )}
      {open && allowSession && (
        <p className="muted">{msg("Allowing future requests lets Codex reuse this decision for matching requests in the current session.")}</p>
      )}
      {open && !!i.allow_for_run && (
        <p className="muted">{msg("A run grant lasts until the run ends or disconnects. An assignment grant also covers future runs and can be revoked in the assignment details. Both allow routine commands and file changes, including deletion. Extra permissions still require approval.")}</p>
      )}
      {open ? (
        <div className="actions">
          {i.kind === "approval" ? (
            <>
              {i.masked_command && !review ? (
                <Action className="primary" disabled={busy} run={async () => {
                  try {
                    setReview(await api("/inbox/" + i.id + "/review", { version: i.version }));
                  } catch (error) {
                    update();
                    throw error;
                  }
                }}>{msg("View full command locally")}</Action>
              ) : (
                <Action
                  className="primary"
                  disabled={approvalDisabled}
                  run={() => decide("approve", review ? { reviewKey: review.reviewKey } : {})}
                >{msg("Allow once")}</Action>
              )}
              {allowSession && (
                <Action disabled={approvalDisabled} run={() => decide("approve_session", review ? { reviewKey: review.reviewKey } : {})}>
                  {msg("Allow future requests")}
                </Action>
              )}
              {!!i.allow_for_run && (
                <Action disabled={approvalDisabled} run={() => decide("approve_run")}>{msg("Allow for this run")}</Action>
              )}
              {!i.single_use && (!!i.allow_for_run || !!i.masked_command) && (
                <Action disabled={approvalDisabled}
                  run={() => decide("approve_goal", review ? { reviewKey: review.reviewKey } : {})}>
                  {i.masked_command ? msg("Grant for assignment") : msg("Allow future actions for this assignment")}
                </Action>
              )}
              <Action disabled={busy} run={() => decide("deny")}>{msg("Deny")}</Action>
            </>
          ) : i.kind === "input" ? (
            <Form
              onSubmit={async (f) =>
                decide("answer", { answers: Object.fromEntries(f.entries()) })
              }
            >
              {JSON.parse(i.action).map((q: Data) => (
                <label key={q.id}>
                  {q.question}
                  {q.options?.length && !q.other ? (
                    <select name={q.id} required>
                      {q.options.map((o: Data) => (
                        <option key={o.label}>{o.label}</option>
                      ))}
                    </select>
                  ) : (
                    <input name={q.id} required maxLength={1000} />
                  )}
                </label>
              ))}
              <button className="primary">{msg("Submit answer")}</button>
            </Form>
          ) : (
            <Form
              onSubmit={async (f) =>
                decide("record", {
                  observed: field(f, "observed"),
                  note: field(f, "note"),
                })
              }
            >
              <label>{msg("Final state verified with the provider")}<select name="observed" defaultValue="" required>
                  <option value="" disabled>{msg("Choose verified outcome")}</option>
                  <option value="succeeded">{msg("Completed")}</option>
                  <option value="failed">{msg("Failed")}</option>
                  <option value="interrupted">{msg("Interrupted")}</option>
                </select>
              </label>
              <label>{msg("Verification evidence")}<input name="note" required />
              </label>
              <button>{msg("Record actual outcome")}</button>
            </Form>
          )}
          <Action
            disabled={busy || i.status === "deferred"}
            run={() => decide("defer")}
          >{msg("Defer")}</Action>
        </div>
      ) : (
        <p>
          <Badge value={i.status} />{" "}
          {i.status === "expired"
            ? msg("This request has expired. Check the linked run. If it was interrupted, open Manage assignment to resume the original thread.")
            : msg("This request is closed.")}
        </p>
      )}
      <div className="links">
        <a href={"#run/" + i.run_id}>{msg("View linked run")}</a>
        <button
          onClick={() =>
            chat({
              kind: "approval",
              ref: i.id,
              goalId: i.goal_id,
              title: i.title,
            })
          }
        >{msg("Follow up on request")}</button>
      </div>
      {data?.audit.length > 0 && (
        <>
          <h3>{msg("Decision log")}</h3>
          {data?.audit.map((a: Data) => (
            <p key={a.id}>
              {dt(a.created)} ·{" "}
              {
                a.actor === "goal_grant" ? msg("Approved under assignment grant") : a.actor === "run_grant" ? msg("Approved under run grant") : (
                  {
                    approve: msg("Approve"),
                    approve_session: msg("Approved this and matching future requests in the current session"),
                    approve_run: msg("Approved for this and subsequent actions in this run"),
                    approve_goal: msg("Approved for this and subsequent actions in this assignment"),
                    revoke_goal: msg("Assignment grant revoked"),
                    deny: msg("Deny"),
                    defer: msg("Defer"),
                    answer: msg("Answered"),
                    record: msg("Final state recorded"),
                  } as Record<string, string>
                )[a.action]
              }
            </p>
          ))}
        </>
      )}
    </section>
  );
}
import { Markdown } from "./Markdown.tsx";

export function Events({ rows }: { rows: Data[] }) {
  return (
    <div className="panel timeline">
      {rows.length ? (
        rows.map((e) => (
          <div className="timeline-item" key={e.id}>
            {e.type === "agent.message" && (
              <div className="message-report">
                <div className="meta">
                  <time>{dt(e.received)}</time>{msg(" Assistant message")}{" "}
                  {e.provider && <Provider value={e.provider} />}
                </div>
                <Markdown text={e.title} />
              </div>
            )}
            <details>
              {e.type === "agent.message" ? (
                <summary>{msg("View event details · ")}{e.method}</summary>
              ) : (
                <summary>
                  <span className={"dot " + e.severity} />
                  <time>{dt(e.received)}</time>
                  <div className="grow">
                    <strong>{e.title}</strong>
                    <div className="meta">
                      {e.method} {e.goal && " · " + e.goal}
                    </div>
                  </div>
                  {e.provider && <Provider value={e.provider} />}
                </summary>
              )}
              <div className="trace">
                <pre>
                  {JSON.stringify(
                    {
                      sequence: e.seq,
                      method: e.method,
                      event: e.type,
                      occurred: e.occurred,
                      data: JSON.parse(e.payload),
                    },
                    null,
                    2,
                  )}
                </pre>
                <a href={"#run/" + e.run_id}>{msg("Open run details")}</a>
              </div>
            </details>
          </div>
        ))
      ) : (
        <div className="empty">{msg("No matching activity")}</div>
      )}
    </div>
  );
}
export function Activity() {
  const goals = useData("/goals"),
    [goal, setGoal] = useState(""),
    [run, setRun] = useState(""),
    [severity, setSeverity] = useState(""),
    [provider, setProvider] = useState(""),
    [search, setSearch] = useState(""),
    [offset, setOffset] = useState(0);
  const runs = useData("/goals/" + (goal || "none") + "/runs");
  const { data, error } = useData(
    "/activity?" +
      new URLSearchParams({
        goalId: goal,
        severity,
        provider,
        search,
        runId: run,
        offset: String(offset),
        limit: "50",
      }),
  );
  return (
    <>
      <Head title={msg("Activity")} sub={msg("Trace original events in chronological order.")} />
      <div className="filters">
        <Filter size={16} />
        <input
          aria-label={msg("Search events")}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder={msg("Search events or protocol methods")}
        />
        <select
          aria-label={msg("Filter by goal")}
          value={goal}
          onChange={(e) => {
            setGoal(e.target.value);
            setRun("");
            setOffset(0);
          }}
        >
          <option value="">{msg("All goals")}</option>
          {goals.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
        <select
          aria-label={msg("Filter by run")}
          value={run}
          onChange={(e) => {
            setRun(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">{msg("All runs")}</option>
          {runs.data?.map((r) => (
            <option value={r.id} key={r.id}>
              {dt(r.created)} {r.id.slice(0, 6)}
            </option>
          ))}
        </select>
        <select
          aria-label={msg("Filter by executor")}
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">{msg("All providers")}</option>
          <option value="demo">DEMO</option>
          <option value="codex">Codex</option>
          <option value="claude">Claude Code</option>
        </select>
        <select
          aria-label={msg("Filter by level")}
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">{msg("All levels")}</option>
          <option value="error">{msg("Error")}</option>
          <option value="warning">{msg("Warning")}</option>
          <option value="info">{msg("Info")}</option>
        </select>
      </div>
      {data ? <Events rows={data} /> : <Status error={error} />}
      <div className="pager">
        <button disabled={!offset} onClick={() => setOffset(offset - 50)}>{msg("Previous page")}</button>
        <button
          disabled={data?.length !== 50}
          onClick={() => setOffset(offset + 50)}
        >{msg("Next page")}</button>
      </div>
    </>
  );
}
export function Run({ id }: { id: string }) {
  const { data: r, error } = useData<Data>("/runs/" + id),
    events = useData("/runs/" + id + "/events?limit=500"),
    art = useData("/runs/" + id + "/artifacts");
  if (!r) return <Status error={error} />;
  return (
    <>
      <a className="back" href={"#goal/" + r.goal_id}>{msg("Back to goal")}</a>
      <Head title={msg("Run details")} sub={dt(r.created) + " · " + id}>
        <Provider value={r.provider} />
        <Badge value={r.status} />
      </Head>
      <div className="panel pad">
        <h2>{msg("Run instruction")}</h2>
        <pre>{r.instruction}</pre>
        <div className="meta">{msg("Thread ")}{r.thread_id || msg("Unassigned")}{msg(" · Turn ")}{r.turn_id || msg("Unassigned")}
        </div>
        {r.selection && <p>{msg("Selected for this run: ")}<Selection choice={r.selection} /></p>}
        {r.status === "unknown" && (
          <Action run={() => api("/runs/" + id + "/reconcile", {})}>{msg("Check provider state")}</Action>
        )}
        {art.data?.map((a) => (
          <p key={a.id}>{msg("Verified file · ")}{a.path}</p>
        ))}
      </div>
      <h2>{msg("Event timeline")}</h2>
      {events.data ? (
        <Events rows={[...events.data].reverse()} />
      ) : (
        <Status error={events.error} />
      )}
    </>
  );
}
export function Settings({ children, connectorPage }: { children: React.ReactNode; connectorPage?: string }) {
  return (
    <div className="settings-page">
      <Head title={msg("Workspace settings")} sub={msg("Manage local connections, authorized projects, and run limits.")} />
      <SettingsContent connectorPage={connectorPage}>{children}</SettingsContent>
    </div>
  );
}

function SettingsContent({ children, connectorPage }: { children: React.ReactNode; connectorPage?: string }) {
  const { data, error } = useData<Data>("/settings");
  const { notice } = useApp();
  if (connectorPage) {
    if (!data) return <Status error={error} />;
    return (
      <React.Suspense fallback={<Status />}>
        <ConnectorSettings key={connectorPage} projects={data.workspaces}
          draftId={/^[0-9a-f-]{36}$/.test(connectorPage) ? connectorPage : undefined}
          subscriptionId={connectorPage.startsWith("subscription:") ? connectorPage.slice(13) : undefined} />
      </React.Suspense>
    );
  }
  return (
    <>
      <SettingsLayout groups={data ? settingsGroups(data, notice, children) : [["Workspace preferences", [["Appearance", children]]]]} />
      {!data && <Status error={error} />}
    </>
  );
}

function settingsGroups(d: Data, notice: (message: string) => void, appearance: React.ReactNode): SettingsGroup[] {
  const panel = (title: SettingsSection[0], content: React.ReactNode): SettingsSection =>
    [title, <section className="panel pad"><h2>{msg(title)}</h2>{content}</section>];
  return [
    ["Projects and subscriptions", [
      panel("Authorized projects", <>
        <p>{msg("Add a local project, then mention its name in chat to work on it.")}</p>
        {d.workspaces.map((w: Data) => (
          <div className="listrow" key={w.id}>
            <div className="grow"><strong>{w.name}</strong><div><code>{w.path}</code></div>
              <small>{w.enabled ? msg("Assignments affected by disabling: {0}", w.affected) : msg("Disabled. Linked assignments are retained.")}</small></div>
            <Action
              run={() =>
                api("/workspaces/" + w.id, { enabled: !w.enabled }, "PATCH")
              }
            >
              {w.enabled ? msg("Disable") : msg("Enable")}
            </Action>
          </div>
        ))}
        <Form
          onSubmit={async (f) => {
            await api("/workspaces", { path: field(f, "path"), name: field(f, "name") || undefined });
            notice(msg("Project authorized"));
          }}
        >
          <label>{msg("Project name (optional)")}<input name="name" maxLength={160} placeholder={msg("For example, work notes")} />
          </label>
          <ProjectFolder canChoose={d.service.canChooseFolder} />
          <button>{msg("Authorize project")}</button>
        </Form>
      </>),
      ["Connectors", <React.Suspense fallback={<Status />}><ConnectorSettings projects={d.workspaces} /></React.Suspense>],
    ]],
    ["Workspace preferences", [
      panel("Runs and briefings", <Limits url="/settings" data={d} settings />),
      ["Main chat memory", <ChatMemory projects={d.workspaces} mode={d.memoryMode} />],
      ["Appearance", appearance],
    ]],
    ["Usage and diagnostics", [
      panel("Token usage", <>
        <TokenUsage label={msg("Workspace total")} usage={d.usage.all} />
        <TokenUsage label={msg("Main chat · Message interpretation")} usage={d.usage.conversation} />
        <TokenUsage label={msg("All assignments · Execution and filtering")} usage={d.usage.goals} />
        <p className="muted">{msg("Totals cover usage reported by the CLIs. Missing records may still have incurred usage. Reminders and quick progress checks do not call a model.")}</p>
        <ModelRouting chat={d.chatProvider} work={d.workProvider} />
      </>),
      panel("Executor connections", <>
        {d.connections.map((connection: Data) => {
          const label = statusLabel(connection.state);
          const detail = connectionDetail(connection.detail);
          const tone = connection.state === "ready" ? "ready" : connection.state === "unavailable" ? "attention" : "neutral";
          return (
            <div className="listrow settings-executor-row" key={connection.id}>
              <div className="grow">
                <strong>{connection.id === "demo" ? msg("Demo adapter") : connection.id === "claude" ? "Claude Code CLI" : "Codex App Server"}</strong>
                {detail && detail !== label && <p>{detail}</p>}
              </div>
              <SettingsStatus tone={tone}>{label}</SettingsStatus>
              {connection.id !== "demo" && (
                <Action
                  run={async () => {
                    const result = await api("/agent-connections/check", { provider: connection.id });
                    notice(connectionDetail(result.detail));
                  }}
                >{msg(connection.id === "claude" ? "Check Claude Code" : "Check connection")}</Action>
              )}
            </div>
          );
        })}
        <Form key={d.chatProvider + ":" + d.workProvider} onSubmit={async f => {
          await api("/settings", { chatProvider: field(f, "chatProvider"), workProvider: field(f, "workProvider") }, "PATCH");
          notice(msg("Executor settings saved"));
        }}>
          <div className="formrow">
            {(["chatProvider", "workProvider"] as const).map(name =>
              <label key={name}>{msg(name === "chatProvider" ? "Chat and Trending filtering" : "New assignments")}
                <select name={name} defaultValue={d[name] ?? "codex"}>
                  <option value="codex">Codex</option>
                  <option value="claude">Claude Code</option>
                </select>
              </label>
            )}
          </div>
          <p className="muted">{msg("Existing assignments keep their executor. Claude Code can read and edit project files. Shell commands, browsing and interactive approvals are unavailable.")}</p>
          <button>{msg("Save executor settings")}</button>
        </Form>
      </>),
      panel("Local service", <>
        <a href="#monitor">{msg("View process usage and assignment status →")}</a>
        <dl>
          <dt>{msg("Scheduler")}</dt>
          <dd><SettingsStatus tone={d.worker ? "ready" : "neutral"}>
            {d.worker ? msg("Running · ") + dt(d.worker) : msg("Awaiting first check")}
          </SettingsStatus></dd>
          <dt>{msg("Execution scope")}</dt>
          <dd>{msg("New independent assignments use their own directory without privilege escalation. Existing projects use their authorized policy.")}</dd>
          <dt>{msg("Briefing generation")}</dt>
          <dd>{msg("Based on saved events and evidence")}</dd>
          <dt>{msg("Data directory")}</dt>
          <dd>
            <code>{d.db}</code>
          </dd>
        </dl>
        {d.service && <RestartService instance={d.service.instance} canRestart={d.service.canRestart} />}
      </>),
      ["Main chat log", <ConversationLogViewer directory={d.db} />],
    ]],
  ];
}

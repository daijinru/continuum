import { msg } from "./i18n.ts";
import React, { useEffect, useState } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronDown,
  ChartNoAxesColumn,
  ShieldCheck,
  SlidersHorizontal,
  Folder,
  Target,
  Play,
  Pause,
  MessageSquare,
  Square,
  Clock3,
  Check,
} from "lucide-react";
import {
  useData,
  api,
  dt,
  Head,
  Badge,
  PendingDecision,
  Provider,
  Status,
  Action,
  useApp,
  Form,
  field,
  Modal,
  type Data,
} from "./lib.tsx";
import { Story } from "./Feed.tsx";
import { TokenUsage, tokenTotal } from "./TokenUsage.tsx";
import { Delivery, Preference } from "./Commission.tsx";
import { AssignmentDescription, AssignmentExcerpt, descriptionText } from "./AssignmentDescription.tsx";

function GoalForm({ close }: { close: () => void }) {
  const { data, error } = useData<Data>("/settings");
  const [path, setPath] = useState(false);
  return (
    <Modal title={msg("New goal")} close={close}>
      {!data ? (
        <Status error={error} />
      ) : (
        <Form
          onSubmit={async (f) => {
            const workspaceId = path
              ? (await api("/workspaces", { path: field(f, "path") })).id
              : field(f, "workspaceId");
            const g = await api("/goals", {
              workspaceId,
              title: field(f, "title"),
              description: field(f, "description"),
              criteria: field(f, "criteria").split("\n").filter(Boolean),
              constraints: field(f, "constraints").split("\n").filter(Boolean),
              provider: field(f, "provider"),
              priority: Number(field(f, "priority")),
            });
            close();
            location.hash = "goal/" + g.id;
          }}
        >
          <label>{msg("Goal name")}<input
              required
              name="title"
              maxLength={120}
              autoFocus
              placeholder={msg("For example, finish the interactive map prototype")}
            />
          </label>
          <label>{msg("Expected outcome")}<textarea required name="description" rows={2} />
          </label>
          <label>{msg("Acceptance criteria (one per line)")}<textarea required name="criteria" rows={2} />
          </label>
          <label>{msg("Constraints (optional)")}<input name="constraints" />
          </label>
          <label>{msg("Allowed project folder")}<select
              name="workspaceId"
              required={!path}
              onChange={(e) => setPath(e.target.value === "new")}
            >
              <option value="">{msg("Choose…")}</option>
              {data?.workspaces
                .filter((w: Data) => w.enabled)
                .map((w: Data) => (
                  <option value={w.id} key={w.id}>
                    {w.path}
                  </option>
                ))}
              <option value="new">{msg("Add local folder…")}</option>
            </select>
          </label>
          {path && (
            <label>{msg("Absolute path")}<input name="path" required placeholder="/Users/…/project" />
            </label>
          )}
          <div className="formrow">
            <label>{msg("Executor")}<select name="provider">
                <option value="demo">{msg("DEMO · Simulated run")}</option>
                <option value="codex">{msg("Codex · Live run")}</option>
                <option value="claude">{msg("Claude Code · File tools only")}</option>
              </select>
            </label>
            <label>{msg("Priority")}<select name="priority" defaultValue="3">
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <button className="primary">{msg("Create goal")}</button>
        </Form>
      )}
    </Modal>
  );
}
const goalsViewKey = "continuum-goals-view";
const goalsViews = { compact: "Compact view", detailed: "Detailed view" } as const;

const liveStatuses = new Set(["queued", "starting", "running", "waiting_approval"]);

function AssignmentActivity({ goal }: { goal: Data }) {
  if (goal.pending > 0) return <PendingDecision>{msg("{0} awaiting a decision", goal.pending)}</PendingDecision>;
  if (goal.health === "blocked" && goal.state !== "blocked") return <strong>{msg("Goal blocked")}</strong>;
  if (goal.latest === "failed") return <strong>{msg("Run failed. Check the log.")}</strong>;
  if (goal.state !== "active" && !liveStatuses.has(goal.latest)) return null;
  return goal.latest ? <Badge value={goal.latest} /> : <span>{msg("Ready for the first run")}</span>;
}

function latestDuration(goal: Data, now: number) {
  if (!goal.latestCreated || (!goal.latestFinished && !liveStatuses.has(goal.latest))) return msg("Duration unknown");
  const end = goal.latestFinished ? Date.parse(goal.latestFinished) : now;
  const ms = Math.max(0, end - Date.parse(goal.latestCreated));
  if (!Number.isFinite(ms)) return msg("Duration unknown");
  const duration = ms < 60_000
    ? (ms / 1000).toFixed(1) + msg(" s")
    : msg("{0} min {1} s", Math.floor(ms / 60_000), Math.floor(ms / 1000) % 60);
  return (goal.latestFinished ? msg("Duration: ") : msg("Elapsed: ")) + duration;
}

export function Goals() {
  const { data, error } = useData("/goals"),
    [creating, set] = useState(false);
  const [view, setView] = useState<keyof typeof goalsViews>(() =>
    localStorage.getItem(goalsViewKey) === "detailed" ? "detailed" : "compact",
  );
  const detailed = view === "detailed";
  const hasLiveRun = detailed && data?.some(g => liveStatuses.has(g.latest) && !g.latestFinished);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!hasLiveRun) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveRun]);
  return (
    <>
      <Head
        title={msg("My assignments")}
        sub={msg("Review your assignments, read recent results, or change the instructions for next time.")}
      >
        <button onClick={() => set(true)}>{msg("Advanced setup")}</button>
        <button className="primary" onClick={() => (location.hash = "chat")}>
          <Plus size={16} />{msg("Give an assignment")}</button>
      </Head>
      <div className="tabs goals-view" role="group" aria-label={msg("Assignment list view")}>
        {(["compact", "detailed"] as const).map((mode) => (
          <button
            key={mode}
            className={view === mode ? "selected" : ""}
            aria-pressed={view === mode}
            onClick={() => {
              setView(mode);
              localStorage.setItem(goalsViewKey, mode);
            }}
          >
            {msg(goalsViews[mode])}
          </button>
        ))}
      </div>
      {!data ? (
        <Status error={error} />
      ) : !data.length ? (
        <div className="empty">{msg("Create your first goal")}</div>
      ) : (
        <div className="panel record-list" data-view={view}>
          {data.map((g) => (
            <a className="goalcard" href={"#goal/" + g.id} key={g.id}>
              {detailed && (
                <div className="tile">
                  <Target />
                </div>
              )}
              <div className="grow">
                {detailed && (
                  <div className="meta">
                    {g.botName && <span>@{g.botName}</span>}
                    <Provider value={g.provider} />
                    <span>{g.workspace}</span>
                  </div>
                )}
                <h2 title={g.title}>{g.title}</h2>
                {detailed && (
                  <div className="meta">
                    {
                      (
                        {
                          at_risk: msg("Open risks"),
                          on_track: msg("On track"),
                          blocked: msg("Goal blocked"),
                          unknown: msg("Awaiting evidence"),
                        } as Record<string, string>
                      )[g.health]
                    }
                  </div>
                )}
                {detailed && <AssignmentExcerpt text={g.description} title={g.title} />}
                <div className="meta goal-status">
                  {!detailed && g.state !== "active" && <Badge value={g.state} />}
                  {g.coordinating && g.state==="active" ? <strong>{msg("Bots working together")}</strong> : <AssignmentActivity goal={g} />}
                  <time dateTime={g.updated}>{dt(g.updated)}</time>
                </div>
                {detailed && g.latest && (
                  <div className="meta">
                    <span>{msg("Latest run · ")}{g.provider !== "demo" ? (
                      <>
                        {g.latestModel || msg("Model not recorded")} ·{" "}
                        {g.latestEffort ? msg("Reasoning effort: ") + g.latestEffort : msg("Reasoning effort not recorded")} ·{" "}
                        {g.latestTokens == null ? msg("Usage not reported") : tokenTotal({ total: g.latestTokens })}
                      </>
                    ) : msg("Demo run")} · {latestDuration(g, now)}</span>
                  </div>
                )}
              </div>
              {detailed && <Badge value={g.state} />}
            </a>
          ))}
        </div>
      )}
      {creating && <GoalForm close={() => set(false)} />}
    </>
  );
}
export function Goal({ id }: { id: string }) {
  const { data: g, error } = useData<Data>("/goals/" + id),
    runs = useData("/goals/" + id + "/runs"),
    reports = useData("/goals/" + id + "/reports"),
    stories = useData("/stories?goalId=" + id);
  const [tab, setTab] = useState("Overview"),
    [pref, setPref] = useState(false),
    [manage, setManage] = useState(false),
    { chat, notice, update } = useApp();
  if (!g) return <Status error={error} />;
  const live = runs.data?.find((r) => !r.finished),
    isActive = g.state === "active";
  const start = (cont: boolean) =>
    api("/goals/" + id + "/start", {
      key: crypto.randomUUID(),
      continue: cont,
    });
  return (
    <>
      <header className="goal-header">
        {g.connectorSource && <p><a href={"#settings/subscription:" + g.connectorSource.subscription_id}>{msg("Triggered by subscription")} {g.connectorSource.subscription_id.slice(0,8)}</a> · {" "}
          <a href={g.connectorSource.link} target="_blank" rel="noreferrer">{g.connectorSource.resource}</a></p>}
        <div className="goal-topline">
          <a className="back" href="#goals">
            <ChevronLeft size={15} />{msg("My assignments")}</a>
          <div className="meta">
            <Provider value={g.provider} />
            <select
              aria-label={msg("Goal status")}
              value={g.state}
              onChange={async (e) => {
                try {
                  await api("/goals/" + id, { state: e.target.value }, "PATCH");
                  update();
                } catch (err) {
                  notice((err as Error).message);
                }
              }}
            >
              {[
                "active",
                "paused",
                "blocked",
                "completed",
                "archived",
                "draft",
              ].map((v, i) => (
                <option key={v} value={v}>
                  {[msg("Active"), msg("Paused"), msg("Blocked"), msg("Completed"), msg("Archived"), msg("Draft")][i]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <h1>{g.title}</h1>
        <div className="goal-facts">
          <span title={g.workspace.path}>
            <Folder size={14} />
            {g.workspace.name}
          </span>
          {isActive && g.arrangement?.next_at && (
            <span>
              <Clock3 size={14} />{msg("Next: ")}{dt(g.arrangement.next_at)}
            </span>
          )}
          {g.approvalGrant && (
            <span>
              <ShieldCheck size={14} />{msg("Approved for this assignment")}</span>
          )}
          {g.usage.total !== null && (
            <span>
              <ChartNoAxesColumn size={14} />
              {tokenTotal(g.usage)}
            </span>
          )}
        </div>
        {g.tasks?.length>0 && <section>
          <h2>{msg("Bot tasks")}</h2>
          {g.tasks.map((task:Data)=><div className="listrow" key={task.task_key}>
            <div className="grow"><strong>{task.stage+1} · @{task.name}</strong>
              <p>{task.description}</p></div>
            {!!task.readOnly && <small>{msg("Read only")}</small>}
            {task.run && <a href={"#run/"+task.run}>{msg("Run details")}</a>}
            {task.status==="waiting"?<small>{msg(g.coordinating?"Waiting for earlier steps":"Not started")}</small>:<Badge value={task.status}/>}
          </div>)}
          {g.teamPause && <div className="panel">
            <strong>{msg("Open point from @{0}", g.teamPause.name)}</strong>
            <p>{g.teamPause.question}</p>
            <p className="meta">{msg("Continue only if the team can finish without an answer. Completed steps will be kept.")}</p>
            <Action className="primary" run={() => api("/goals/" + id + "/continue-team", { run: g.teamPause.run })}>
              {msg("Continue with existing reports")}
            </Action>
          </div>}
        </section>}
        <div className="goal-controls">
          {live ? (
            <a className="btn primary" href={"#run/" + live.id}>{msg("View current run")}</a>
          ) : (
            <Action
              className="primary"
              disabled={
                g.coordinating || !!g.teamPause || !runs.data ||
                !isActive ||
                (g.arrangement && g.arrangement.mode !== "work")
              }
              run={() => start(false)}
            >
              <Play size={15} />{msg("Start run")}</Action>
          )}
          <button
            onClick={() =>
              chat({ kind: "goal", ref: id, goalId: id, title: g.title })
            }
          >
            <MessageSquare size={15} />{msg("Follow up on goal")}</button>
          <button
            className="manage-toggle"
            aria-expanded={manage}
            aria-controls="goal-management"
            onClick={() => setManage(!manage)}
          >
            <SlidersHorizontal size={15} />{msg("Manage assignment")}<ChevronDown size={13} className="disclosure-arrow" />
          </button>
        </div>
      </header>
      <section
        id="goal-management"
        className="goal-management"
        aria-label={msg("Manage assignment")}
        hidden={!manage}
      >
        <div>
          <h3>{msg("Runs and schedule")}</h3>
          {g.arrangement && (
            <p>
              {g.arrangement.mode === "reminder"
                ? msg("Scheduled reminder")
                : g.arrangement.notify === "changes"
                  ? msg("Report new findings")
                  : msg("Deliver as agreed")}{" "}
              ·{" "}
              {g.arrangement.next_at
                ? msg("Scheduled for {0}", dt(g.arrangement.next_at))
                : msg("No upcoming run")}{" "}
              {g.arrangement.last_note}
            </p>
          )}

          <div className="actions">
            <button onClick={() => setPref(true)}>{msg("Edit assignment instructions")}</button>
            {runs.data?.some((r) => r.thread_id) && (
              <Action disabled={!!live || !isActive} run={() => start(true)}>{msg("Resume original thread")}</Action>
            )}
            <Action
              run={() =>
                api("/goals/" + id + (isActive ? "/pause" : "/resume"), {})
              }
            >
              <Pause size={14} />
              {isActive ? msg("Pause new runs") : msg("Resume goal")}
            </Action>
            {live && live.status !== "unknown" && (
              <Action run={() => api("/goals/" + id + "/interrupt", {})}>
                <Square size={13} />{msg("Interrupt run")}</Action>
            )}
          </div>
        </div>
        <div>
          <h3>{msg("Usage and permissions")}</h3>
          <TokenUsage label={msg("Assignment token usage")} usage={g.usage} />
          {g.approvalGrant && (
            <div className="links">
              <a href={"#inbox/" + g.approvalGrant}>{msg("View original grant")}</a>
              {g.maskedCommandGrant && (
                <a href={"#inbox/" + g.maskedCommandGrant}>{msg("Grant includes routine commands with redacted previews")}</a>
              )}
              <Action
                run={async () => {
                  await api("/goals/" + id + "/revoke-approval", {
                    grant: g.approvalGrant,
                  });
                  notice(msg("Assignment grant revoked. Future actions will ask again."));
                }}
              >{msg("Revoke assignment grant")}</Action>
            </div>
          )}
        </div>
      </section>
      {pref && <Preference goalId={id} close={() => setPref(false)} />}
      <div className="tabs line">
        {(["Overview", "Run history", "Scheduled tasks", "Instruction history"] as const)
          .filter((t) => !(t === "Scheduled tasks" && g.arrangement))
          .map((t) => (
            <button
              key={t}
              className={tab === t ? "selected" : ""}
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
            >
              {msg(t)}
            </button>
          ))}
      </div>
      {tab === "Overview" && (
        <>
          <AssignmentDescription text={descriptionText(g.description, g.title)} source={g.connectorSource} />
          <section>
            <h2>{msg("Past deliveries")}</h2>
            {g.nativeResults?.length || reports.data?.length ? (
              <div className="panel record-list">
                {g.nativeResults?.length
                  ? g.nativeResults.map((r: Data) => (
                      <Delivery
                        key={r.id}
                        inGoal
                        r={{
                          native: true,
                          goal_id: id,
                          updated: r.created,
                          summary: r.body,
                        }}
                      />
                    ))
                  : reports.data!.map((r) => (
                      <Delivery key={r.id} r={r} inGoal />
                    ))}
              </div>
            ) : !reports.data ? (
              <Status error={reports.error} />
            ) : (
              <p>
                {live?.status === "waiting_approval"
                  ? msg("Waiting for your decision.")
                  : live
                    ? msg("Work is underway. Results will appear here.")
                    : runs.data?.[0]?.status === "failed" ||
                        g.messages?.[0]?.status === "failed"
                      ? msg("This run did not finish. Check the run history for details.")
                      : msg("No deliveries yet.")}{" "}
                {live?.status === "waiting_approval" && (
                  <a href="#inbox">{msg("Review")}</a>
                )}
              </p>
            )}
          </section>
          <details className="section-disclosure">
            <summary>{msg("Original request and acceptance records")}</summary>
            <section>
              <h2>{msg("Acceptance criteria")}</h2>
              <ul className="criteria">
                {JSON.parse(g.criteria).map((c: string, i: number) => (
                  <li key={i}>
                    <Action
                      className="criterion"
                      run={() =>
                        api("/goals/" + id + "/check", {
                          criterion: c,
                          checked: !g.checks.some(
                            (v: Data) => v.criterion === c,
                          ),
                        })
                      }
                    >
                      {g.checks.some((v: Data) => v.criterion === c) ? (
                        <Check size={14} />
                      ) : (
                        <span className="check-square" />
                      )}
                      {c}
                    </Action>
                  </li>
                ))}
              </ul>
              <h3>{msg("Instructions for future runs")}</h3>
              <p>
                {JSON.parse(g.constraints_json).join(" · ") || msg("No additional constraints")}
              </p>
              <div className="meta">
                <Folder size={15} />
                {g.workspace.path}
              </div>
            </section>
          </details>
          <details className="section-disclosure">
            <summary>{msg("Progress and file evidence")}</summary>
            <section>
              <h2>{msg("Work progress")}</h2>
              <div>
                {stories.data?.length ? (
                  stories.data.map((st) => <Story key={st.id} s={st} />)
                ) : (
                  <p className="empty">{msg("No work recorded yet")}</p>
                )}
              </div>
            </section>
            <section>
              <h2>{msg("Verified files")}</h2>
              <div>
                {g.artifacts.length
                  ? g.artifacts.map((a: Data) => (
                      <p key={a.id}>
                        <Check size={14} /> <code>{a.path}</code> ·{" "}
                        {dt(a.verified)} ·{" "}
                        <a href={"#run/" + a.run_id}>{msg("View source")}</a>
                      </p>
                    ))
                  : msg("No verified files yet")}
              </div>
            </section>
          </details>
        </>
      )}
      {tab === "Run history" && (
        <div className="panel">
          {runs.data?.length ? (
            runs.data.map((r) => (
              <a key={r.id} href={"#run/" + r.id} className="listrow">
                <Clock3 size={17} />
                <b>{dt(r.created)}</b>
                <Provider value={r.provider} />
                <Badge value={r.status} />
              </a>
            ))
          ) : (
            <p className="empty">{msg("No runs yet")}</p>
          )}
        </div>
      )}
      {tab === "Instruction history" && (
        <div className="panel">
          {g.messages.length ? (
            g.messages.map((m: Data) => (
              <div className="listrow" key={m.id}>
                <div className="grow">
                  <AssignmentDescription text={m.content} source={m.content === g.description ? g.connectorSource : undefined} />
                  <div className="meta">{dt(m.created)}</div>
                </div>
                <Badge value={m.status} />
              </div>
            ))
          ) : (
            <p className="empty">{msg("No follow-up instructions yet")}</p>
          )}
        </div>
      )}
      {tab === "Scheduled tasks" && (
        <>
          <section className="panel pad">
            <h2>{msg("Authorize future runs")}</h2>
            <Form
              onSubmit={async (f) => {
                await api("/goals/" + id + "/schedules", {
                  kind: field(f, "kind"),
                  minutes: Number(field(f, "minutes")),
                  nextAt: new Date(field(f, "nextAt")).toISOString(),
                  instruction: field(f, "instruction"),
                });
                notice(msg("Schedule saved"));
              }}
            >
              <label>{msg("Run instructions")}<textarea name="instruction" required rows={2} />
              </label>
              <div className="formrow">
                <label>{msg("Repeat")}<select name="kind">
                    <option value="one_off">{msg("Once")}</option>
                    <option value="interval">{msg("At intervals")}</option>
                  </select>
                </label>
                <label>{msg("Interval (minutes)")}<input
                    type="number"
                    name="minutes"
                    min="1"
                    defaultValue="60"
                    required
                  />
                </label>
              </div>
              <label>{msg("Next run time")}<input required name="nextAt" type="datetime-local" />
              </label>
              <button className="primary">{msg("Authorize schedule")}</button>
            </Form>
            {g.jobs.map((j: Data) => (
              <div className="listrow" key={j.id}>
                <div className="grow">
                  {j.instruction}
                  <div className="meta">
                    {dt(j.next_at)} · {j.last_error}
                  </div>
                </div>
                <Badge value={j.state} />
                {j.state !== "disabled" && (
                  <Action run={() => api("/schedules/" + j.id + "/stop", {})}>{msg("Stop")}</Action>
                )}
              </div>
            ))}
          </section>
          <section className="panel pad">
            <h2>{msg("Run limits for this goal")}</h2>
            <Limits url={"/goals/" + id + "/limits"} data={g.limits} />
          </section>
        </>
      )}
    </>
  );
}
export function Limits({
  url,
  data,
  settings = false,
}: {
  url: string;
  data: Data;
  settings?: boolean;
}) {
  const { notice } = useApp();
  return (
    <Form
      onSubmit={async (f) => {
        const cfg: Data = {};
        for (const k of ["budget", "cooldown", "maxMinutes"])
          cfg[k] = Number(field(f, k));
        if (settings) cfg.dailyTime = field(f, "dailyTime");
        await api(url, cfg, "PATCH");
        notice(msg("Settings saved"));
      }}
    >
      <div className="formrow">
        {[
          ["budget", msg("Daily run limit"), 1, 48],
          ["cooldown", msg("Cooldown (minutes)"), 0, 1440],
          ["maxMinutes", msg("Maximum run time (minutes)"), 1, 240],
        ].map(([k, t, min, max]) => (
          <label key={k}>
            {t}
            <input
              required
              type="number"
              name={String(k)}
              min={min}
              max={max}
              defaultValue={data[k]}
            />
          </label>
        ))}
      </div>
      {settings && (
        <label>{msg("Daily briefing time")}<input
            required
            type="time"
            name="dailyTime"
            defaultValue={data.dailyTime}
          />
        </label>
      )}
      <button>{msg("Save settings")}</button>
    </Form>
  );
}

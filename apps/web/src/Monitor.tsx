import { locale, msg, type Message } from "./i18n.ts";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, dt, Head, PendingDecision, Status } from "./lib.tsx";
import type { MonitorSnapshot, WorkStatus } from "../../../packages/contracts/src/monitor.ts";

type Task = MonitorSnapshot["tasks"][number];
const labels: Record<Task["state"], Message> = {
  starting: "Starting up",
  running: "Running",
  watching: "Checking trending repositories",
  queued: "Awaiting dispatch",
  waiting_approval: "Awaiting your decision",
  unknown: "Disconnected, check required",
  scheduled: "Scheduled",
  idle: "Idle",
  paused: "Future work paused",
  blocked: "Blocked",
};
const groups: [Message, Task["state"][]][] = [
  ["Working now", ["starting", "running", "watching"]],
  ["Needs attention", ["unknown", "waiting_approval", "blocked"]],
  ["Queued or scheduled", ["queued", "scheduled"]],
  ["Other assignments", ["idle", "paused"]],
];
const number = (n: number) =>
  n.toLocaleString(locale(), { maximumFractionDigits: 1 });

function useMonitorSnapshot<T>(path: string) {
  const [data, setData] = useState<T>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const active = useRef(false),
    loading = useRef(false);
  const refresh = useCallback(async () => {
    if (!active.current || loading.current || document.hidden) return;
    loading.current = true;
    setBusy(true);
    try {
      const snapshot: T = await api(path);
      if (active.current) {
        setData(snapshot);
        setError("");
      }
    } catch {
      if (active.current) setError(msg("Could not refresh monitor data"));
    } finally {
      loading.current = false;
      if (active.current) setBusy(false);
    }
  }, [path]);
  useEffect(() => {
    active.current = true;
    void refresh();
    const timer = setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refresh]);
  return { data, error, busy, refresh };
}

export function WorkStatusLink() {
  const { data, error } = useMonitorSnapshot<WorkStatus>("/conversation/work-status");
  if (!data || error) return null;
  const { kind, count, targetId } = data;
  const decision = kind === "decision";
  let href = "#monitor";
  if (decision) href = targetId ? "#inbox/" + targetId : "#inbox";
  else if (targetId) href = "#goal/" + targetId;
  return (
    <a className={"toolbar-link work-status" + (decision ? " needs-decision" : "")} href={href}>
      {decision
        ? <PendingDecision>{msg("{0} awaiting a decision", count)}</PendingDecision>
        : msg("{0} running", count)}
    </a>
  );
}

export function Monitor() {
  const { data, error, busy, refresh } = useMonitorSnapshot<MonitorSnapshot>("/system/monitor");
  const procs = data?.processes;
  const working = data?.tasks.filter((t) =>
    groups[0][1].includes(t.state),
  ).length;
  const byRun = new Map(
    data?.tasks.filter((t) => t.runId).map((t) => [t.runId, t]),
  );
  return (
    <>
      <Head title={msg("Run monitor")} sub={msg("See local resource usage and what each assignment is doing.")}>
        <button onClick={refresh} disabled={busy}>
          {busy ? msg("Refreshing…") : msg("Refresh")}
        </button>
      </Head>
      {!data ? (
        <Status error={error} />
      ) : (
        <>
          <p className="meta">
            {error ? error + msg(". Showing the previous snapshot.") : msg("Refreshes every five seconds while this page is visible.")}{" "}{msg("Sampled at")}{" "}
            {new Date(data.sampledAt).toLocaleTimeString(locale(), {
              hour12: false,
            })}
          </p>
          <section className="panel pad">
            <h2>
              {working
                ? msg("Active assignments: {0}", working)
                : msg("No assignments confirmed active")}
            </h2>
            {procs ? (
              <p>
                <strong>
                  CPU {number(procs.reduce((n, p) => n + p.cpu, 0))}%
                </strong>{" "}{msg("· Resident memory ")}{number(procs.reduce((n, p) => n + p.rssMiB, 0))} MiB
                · {procs.length}{msg(" processes")}</p>
            ) : (
              <p role="status">{msg("Process usage is unavailable. Assignment status is still visible.")}</p>
            )}
            {!data.tasks.length ? (
              <p>{msg("No assignments to monitor.")}</p>
            ) : (
              groups.map(([group, states]) => {
                const tasks = data.tasks.filter((t) =>
                  states.includes(t.state),
                );
                if (!tasks.length) return null;
                return (
                  <details key={group} open={group !== "Other assignments"}>
                    <summary>
                      {msg(group)} · {tasks.length}
                    </summary>
                    {tasks.map((t) => (
                      <div className="listrow" key={t.id}>
                        <div className="grow">
                          <a href={"#goal/" + t.id}>{t.title}</a>
                          <p>
                            {msg(labels[t.state])}
                            {t.demo ? " · DEMO" : ""}
                            {t.nextAt && t.state === "scheduled"
                              ? msg(" · Scheduled for ") + dt(t.nextAt)
                              : ""}
                          </p>
                        </div>
                        {t.runId && <a href={"#run/" + t.runId}>{msg("View run")}</a>}
                      </div>
                    ))}
                  </details>
                );
              })
            )}
          </section>
          <section className="panel pad">
            <h2>{msg("Local processes")}</h2>
            {procs && (
              <details>
                <summary>{msg("View process details")}</summary>
                {procs.map((p) => (
                  <div className="listrow" key={p.pid}>
                    <div className="grow">
                      <strong>
                        {
                          {
                            service: msg("Workspace service and scheduler"),
                            executor: msg("Codex executor"),
                            helper: msg("Workspace child process"),
                          }[p.role]
                        }
                      </strong>
                      <p>
                        PID {p.pid} · CPU {number(p.cpu)}% · {number(p.rssMiB)}{" "}
                        MiB
                      </p>
                      {p.runId && (
                        <a href={"#run/" + p.runId}>
                          {byRun.get(p.runId)?.title || msg("Linked run")}
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </details>
            )}
            <p className="muted">{msg("Counts the service and its current child processes. CPU is reported by the system, with 100% roughly equal to one core. Adding resident memory across processes can count shared pages twice.")}</p>
            <p className="muted">{msg("Scheduled assignments do not each keep an executor running. An executor waiting for a decision may stay in memory.")}</p>
          </section>
        </>
      )}
    </>
  );
}

import React, { useState } from "react";
import { CheckCircle2, Folder, LockKeyhole, ShieldCheck } from "lucide-react";
import { msg } from "./i18n.ts";
import { Action, api, dt, Status, useData, type Data } from "./lib.tsx";
import { ProjectTest } from "./ProjectTest.tsx";
import { RecoveryActions } from "./TeamActivity.tsx";
import "./permissions.css";

export function Permissions() {
  const { data, error } = useData<Data>("/permissions");
  const [tab, select] = useState(0);
  if (!data || error) return <Status error={error} />;
  const { pending, blocked, grants, projects, folders, home } = data;
  const tabs = [
    msg("Needs attention"),
    msg("Active grants"),
    msg("Project access"),
  ];
  const counts = [
    pending.length + blocked.length,
    grants.length,
    projects.length,
  ];
  return (
    <div className="permissions">
      <header>
        <ShieldCheck size={22} />
        <h1>{msg("Permissions")}</h1>
      </header>
      <div className="permission-tabs">
        {tabs.map((title, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === tab}
            onClick={() => select(i)}
          >
            {title}
            <span>{counts[i]}</span>
          </button>
        ))}
      </div>
      <section aria-label={tabs[tab]} className="panel">
        {tab === 0 && (
          <>
            {!counts[0] && (
              <p className="permission-empty">
                <CheckCircle2 size={19} />
                {msg("No pending requests or blocked checks.")}
              </p>
            )}
            {pending.map((item: Data) => (
              <div className="permission-row" key={item.id}>
                <div>
                  <small>
                    {item.project} · {dt(item.created)}
                  </small>
                  <strong>{item.title}</strong>
                  <small>
                    {msg(
                      item.status === "deferred"
                        ? "Deferred request"
                        : "Action approval",
                    )}
                    {item.expires &&
                      " · " + msg("Expires {0}", dt(item.expires))}
                  </small>
                </div>
                <a href={"#inbox/" + item.id}>{msg("Review")}</a>
              </div>
            ))}
            {blocked.map((item: Data) => (
              <div className="permission-block" key={item.root}>
                <div className="permission-row">
                  <div>
                    <small>
                      {item.recovery.project} · {msg("Blocked check")}
                    </small>
                    <strong>{item.title}</strong>
                  </div>
                  <a href={"#goal/" + item.root}>{msg("Team details")}</a>
                </div>
                <RecoveryActions
                  root={item.root}
                  recovery={item.recovery}
                  configure={() => select(2)}
                />
              </div>
            ))}
          </>
        )}
        {tab === 1 && (
          <>
            <p>
              {msg(
                "These grants cover routine commands and file changes. Revoking stops future automatic approvals. Executor session decisions stay with the executor.",
              )}
            </p>
            {!grants.length && (
              <p className="permission-empty">
                <LockKeyhole size={18} />
                {msg("No active run or assignment grants.")}
              </p>
            )}
            {grants.map((g: Data) => (
              <div className="permission-row" key={g.source}>
                <div>
                  <small>
                    {g.project} ·{" "}
                    {msg(
                      g.scope === "run"
                        ? "Until this run ends"
                        : "Across assignment runs",
                    )}
                  </small>
                  <strong>{g.title}</strong>
                  {!!g.masked && (
                    <small>
                      {msg(
                        "Grant includes routine commands with redacted previews",
                      )}
                    </small>
                  )}
                  <a href={"#inbox/" + g.source}>
                    {msg("View original grant")}
                  </a>
                </div>
                <Action
                  run={() =>
                    api(
                      (g.scope === "run" ? "/runs/" : "/goals/") +
                        g.target +
                        "/revoke-approval",
                      { grant: g.source },
                    )
                  }
                >
                  {msg(
                    g.scope === "run"
                      ? "Revoke run grant"
                      : "Revoke assignment grant",
                  )}
                </Action>
              </div>
            ))}
          </>
        )}
        {tab === 2 && (
          <>
            <p>
              <a href="#settings">{msg("Manage authorized projects")}</a>
            </p>
            {projects.map((w: Data) => (
              <div className="permission-row" key={w.id}>
                <Folder size={16} />
                <div>
                  <strong>{w.name}</strong>
                  <code>{w.path}</code>
                  {w.enabled ? (
                    <ProjectTest project={w} home={home} />
                  ) : (
                    <small>
                      {msg("Disabled. Linked assignments are retained.")}
                    </small>
                  )}
                </div>
              </div>
            ))}
            {!!folders.length && (
              <>
                <h2>{msg("Bot folder access")}</h2>
                {folders.map((f: Data) => (
                  <div className="permission-row" key={f.id + f.workspace}>
                    <div>
                      <a href={"#bots/" + f.id}>{f.name}</a>
                      <code>{f.path}</code>
                    </div>
                    <small>
                      {msg(
                        !f.enabled
                          ? "Access disabled"
                          : f.writable
                            ? "Read and write"
                            : "Read only",
                      )}
                    </small>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}

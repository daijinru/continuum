import React, { useEffect, useState } from "react";
import { Gitlab } from "lucide-react";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { Action, api, Form, useApp } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { RepositoryWatchManager } from "./RepositoryWatchManager.tsx";

const root = "/connectors/gitlab";
type Setup = { base: string; redirect: string };
type Session = { id: string; url: string };

function Registration({ close }: { close: () => void }) {
  const [base, setBase] = useState("https://gitlab.com");
  const [setup, setSetup] = useState<Setup>();
  const [importing, setImporting] = useState(false);
  if (importing)
    return (
      <Form
        onSubmit={async (fields) => {
          let config: unknown;
          try {
            config = JSON.parse(String(fields.get("config")));
          } catch {
            throw Error(msg("Paste the configuration copied from Continuum."));
          }
          await api(root + "/instances", config);
          close();
        }}
      >
        <label>
          {msg("Team configuration")}
          <textarea name="config" required />
        </label>
        <div className="actions">
          <button className="primary">{msg("Save application")}</button>
          <button type="button" onClick={() => setImporting(false)}>
            {msg("Cancel")}
          </button>
        </div>
      </Form>
    );
  return (
    <Form
      onSubmit={async (fields) => {
        if (!setup) {
          setSetup(await api(root + "/setup", { base }));
          return;
        }
        await api(root + "/instances", {
          base: setup.base,
          client_id: fields.get("client"),
        });
        close();
      }}
    >
      <label>
        {msg("GitLab service URL")}
        <input
          type="url"
          value={base}
          required
          onChange={(e) => {
            setBase(e.target.value);
            setSetup(undefined);
          }}
        />
      </label>
      {setup && (
        <>
          <p>{msg("Use an existing Application ID from your team, or register one below.")}</p>
          <label>
            Application ID
            <input required name="client" maxLength={128} pattern="[A-Za-z0-9_\-]+" autoComplete="off" />
          </label>
          <details>
            <summary>{msg("Register an OAuth application")}</summary>
            <p>
              {msg(
                "In GitLab, open Applications and add a public application. Clear Confidential, select read_api and paste this redirect URI.",
              )}
            </p>
            <label>
              {msg("Redirect URI")}
              <input readOnly value={setup.redirect} onFocus={(e) => e.target.select()} />
            </label>
          </details>
        </>
      )}
      <div className="actions">
        <button className="primary">{msg(setup ? "Save application" : "Continue")}</button>
        {!setup && (
          <button type="button" onClick={() => setImporting(true)}>
            {msg("Import team configuration")}
          </button>
        )}
        <button type="button" onClick={close}>
          {msg("Cancel")}
        </button>
      </div>
    </Form>
  );
}

export function GitLabSettings({
  settings,
  connections,
}: {
  settings: ConnectorView["gitlab"];
  connections: ConnectorView["connections"];
}) {
  const [editing, setEditing] = useState(false);
  const [session, setSession] = useState<Session | undefined>(() => {
    const id = sessionStorage.getItem("gitlab.authorization");
    return id ? { id, url: "" } : undefined;
  });
  const [manager, setManager] = useState("");
  const [remove, setRemove] = useState("");
  const [error, setError] = useState("");
  const { update, notice } = useApp();

  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await api(root + "/authorization/" + session!.id + "/status", {});
        if (!active) return;
        if (["pending", "exchanging"].includes(result.status)) {
          timer = setTimeout(poll, 1000);
        } else {
          sessionStorage.removeItem("gitlab.authorization");
          setSession(undefined);
          if (result.status === "authorized") {
            setManager(result.account);
            setError("");
            update();
          } else
            setError(
              msg(
                result.status === "denied"
                  ? "GitLab authorization was declined."
                  : result.status === "expired"
                    ? "GitLab authorization expired. Start again."
                    : "GitLab sign-in failed. Check the application, redirect URI and network, then try again.",
              ),
            );
        }
      } catch (e) {
        if (active) {
          setError((e as Error).message);
          timer = setTimeout(poll, 3000);
        }
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [session]);
  async function authorize(instance: string) {
    setError("");
    const next: Session = await api(root + "/instances/" + instance + "/authorize", {});
    sessionStorage.setItem("gitlab.authorization", next.id);
    setSession(next);
    window.open(next.url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="connector-credentials gitlab-settings">
      <div className="connector-identity">
        <span className="tile">
          <Gitlab size={21} aria-hidden="true" />
        </span>
        <div>
          <h3>GitLab</h3>
          <p>{msg("Watch issue labels in selected repositories.")}</p>
        </div>
      </div>
      {!editing && <button onClick={() => setEditing(true)}>{msg("Add GitLab service")}</button>}
      {editing && <Registration close={() => setEditing(false)} />}
      {settings.instances.map((instance) => (
        <section className="gitlab-instance" key={instance.id}>
          <div className="section-head">
            <strong>{instance.base}</strong>
            <Action disabled={!!session} run={() => authorize(instance.id)}>
              {msg("Authorize with GitLab")}
            </Action>
          </div>
          <details>
            <summary>{msg("Application settings")}</summary>
            <label>
              Application ID
              <input readOnly value={instance.client_id} onFocus={(e) => e.target.select()} />
            </label>
            <Action
              run={async () => {
                await navigator.clipboard.writeText(
                  JSON.stringify({
                    base: instance.base,
                    client_id: instance.client_id,
                  }),
                );
                notice(msg("Copied service address and Application ID"));
              }}
            >
              {msg("Copy team configuration")}
            </Action>
          </details>
          {settings.accounts
            .filter((a) => a.instance === instance.id && a.state !== "disconnected")
            .map((account) => (
              <div key={account.id} className="gitlab-account">
                <div className="actions">
                  <strong>@{account.username}</strong>
                  {account.state === "removing" ? (
                    <span>{msg("Disconnecting account…")}</span>
                  ) : (
                    <>
                      <span>
                        {msg(account.state === "connected" ? "Authorized" : "Reconnect to restore access")}
                      </span>
                      {account.state === "connected" && manager !== account.id && (
                        <button onClick={() => setManager(account.id)}>
                          {msg("Manage watched projects")}
                        </button>
                      )}
                      <button onClick={() => setRemove(account.id)}>{msg("Disconnect account")}</button>
                    </>
                  )}
                </div>
                {remove === account.id && (
                  <div className="actions">
                    <span>{msg("Disconnect this account and pause all its watches?")}</span>
                    <Action
                      run={async () => {
                        await api(root + "/accounts/" + account.id + "/disconnect", {});
                        setRemove("");
                        setManager("");
                      }}
                    >
                      {msg("Disconnect account")}
                    </Action>
                    <button onClick={() => setRemove("")}>{msg("Cancel")}</button>
                  </div>
                )}
                {manager === account.id && account.state === "connected" && (
                  <div className="github-authorization">
                    <RepositoryWatchManager
                      account={account.id}
                      provider={"gitlab:" + account.id}
                      connections={connections}
                      fresh={false}
                      reauthorize={false}
                      close={() => setManager("")}
                    />
                  </div>
                )}
              </div>
            ))}
        </section>
      ))}
      {session && (
        <div className="actions gitlab-pending">
          <span role="status">{msg("Waiting for GitLab authorization…")}</span>
          {session.url && (
            <a href={session.url} target="_blank" rel="noreferrer">
              {msg("Open GitLab sign-in")}
            </a>
          )}
          <Action
            run={async () => {
              if (!(await api(root + "/authorization/" + session.id + "/cancel", {}))) return;
              sessionStorage.removeItem("gitlab.authorization");
              setSession(undefined);
              setError("");
            }}
          >
            {msg("Cancel")}
          </Action>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

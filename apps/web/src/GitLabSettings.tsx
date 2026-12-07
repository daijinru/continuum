import React, { useEffect, useState } from "react";
import { Gitlab } from "lucide-react";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { Action, api, field, Form, useApp } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { RepositoryWatchManager } from "./RepositoryWatchManager.tsx";

const root = "/connectors/gitlab";
type Setup = { base: string; redirect: string };
type Instance = ConnectorView["gitlab"]["instances"][number];
type Session = { id: string; url: string; manualInstance?: string };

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
          redirect_uri: fields.get("redirect") || undefined,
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
              <input
                type="url"
                name="redirect"
                defaultValue={setup.redirect}
                maxLength={2048}
                onFocus={(e) => e.target.select()}
              />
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

function ApplicationSettings({ instance, hasAccounts }: { instance: Instance; hasAccounts: boolean }) {
  const [original, setOriginal] = useState<Instance>();
  const [base, setBase] = useState("");
  const [client, setClient] = useState("");
  const { update, notice } = useApp();
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) setOriginal(undefined);
      }}
    >
      <summary>{msg("Application settings")}</summary>
      {original ? (
        <Form
          onSubmit={async (fields) => {
            try {
              await api(root + "/instances/" + original.id, {
                base,
                client_id: client,
                redirect_uri: fields.get("redirect") || undefined,
                revision: original.revision,
              });
            } catch (error) {
              update();
              throw error;
            }
            setOriginal(undefined);
          }}
        >
          <label>
            {msg("GitLab service URL")}
            <input type="url" required value={base} onChange={(e) => setBase(e.target.value)} />
          </label>
          <label>
            Application ID
            <input required value={client} maxLength={128} onChange={(e) => setClient(e.target.value)} />
          </label>
          <label>
            {msg("Redirect URI")}
            <input type="url" name="redirect" defaultValue={original.redirect_uri} maxLength={2048} />
          </label>
          <p>
            {msg(
              "Use the same Redirect URI in GitLab. Leave this field empty to restore the default for this service.",
            )}
          </p>
          {hasAccounts &&
            (base.trim().replace(/\/+$/, "") !== original.base ? (
              <p>
                {msg(
                  "Changing the service stops its watches and keeps their history. Sign in and choose projects on the new service.",
                )}
              </p>
            ) : (
              client.trim() !== original.client_id && (
                <p>{msg("After changing the Application ID, sign in again to resume existing watches.")}</p>
              )
            ))}
          <div className="actions">
            <button className="primary">{msg("Save application")}</button>
            <button type="button" onClick={() => setOriginal(undefined)}>
              {msg("Cancel")}
            </button>
          </div>
        </Form>
      ) : (
        <>
          <label>
            Application ID
            <input readOnly value={instance.client_id} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            {msg("Redirect URI")}
            <input readOnly value={instance.redirect_uri} onFocus={(e) => e.target.select()} />
          </label>
          <div className="actions">
            <button
              onClick={() => {
                setBase(instance.base);
                setClient(instance.client_id);
                setOriginal(instance);
              }}
            >
              {msg("Edit application settings")}
            </button>
            <Action
              run={async () => {
                await navigator.clipboard.writeText(instance.redirect_uri);
                notice(msg("Callback copied"));
              }}
            >
              {msg("Copy callback")}
            </Action>
            <Action
              run={async () => {
                const { base, client_id, redirect_uri } = instance;
                await navigator.clipboard.writeText(JSON.stringify({ base, client_id, redirect_uri }));
                notice(msg("Copied GitLab configuration"));
              }}
            >
              {msg("Copy team configuration")}
            </Action>
          </div>
        </>
      )}
    </details>
  );
}

function ManualSignIn({ session, cancel }: { session: Session; cancel: () => Promise<void> }) {
  const { notice } = useApp();
  return (
    <div className="gitlab-manual-signin">
      <p>
        {msg(
          "Open the authorization link in your browser and approve access. Copy the complete address after GitLab redirects, even if the page cannot load.",
        )}
      </p>
      <div className="actions">
        <a href={session.url} target="_blank" rel="noreferrer">
          {msg("Open GitLab sign-in")}
        </a>
        <Action
          run={async () => {
            await navigator.clipboard.writeText(session.url);
            notice(msg("Authorization link copied"));
          }}
        >
          {msg("Copy authorization link")}
        </Action>
      </div>
      <Form
        onSubmit={async (fields) => {
          await api(root + "/authorization/" + session.id + "/callback", {
            callback: fields.get("callback"),
          });
        }}
      >
        <label>
          {msg("Paste the complete callback URL")}
          <input
            type="url"
            required
            name="callback"
            maxLength={8192}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
          />
        </label>
        <div className="actions">
          <button className="primary">{msg("Complete authorization")}</button>
          <button
            type="button"
            onClick={async () => {
              try {
                await cancel();
              } catch (e) {
                notice((e as Error).message);
              }
            }}
          >
            {msg("Cancel")}
          </button>
        </div>
      </Form>
    </div>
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
  const [manualByInstance, setManualByInstance] = useState<Record<string, boolean>>({});
  const [manager, setManager] = useState("");
  const [remove, setRemove] = useState("");
  const [error, setError] = useState("");
  const { update } = useApp();

  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await api(root + "/authorization/" + session!.id + "/status", {});
        if (!active) return;
        if (["pending", "exchanging"].includes(result.status)) {
          if (result.manual && !session!.manualInstance) {
            setSession({ id: session!.id, url: result.manual.url, manualInstance: result.manual.instance });
            return;
          }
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
  async function authorize(instance: string, manualRedirect?: string) {
    setError("");
    const manual = manualRedirect !== undefined;
    const next: Session = await api(root + "/instances/" + instance + "/authorize", {
      manual,
      redirect_uri: manualRedirect || undefined,
    });
    sessionStorage.setItem("gitlab.authorization", next.id);
    setSession({ ...next, manualInstance: manual ? instance : undefined });
    if (!manual) window.open(next.url, "_blank", "noopener,noreferrer");
  }
  async function cancel() {
    if (!session || !(await api(root + "/authorization/" + session.id + "/cancel", {}))) return;
    sessionStorage.removeItem("gitlab.authorization");
    setSession(undefined);
    setError("");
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
            <div className="actions">
              <label className="gitlab-manual-toggle">
                <input
                  type="checkbox"
                  disabled={!!session}
                  checked={session?.manualInstance === instance.id || !!manualByInstance[instance.id]}
                  onChange={(e) =>
                    setManualByInstance({ ...manualByInstance, [instance.id]: e.target.checked })
                  }
                />
                {msg("Manual authorization")}
              </label>
              {!manualByInstance[instance.id] && session?.manualInstance !== instance.id && (
                <Action disabled={!!session} run={() => authorize(instance.id)}>
                  {msg("Authorize with GitLab")}
                </Action>
              )}
            </div>
          </div>
          {manualByInstance[instance.id] && !session && (
            <Form onSubmit={(fields) => authorize(instance.id, field(fields, "redirect"))}>
              <label>
                {msg("Callback URL for this sign-in (optional)")}
                <input
                  type="url"
                  name="redirect"
                  maxLength={2048}
                  placeholder={instance.redirect_uri}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  aria-describedby={"manual-redirect-" + instance.id}
                />
              </label>
              <p id={"manual-redirect-" + instance.id}>
                {msg(
                  "Use an HTTPS or local HTTP address registered with this GitLab application. Leave blank to use the saved callback.",
                )}
              </p>
              <div className="actions">
                <button>{msg("Authorize with GitLab")}</button>
              </div>
            </Form>
          )}
          {session?.manualInstance === instance.id && <ManualSignIn session={session} cancel={cancel} />}
          <ApplicationSettings
            instance={instance}
            hasAccounts={settings.accounts.some(
              (a) => a.instance === instance.id && a.base === instance.base && a.state !== "disconnected",
            )}
          />
          {settings.accounts
            .filter(
              (a) => a.instance === instance.id && a.base === instance.base && a.state !== "disconnected",
            )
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
      {session && !session.manualInstance && (
        <div className="actions gitlab-pending">
          <span role="status">{msg("Waiting for GitLab authorization…")}</span>
          {session.url && (
            <a href={session.url} target="_blank" rel="noreferrer">
              {msg("Open GitLab sign-in")}
            </a>
          )}
          <Action run={cancel}>{msg("Cancel")}</Action>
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

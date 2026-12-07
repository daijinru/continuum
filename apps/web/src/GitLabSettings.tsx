import React, { useEffect, useId, useRef, useState } from "react";
import { Gitlab, Plus } from "lucide-react";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { Action, api, field, Form, useApp } from "./lib.tsx";
import { msg } from "./i18n.ts";

const root = "/connectors/gitlab";
type Setup = { base: string; redirect: string };
type Instance = ConnectorView["gitlab"]["instances"][number];
type Session = { id: string; url: string; card?: string; manualInstance?: string };

export function GitLabConnector({
  hasServices,
  children,
}: {
  hasServices: boolean;
  children: React.ReactNode;
}) {
  const [registering, setRegistering] = useState(false);
  const title = useId();
  const formId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setRegistering(false);
    trigger.current?.focus();
  }
  return (
    <section className="watch-group gitlab-connector" aria-labelledby={title}>
      <div className="watch-group-header">
        <div className="watch-group-identity">
          <span className="tile">
            <Gitlab size={20} aria-hidden="true" />
          </span>
          <div className="watch-group-caption">
            <h3 id={title}>GitLab</h3>
            {!hasServices && !registering && (
              <span className="watch-group-meta">{msg("Connect GitLab.com or a self-hosted service.")}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          ref={trigger}
          aria-expanded={registering}
          aria-controls={formId}
          onClick={() => setRegistering(!registering)}
        >
          <Plus size={16} aria-hidden="true" />
          {msg("Add service")}
        </button>
      </div>
      <div id={formId} className="gitlab-registration" hidden={!registering}>
        {registering && <GitLabRegistration close={close} />}
      </div>
      {children}
    </section>
  );
}

function GitLabRegistration({ close }: { close: () => void }) {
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

export function useGitLabAuthorization(onAuthorized: (account: string) => void) {
  const [session, setSession] = useState<Session | undefined>(() => {
    const id = sessionStorage.getItem("gitlab.authorization");
    return id
      ? { id, url: "", card: sessionStorage.getItem("gitlab.authorization.card") ?? undefined }
      : undefined;
  });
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
            setSession({ ...session!, url: result.manual.url, manualInstance: result.manual.instance });
            return;
          }
          timer = setTimeout(poll, 1000);
        } else {
          forgetSession();
          setSession(undefined);
          if (result.status === "authorized") {
            onAuthorized(result.account);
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
  function forgetSession() {
    sessionStorage.removeItem("gitlab.authorization");
    sessionStorage.removeItem("gitlab.authorization.card");
  }
  async function authorize(instance: string, card: string, manualRedirect?: string) {
    setError("");
    const manual = manualRedirect !== undefined;
    const next: Session = await api(root + "/instances/" + instance + "/authorize", {
      manual,
      redirect_uri: manualRedirect || undefined,
    });
    sessionStorage.setItem("gitlab.authorization", next.id);
    sessionStorage.setItem("gitlab.authorization.card", card);
    setSession({ ...next, card, manualInstance: manual ? instance : undefined });
    if (!manual) window.open(next.url, "_blank", "noopener,noreferrer");
  }
  async function cancel() {
    if (!session || !(await api(root + "/authorization/" + session.id + "/cancel", {}))) return;
    forgetSession();
    setSession(undefined);
    setError("");
  }

  return { session, error, authorize, cancel };
}

export function GitLabPending({
  authorization,
}: {
  authorization: ReturnType<typeof useGitLabAuthorization>;
}) {
  const { session, cancel } = authorization;
  if (!session) return null;
  return (
    <div className="actions">
      <span role="status">{msg("Waiting for GitLab authorization…")}</span>
      {session.url && (
        <a href={session.url} target="_blank" rel="noreferrer">
          {msg("Open GitLab sign-in")}
        </a>
      )}
      <Action run={cancel}>{msg("Cancel")}</Action>
    </div>
  );
}

export function GitLabServiceSettings({
  instance,
  card,
  hasAccounts,
  authorization,
}: {
  instance: Instance;
  card: string;
  hasAccounts: boolean;
  authorization: ReturnType<typeof useGitLabAuthorization>;
}) {
  const [manual, setManual] = useState(false);
  const { session, authorize, cancel } = authorization;
  const pending = session && (session.card ? session.card === card : session.manualInstance === instance.id);
  return (
    <div className="gitlab-instance" id={"gitlab-settings-" + card}>
      <div className="actions">
        <label className="gitlab-manual-toggle">
          <input
            type="checkbox"
            disabled={!!session}
            checked={!!(pending && session.manualInstance) || manual}
            onChange={(e) => setManual(e.target.checked)}
          />
          {msg("Manual authorization")}
        </label>
        {!manual && !pending && (
          <Action disabled={!!session} run={() => authorize(instance.id, card)}>
            {msg("Authorize with GitLab")}
          </Action>
        )}
      </div>
      {manual && !session && (
        <Form onSubmit={(fields) => authorize(instance.id, card, field(fields, "redirect"))}>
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
      {pending &&
        (session.manualInstance ? (
          <ManualSignIn session={session} cancel={cancel} />
        ) : (
          <GitLabPending authorization={authorization} />
        ))}
      <ApplicationSettings instance={instance} hasAccounts={hasAccounts} />
    </div>
  );
}

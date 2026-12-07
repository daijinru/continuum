import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, Gitlab, Plus, Settings } from "lucide-react";
import type {
  ConnectorView,
  ConnectorHistory,
  RuleInput,
} from "../../../packages/contracts/src/connectors.ts";
import { api, Action, dt, field, Form, Status, useApp, useData, useLoad, type Data } from "./lib.tsx";
import { locale, msg, type Message } from "./i18n.ts";
import { ConnectorWatchGroup } from "./ConnectorWatchGroup.tsx";
import { RepositoryWatchManager } from "./RepositoryWatchManager.tsx";
import {
  GitLabRegistration,
  GitLabPending,
  GitLabServiceSettings,
  useGitLabAuthorization,
} from "./GitLabSettings.tsx";
import { GitHubAuthorization } from "./GitHubAuthorization.tsx";

type Rule = ConnectorView["subscriptions"][number];
type Connection = ConnectorView["connections"][number];
type Provider = ConnectorView["providers"][number];
const local = (label: { en: string; zh: string }) => (locale() === "en" ? label.en : label.zh);
type Draft = Pick<RuleInput, "connection" | "project" | "instruction" | "filter"> & {
  text: string;
  source: string;
};
const states: Record<string, Message> = {
  ready: "Watching",
  retry: "Waiting to retry",
  access: "Reconnect to restore access",
  gap: "Event history gap",
  disconnected: "Disconnected",
  disconnecting: "Removing credential",
  paused: "Paused",
  filtered: "Condition did not match",
  project_disabled: "Project disabled",
  created: "Commission created",
};

export function ConnectorSettings({
  projects,
  draftId,
  subscriptionId,
}: {
  projects: Data[];
  draftId?: string;
  subscriptionId?: string;
}) {
  const { data, error } = useData<ConnectorView>("/connectors");
  const { update } = useApp();
  const draft = useLoad<Draft | null>(draftId ?? "", async () =>
    draftId ? api("/connectors/drafts/" + draftId) : null,
  );
  const [manager, setManager] = useState("");
  const [remove, setRemove] = useState("");
  const [registering, setRegistering] = useState(false);
  const [settingsCard, setSettingsCard] = useState("");
  const authorization = useGitLabAuthorization(setManager);
  if (!data || (draftId && !draft.data)) return <Status error={error || draft.error} />;
  const managedAccount = data.gitlab.accounts.find((a) => a.id === manager && a.state === "connected");
  const accounts = new Map(data.gitlab.accounts.map((account) => ["gitlab:" + account.id, account]));
  const groups = data.providers
    .map((provider) => {
      const account = accounts.get(provider.id);
      const rows = data.connections.filter((c) => c.provider === provider.id);
      const connected = account
        ? account.state === "connected"
        : provider.id === "github" && data.githubCanManage;
      const instance =
        account && data.gitlab.instances.find((i) => i.id === account.instance && i.base === account.base);
      return { provider, account, rows, connected, instance };
    })
    .filter((g) => !g.account || g.account.state !== "disconnected" || g.rows.length);
  const setupInstances = data.gitlab.instances.filter((i) => !groups.some((g) => g.instance?.id === i.id));
  const pending = authorization.session;
  // Older pending attempts stored only the attempt ID. Manual status still identifies their service.
  const openCard =
    pending?.card ??
    groups.find((g) => pending?.manualInstance && g.instance?.id === pending.manualInstance)?.provider.id ??
    settingsCard;
  const configured = groups.filter((g) => g.rows.length || g.connected || g.account).length;
  const matching = data.connections.filter(
    (c) => c.source === draft.data?.source && c.state !== "disconnected",
  );
  const draftConnection = draft.data?.connection || (matching.length === 1 ? matching[0].id : undefined);
  const target = data.subscriptions.find((r) => r.id === subscriptionId)?.connection_id ?? draftConnection;
  return (
    <section className="panel pad" id="connector-settings">
      <div className="section-head">
        <h2>{msg("Connectors")}</h2>
        <div className="actions">
          {!registering && (
            <button onClick={() => setRegistering(true)}>
              <Plus size={16} aria-hidden="true" />
              {msg("Add GitLab service")}
            </button>
          )}
          {data.connections.length > 0 && <button onClick={update}>{msg("Refresh status")}</button>}
        </div>
      </div>
      {registering && <GitLabRegistration close={() => setRegistering(false)} />}
      {authorization.error && (
        <p className="error" role="alert">
          {authorization.error}
        </p>
      )}
      {pending && !pending.card && !pending.manualInstance && <GitLabPending authorization={authorization} />}
      {draft.data && <blockquote>{draft.data.text}</blockquote>}
      <div className="connector-watch-groups">
        {groups.map(({ provider, account, rows, connected, instance }) => {
          const context = account && account.base.replace(/^https:\/\//, "") + " · @" + account.username;
          const status =
            account && !connected
              ? msg(
                  account.state === "unauthorized"
                    ? "Reconnect to restore access"
                    : account.state === "removing"
                      ? "Disconnecting account…"
                      : "Disconnected",
                )
              : undefined;
          const settingsOpen = !!instance && openCard === provider.id;
          const settingsLabel = msg(
            !settingsOpen && account?.state === "unauthorized" ? "Open sign-in settings" : "Service settings",
          );
          return (
            <ConnectorWatchGroup
              key={provider.id}
              provider={provider.id}
              title={account ? "GitLab" : provider.name}
              context={context}
              connections={rows}
              status={status}
              connected={connected}
              defaultOpen={configured === 1}
              target={rows.some((c) => c.id === target) ? target : undefined}
              actions={
                account ? (
                  <div className="actions">
                    {connected && (
                      <button onClick={() => setManager(account.id)}>{msg("Manage watched projects")}</button>
                    )}
                    {instance && (
                      <button
                        type="button"
                        aria-label={settingsLabel}
                        title={settingsLabel}
                        aria-expanded={settingsOpen}
                        aria-controls={settingsOpen ? "gitlab-settings-" + provider.id : undefined}
                        disabled={!!pending}
                        onClick={() => setSettingsCard(settingsOpen ? "" : provider.id)}
                      >
                        <Settings size={17} aria-hidden="true" />
                        {account.state === "unauthorized" && settingsLabel}
                      </button>
                    )}
                  </div>
                ) : (
                  <Credentials
                    provider={provider}
                    initial={draftConnection ? undefined : draft.data?.source}
                    installUrl={data.githubInstallUrl}
                    canManage={data.githubCanManage}
                    connections={data.connections}
                  />
                )
              }
              settings={
                settingsOpen && (
                  <GitLabServiceSettings
                    instance={instance}
                    card={provider.id}
                    hasAccounts={data.gitlab.accounts.some(
                      (a) =>
                        a.instance === instance.id && a.base === instance.base && a.state !== "disconnected",
                    )}
                    authorization={authorization}
                  />
                )
              }
            >
              {rows.map((c) => (
                <ConnectionPanel
                  key={c.id}
                  connection={c}
                  view={data}
                  projects={projects}
                  targeted={c.id === target}
                  subscriptionId={c.id === target ? subscriptionId : undefined}
                  draft={c.id === draftConnection ? (draft.data ?? undefined) : undefined}
                />
              ))}
              {account && ["connected", "unauthorized"].includes(account.state) && (
                <div className="watch-account-tools actions">
                  {remove !== account.id ? (
                    <button onClick={() => setRemove(account.id)}>{msg("Disconnect account")}</button>
                  ) : (
                    <>
                      <span>{msg("Disconnect this account and pause all its watches?")}</span>
                      <Action
                        run={async () => {
                          await api("/connectors/gitlab/accounts/" + account.id + "/disconnect", {});
                          setRemove("");
                        }}
                      >
                        {msg("Disconnect account")}
                      </Action>
                      <button onClick={() => setRemove("")}>{msg("Cancel")}</button>
                    </>
                  )}
                </div>
              )}
            </ConnectorWatchGroup>
          );
        })}
        {setupInstances.map((instance) => (
          <section key={instance.id} className="watch-group" aria-labelledby={"service-" + instance.id}>
            <div className="watch-group-header">
              <div className="watch-group-identity">
                <span className="tile">
                  <Gitlab size={20} aria-hidden="true" />
                </span>
                <span className="watch-group-caption">
                  <strong id={"service-" + instance.id}>
                    GitLab{" "}
                    <span className="watch-group-context">{instance.base.replace(/^https:\/\//, "")}</span>
                  </strong>
                  <span className="watch-group-meta">{msg("Sign in to choose projects to watch.")}</span>
                </span>
              </div>
            </div>
            <GitLabServiceSettings
              instance={instance}
              card={instance.id}
              hasAccounts={false}
              authorization={authorization}
            />
          </section>
        ))}
      </div>
      {managedAccount && (
        <RepositoryWatchManager
          key={managedAccount.id}
          account={managedAccount.id}
          scope={managedAccount.base + " · @" + managedAccount.username}
          provider={"gitlab:" + managedAccount.id}
          connections={data.connections}
          fresh={false}
          reauthorize={false}
          close={() => setManager("")}
        />
      )}
    </section>
  );
}

function Credentials({
  provider,
  source,
  initial,
  installUrl,
  canManage,
  connections,
}: {
  provider: Provider;
  source?: string;
  initial?: string;
  installUrl?: string | null;
  canManage: boolean;
  connections: Connection[];
}) {
  return provider.id === "github" && installUrl ? (
    <GitHubAuthorization
      installUrl={installUrl}
      target={source ?? initial}
      canManage={canManage}
      reauthorize={!!source}
      connections={connections}
    />
  ) : (
    <p role="status">{msg("Authorization is unavailable for this connector.")}</p>
  );
}

function ConnectionPanel({
  connection: c,
  targeted,
  subscriptionId,
  view,
  projects,
  draft,
}: {
  connection: Connection;
  targeted: boolean;
  subscriptionId?: string;
  view: ConnectorView;
  projects: Data[];
  draft?: Draft;
}) {
  const [edit, setEdit] = useState<Rule | "new" | null>(draft ? "new" : null);
  const [expanded, setExpanded] = useState(targeted);
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!targeted) return;
    setExpanded(true);
    const frame = requestAnimationFrame(() => row.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [targeted]);
  const [reset, setReset] = useState(false);
  const provider = view.providers.find((p) => p.id === c.provider)!;
  const rules = view.subscriptions.filter((r) => r.connection_id === c.id);
  const visibleRules = subscriptionId ? rules.filter((r) => r.id === subscriptionId) : rules;
  const [showHistory, setShowHistory] = useState(false);
  const active = c.state === "ready";
  const account = view.gitlab.accounts.find((a) => c.provider === "gitlab:" + a.id);
  return (
    <section className="connector-source" ref={row}>
      <h3>
        <button
          className="watch-source-toggle"
          aria-expanded={expanded}
          aria-controls={"source-" + c.id}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="watch-source-name">{c.source}</span>
          <span className="watch-source-meta">
            <span>{msg(states[c.state])}</span>
            <span>{msg("Rules · {0}", rules.length)}</span>
          </span>
          <ChevronRight size={16} className="watch-chevron" aria-hidden="true" />
        </button>
      </h3>
      <div className="watch-source-details" id={"source-" + c.id} hidden={!expanded}>
        <p>
          {msg("Last successful check")} {c.last_success ? dt(c.last_success) : "—"}
          {["ready", "retry"].includes(c.state) && (
            <>
              {" "}
              · {msg("Next check")} {dt(c.next_check)}
            </>
          )}
        </p>
        <div className="actions">
          {["ready", "retry"].includes(c.state) && (
            <Action run={() => api("/connectors/" + c.id + "/sync", {})}>{msg("Check now")}</Action>
          )}
          {c.state === "gap" && <button onClick={() => setReset(true)}>{msg("Review history gap")}</button>}
          {c.state !== "disconnected" && (
            <Action run={() => api("/connectors/" + c.id + "/disconnect", {})}>
              {msg("Disconnect source")}
            </Action>
          )}
        </div>
        {reset && c.state === "gap" && (
          <p>
            {msg("Events in the missing interval cannot be verified. Resume from the latest event?")}{" "}
            <Action
              run={async () => {
                await api("/connectors/" + c.id + "/sync", { resetGap: true });
                setReset(false);
              }}
            >
              {msg("Use latest event as starting point")}
            </Action>
          </p>
        )}
        {!account && (
          <details>
            <summary>{msg("Reauthorize connection")}</summary>
            <Credentials
              provider={provider}
              source={c.source}
              installUrl={view.githubInstallUrl}
              canManage={view.githubCanManage}
              connections={view.connections}
            />
          </details>
        )}
        {visibleRules.map((r) => (
          <div className="listrow" key={r.id}>
            <div className="grow">
              <strong>
                {r.filter} → {projects.find((p) => p.id === r.project_id)?.name}
              </strong>
              <p>
                {r.instruction} · {r.enabled ? msg("Active") : msg("Paused")} · {r.id.slice(0, 8)}
              </p>
            </div>
            <button onClick={() => setEdit(r)}>{msg("Edit subscription")}</button>
            <Action
              disabled={!r.enabled && !active}
              run={() =>
                api("/connector-subscriptions/" + r.id, { revision: r.revision, enabled: !r.enabled })
              }
            >
              {r.enabled ? msg("Pause subscription") : msg("Resume subscription")}
            </Action>
          </div>
        ))}
        {active && <button onClick={() => setEdit("new")}>{msg("New subscription")}</button>}
        {edit && (
          <RuleEditor
            key={(edit === "new" ? "new" : edit.id) + (draft?.text ?? "")}
            connection={c}
            events={provider.events}
            projects={projects.filter((p) => p.enabled)}
            draft={edit === "new" ? draft : undefined}
            rule={edit === "new" ? undefined : edit}
            close={() => setEdit(null)}
          />
        )}
        <details onToggle={(e) => setShowHistory(e.currentTarget.open)}>
          <summary>{msg("Recent source events")}</summary>
          {showHistory && <History connection={c.id} />}
        </details>
      </div>
    </section>
  );
}
function History({ connection }: { connection: string }) {
  const [search, setSearch] = useState("");
  const { data: history, error } = useData<ConnectorHistory>(
    "/connectors/" + connection + "/history?search=" + encodeURIComponent(search),
  );
  return (
    <>
      <Form onSubmit={async (f) => setSearch(field(f, "search"))}>
        <label>
          {msg("Event ID or owner/repo#issue")}
          <input name="search" maxLength={240} />
        </label>
        <button>{msg("Find events")}</button>
      </Form>
      {!history ? (
        <Status error={error} />
      ) : !history.length ? (
        <p>{msg("No matching source events.")}</p>
      ) : null}
      {history?.map((e) => (
        <div key={e.event_id} className="listrow">
          <div>
            <a href={e.link} target="_blank" rel="noreferrer">
              {e.resource}
            </a>{" "}
            · {e.filter} · {dt(e.occurred)}
            <small> · {e.event_id}</small>
            {e.decisions.length ? (
              e.decisions.map((d) => (
                <p key={d.subscription_id}>
                  <a href={"#settings/subscription:" + d.subscription_id}>
                    {msg("Subscription")} {d.subscription_id.slice(0, 8)}
                  </a>{" "}
                  · {d.expected_filter && d.expected_filter + " · "}
                  {msg(states[d.outcome])}{" "}
                  {d.goal_id && <a href={"#goal/" + d.goal_id}>{msg("Open assignment")}</a>}
                </p>
              ))
            ) : (
              <p>{msg("No subscription at the time of intake.")}</p>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
function RuleEditor({
  connection,
  events,
  projects,
  rule,
  draft,
  close,
}: {
  connection: Connection;
  events: ConnectorView["providers"][number]["events"];
  projects: Data[];
  rule?: Rule;
  draft?: Draft;
  close: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const [filter, setFilter] = useState(rule?.filter || draft?.filter || events[0].example);
  const [project, setProject] = useState(rule?.project_id || draft?.project || "");
  const [instruction, setInstruction] = useState(
    rule?.instruction || draft?.instruction || msg("Investigate the cause and report in main chat."),
  );
  const [event, setEvent] = useState(rule?.event_type ?? events[0].type);
  if (!projects.length)
    return <p>{msg("Authorize a local project in Settings to create a subscription.")}</p>;
  return (
    <Form
      onSubmit={async () => {
        if (!preview) {
          setPreview(true);
          return;
        }
        await api("/connector-subscriptions", {
          key,
          connection: connection.id,
          event,
          filter,
          project,
          instruction,
          id: rule?.id,
          revision: rule?.revision,
        });
        close();
      }}
    >
      <label>
        {msg("Event")}
        <select disabled={preview} value={event} onChange={(e) => setEvent(e.target.value)}>
          {events.map((e) => (
            <option key={e.type} value={e.type}>
              {local(e.name)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {local(events.find((e) => e.type === event)!.fieldLabel)}
        <input
          required
          maxLength={100}
          readOnly={preview}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </label>
      <label>
        {msg("Local project")}
        <select required disabled={preview} value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">{msg("Select a project")}</option>
          {projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {msg("Instruction")}
        <textarea
          required
          maxLength={1200}
          readOnly={preview}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />
      </label>
      {preview && (
        <>
          <p>
            {msg(
              "When an issue in {0} receives {1}, run in {2}: {3}",
              connection.source,
              filter,
              projects.find((p) => p.id === project)?.name ?? "",
              instruction,
            )}
          </p>
        </>
      )}
      <div className="actions">
        {preview && (
          <button type="button" onClick={() => setPreview(false)}>
            {msg("Revise")}
          </button>
        )}
        <button className="primary">
          {preview
            ? rule
              ? msg("Save subscription")
              : msg("Enable subscription")
            : msg("Preview subscription")}
        </button>
        <button type="button" onClick={close}>
          {msg("Cancel")}
        </button>
      </div>
    </Form>
  );
}

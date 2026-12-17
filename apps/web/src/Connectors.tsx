import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, RefreshCw, Settings } from "lucide-react";
import type {
  ConnectorView,
  ConnectorHistory,
  ConnectorDraft,
} from "../../../packages/contracts/src/connectors.ts";
import { api, Action, dt, field, Form, Status, useApp, useData, useLoad, type Data } from "./lib.tsx";
import { locale, msg, type Message } from "./i18n.ts";
import { SettingsStatus } from "./SettingsStatus.tsx";
import { ConnectorWatchGroup } from "./ConnectorWatchGroup.tsx";
import { RepositoryWatchManager } from "./RepositoryWatchManager.tsx";
import {
  GitLabConnector,
  GitLabPending,
  GitLabServiceSettings,
  useGitLabAuthorization,
} from "./GitLabSettings.tsx";
import { GitHubAuthorization } from "./GitHubAuthorization.tsx";

type Rule = ConnectorView["subscriptions"][number];
type Connection = ConnectorView["connections"][number];
type Provider = ConnectorView["providers"][number];
const local = (label: { en: string; zh: string }) => (locale() === "en" ? label.en : label.zh);
const states: Record<string, Message> = {
  ready: "Watching",
  retry: "Waiting to retry",
  access: "Reconnect to restore access",
  gap: "Event history gap",
  disconnected: "Disconnected",
  disconnecting: "Removing credential",
  paused: "Paused",
  bot_denied: "Source blocked by Bot settings",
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
  const draft = useLoad<ConnectorDraft | null>(draftId ?? "", async () =>
    draftId ? api("/connectors/drafts/" + draftId) : null,
  );
  const [manager, setManager] = useState("");
  const [remove, setRemove] = useState("");
  const [settingsCard, setSettingsCard] = useState("");
  const authorization = useGitLabAuthorization(setManager);
  if (!data || (draftId && !draft.data)) return <Status error={error || draft.error} />;
  const managedAccount = data.gitlab.accounts.find((a) => a.id === manager && a.state === "connected");
  const providerGroups = data.providers
    .filter((p) => !p.id.startsWith("gitlab:"))
    .map((provider) => ({
      provider,
      rows: data.connections.filter((c) => c.provider === provider.id),
      connected: provider.id === "github" && data.githubCanManage,
    }));
  const gitlabGroups = data.gitlab.accounts
    .map((account) => {
      const id = "gitlab:" + account.id;
      const instance = data.gitlab.instances.find(
        (i) => i.id === account.instance && i.base === account.base,
      );
      return { id, account, instance, rows: data.connections.filter((c) => c.provider === id) };
    })
    .filter((g) => g.account.state !== "disconnected" || g.rows.length);
  const setupInstances = data.gitlab.instances.filter(
    (i) => !gitlabGroups.some((g) => g.instance?.id === i.id),
  );
  const pending = authorization.session;
  // Older manual attempts identify the service even if the originating account card wasn't saved.
  const openCard =
    pending?.card ??
    gitlabGroups.find((g) => pending?.manualInstance && g.instance?.id === pending.manualInstance)?.id ??
    settingsCard;
  const configured = providerGroups.filter((g) => g.rows.length || g.connected).length + gitlabGroups.length;
  const matching = data.connections.filter(
    (c) => c.source === draft.data?.source && c.state !== "disconnected",
  );
  const draftConnection = draft.data?.connection || (matching.length === 1 ? matching[0].id : undefined);
  const target = data.subscriptions.find((r) => r.id === subscriptionId)?.connection_id ?? draftConnection;
  const projectRows = (rows: Connection[]) =>
    rows.map((c) => (
      <ConnectionPanel
        key={c.id}
        connection={c}
        view={data}
        projects={projects}
        targeted={c.id === target}
        subscriptionId={c.id === target ? subscriptionId : undefined}
        draft={c.id === draftConnection ? (draft.data ?? undefined) : undefined}
      />
    ));
  return (
    <section className="panel pad" id="connector-settings">
      <div className="section-head">
        <h2>{msg("Connectors")}</h2>
        {(data.connections.length > 0 || data.gitlab.instances.length > 0 || data.githubCanManage) && (
          <button onClick={update}>
            <RefreshCw size={15} aria-hidden="true" />
            {msg("Refresh all statuses")}
          </button>
        )}
      </div>
      <p>
        {msg(
          "Start a task when an issue is created or when a specified label is added in a watched repository or project.",
        )}
      </p>
      {draft.data && <blockquote>{draft.data.text}</blockquote>}
      <div className="connector-watch-groups">
        {providerGroups.map(({ provider, rows, connected }) => (
          <ConnectorWatchGroup
            key={provider.id}
            provider={provider.id}
            title={provider.name}
            connections={rows}
            connected={connected}
            defaultOpen={configured === 1}
            target={rows.some((c) => c.id === target) ? target : undefined}
            actions={
              <Credentials
                provider={provider}
                initial={draftConnection ? undefined : draft.data?.source}
                installUrl={data.githubInstallUrl}
                canManage={data.githubCanManage}
                connections={data.connections}
              />
            }
          >
            {projectRows(rows)}
          </ConnectorWatchGroup>
        ))}
        <GitLabConnector hasServices={gitlabGroups.length + setupInstances.length > 0}>
          {authorization.error && (
            <p className="gitlab-platform-message error" role="alert">
              {authorization.error}
            </p>
          )}
          {pending && !pending.card && !pending.manualInstance && (
            <div className="gitlab-platform-message">
              <GitLabPending authorization={authorization} />
            </div>
          )}
          {gitlabGroups.map(({ id, account, rows, instance }) => {
            const connected = account.state === "connected";
            const status = !connected
              ? msg(
                  account.state === "unauthorized"
                    ? "Reconnect to restore access"
                    : account.state === "removing"
                      ? "Disconnecting account…"
                      : "Disconnected",
                )
              : undefined;
            const settingsOpen = !!instance && openCard === id;
            const settingsLabel = msg(
              !settingsOpen && account.state === "unauthorized"
                ? "Open sign-in settings"
                : "Service settings",
            );
            return (
              <ConnectorWatchGroup
                key={id}
                provider={id}
                title={account.base.replace(/^https:\/\//, "")}
                context={"@" + account.username}
                connections={rows}
                status={status && <SettingsStatus tone={account.state === "unauthorized" ? "attention" : "neutral"}>{status}</SettingsStatus>}
                connected={connected}
                defaultOpen={configured === 1}
                target={rows.some((c) => c.id === target) ? target : undefined}
                actions={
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
                        aria-controls={settingsOpen ? "gitlab-settings-" + id : undefined}
                        disabled={!!pending}
                        onClick={() => setSettingsCard(settingsOpen ? "" : id)}
                      >
                        <Settings size={17} aria-hidden="true" />
                        {account.state === "unauthorized" && settingsLabel}
                      </button>
                    )}
                  </div>
                }
                settings={
                  settingsOpen && (
                    <GitLabServiceSettings
                      instance={instance}
                      card={id}
                      hasAccounts={data.gitlab.accounts.some(
                        (a) =>
                          a.instance === instance.id &&
                          a.base === instance.base &&
                          a.state !== "disconnected",
                      )}
                      authorization={authorization}
                    />
                  )
                }
              >
                {projectRows(rows)}
                {["connected", "unauthorized"].includes(account.state) && (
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
                  <span className="watch-group-caption">
                    <strong id={"service-" + instance.id}>{instance.base.replace(/^https:\/\//, "")}</strong>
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
        </GitLabConnector>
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
  draft?: ConnectorDraft;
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
  const eventNames = new Map(provider.events.map((e) => [e.type, local(e.name)]));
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
            <SettingsStatus tone={active ? "ready" : ["gap", "access"].includes(c.state) ? "attention" : "neutral"}>
              {msg(states[c.state])}
            </SettingsStatus>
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
                {eventNames.get(r.event_type) ?? r.event_type}
                {r.filter && " · " + r.filter} → {projects.find((p) => p.id === r.project_id)?.name}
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
          {showHistory && <History connection={c.id} eventNames={eventNames} />}
        </details>
      </div>
    </section>
  );
}
function History({ connection, eventNames }: { connection: string; eventNames: Map<string, string> }) {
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
            · {eventNames.get(e.kind) ?? e.kind}
            {e.filter && " · " + e.filter} · {dt(e.occurred)}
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
  draft?: ConnectorDraft;
  close: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const { data: bots } = useData<{id:string;name:string;provider:string}[]>("/bots");
  const [botId,setBotId] = useState(rule?.bot_id ?? "");
  const [filter, setFilter] = useState(rule?.filter || draft?.filter || events[0].example);
  const [project, setProject] = useState(rule?.project_id || draft?.project || "");
  const [instruction, setInstruction] = useState(
    rule?.instruction || draft?.instruction || msg("Investigate the cause and report in main chat."),
  );
  const [event, setEvent] = useState(rule?.event_type ?? draft?.event ?? events[0].type);
  if (!projects.length)
    return <p>{msg("Authorize a local project in Settings to create a subscription.")}</p>;
  const condition = events.find((e) => e.type === event)!;
  const filterLabel = condition.fieldLabel && local(condition.fieldLabel);
  const projectName = projects.find((p) => p.id === project)?.name ?? "";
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
          filter: condition.field ? filter : "",
          project,
          instruction,
          botId: botId || undefined,
          id: rule?.id,
          revision: rule?.revision,
        });
        close();
      }}
    >
      <label>
        {msg("Trigger condition")}
        <select disabled={preview} value={event} onChange={(e) => setEvent(e.target.value)}>
          {events.map((e) => (
            <option key={e.type} value={e.type}>
              {local(e.name)}
            </option>
          ))}
        </select>
      </label>
      {filterLabel && (
        <label>
          {filterLabel}
          <input
            required
            maxLength={100}
            readOnly={preview}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      )}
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
      {!!bots?.length && <label>
        Bot
        <select disabled={preview} value={botId} onChange={e=>setBotId(e.target.value)}>
          <option value="">{msg("Default executor")}</option>
          {bots.map(bot=><option key={bot.id} value={bot.id}>{bot.name} · {bot.provider}</option>)}
        </select>
      </label>}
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
        <p>
          {filterLabel
            ? msg(
                "When the {0} “{1}” is added to an issue in {2}, run in {3}: {4}",
                filterLabel.toLowerCase(),
                filter,
                connection.source,
                projectName,
                instruction,
              )
            : msg(
                "When an issue is created in {0}, run in {1}: {2}",
                connection.source,
                projectName,
                instruction,
              )}
        </p>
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

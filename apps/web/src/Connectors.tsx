import React, { useState } from "react";
import { ChevronRight, Github, Plug, ShieldCheck } from "lucide-react";
import type {
  ConnectorView,
  ConnectorHistory,
  RuleInput,
} from "../../../packages/contracts/src/connectors.ts";
import { api, Action, dt, field, Form, Status, useApp, useData, useLoad, type Data } from "./lib.tsx";
import { locale, msg, type Message } from "./i18n.ts";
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
  ready: "Connected",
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
  if (!data || (draftId && !draft.data)) return <Status error={error || draft.error} />;
  return (
    <section className="panel pad" id="connector-settings">
      <div className="section-head">
        <h2>{msg("Connectors")}</h2>
        {data.connections.length > 0 && <button onClick={update}>{msg("Refresh status")}</button>}
      </div>
      {draft.data && <blockquote>{draft.data.text}</blockquote>}
      {data.providers.map((p) => (
        <Credentials key={p.id} provider={p} initial={draft.data?.source} installUrl={data.githubInstallUrl} />
      ))}
      {data.connections
        .filter(
          (c) =>
            !subscriptionId ||
            data.subscriptions.some((r) => r.id === subscriptionId && r.connection_id === c.id),
        )
        .map((c) => (
          <ConnectionPanel
            key={c.id}
            connection={c}
            subscriptionId={subscriptionId}
            view={data}
            projects={projects}
            draft={
              draft.data &&
              (draft.data.connection === c.id || (!draft.data.connection && draft.data.source === c.source))
                ? draft.data
                : undefined
            }
          />
        ))}
    </section>
  );
}

function Credentials({
  provider,
  source,
  initial,
  installUrl,
}: {
  provider: Provider;
  source?: string;
  initial?: string;
  installUrl?: string | null;
}) {
  const [version, setVersion] = useState(0);
  const { notice } = useApp();
  const manual = (
    <Form
      key={version}
      onSubmit={async (f) => {
        await api("/connectors", {
          provider: provider.id,
          source: source ?? field(f, "source"),
          token: field(f, "token") || undefined,
        });
        setVersion((v) => v + 1);
        notice(msg("Source verified"));
      }}
    >
      <div className="connector-fields">
        {!source && (
          <label>
            {local(provider.sourceLabel)}
            <input name="source" defaultValue={initial} required placeholder={provider.sourceExample} />
          </label>
        )}
        <label>
          {msg("{0} read token (optional for public repositories)", provider.name)}
          <input type="password" autoComplete="new-password" name="token" maxLength={512} />
        </label>
      </div>
      <div className="connector-form-footer">
        <small className="connector-permission">
          <ShieldCheck size={15} aria-hidden="true" />
          {msg("Required permission: {0}. Tokens are saved in the macOS Keychain.", provider.permission)}
        </small>
        <button>{msg("Verify and connect")}</button>
      </div>
    </Form>
  );
  const browserAuth = provider.id === "github" && installUrl;
  const Icon = provider.id === "github" ? Github : Plug;
  return (
    <div className="connector-credentials">
      {!source && (
        <div className="connector-identity">
          <span className="tile"><Icon size={21} aria-hidden="true" /></span>
          <div>
            <h3>{provider.name}</h3>
            {provider.id === "github" && <p>{msg("Watch issue labels in selected repositories.")}</p>}
          </div>
        </div>
      )}
      {browserAuth ? (
        <>
          <GitHubAuthorization installUrl={browserAuth} target={source ?? initial} />
          <details className="connector-manual">
            <summary>
              <ChevronRight size={15} aria-hidden="true" />
              {msg("Public repository or manual token")}
            </summary>
            {manual}
          </details>
        </>
      ) : manual}
    </div>
  );
}

function ConnectionPanel({
  connection: c,
  subscriptionId,
  view,
  projects,
  draft,
}: {
  connection: Connection;
  subscriptionId?: string;
  view: ConnectorView;
  projects: Data[];
  draft?: Draft;
}) {
  const [edit, setEdit] = useState<Rule | "new" | null>(draft ? "new" : null);
  const [reset, setReset] = useState(false);
  const provider = view.providers.find((p) => p.id === c.provider)!;
  const rules = view.subscriptions.filter(
    (r) => r.connection_id === c.id && (!subscriptionId || r.id === subscriptionId),
  );
  const [showHistory, setShowHistory] = useState(false);
  const active = c.state === "ready";
  return (
    <section className="connector-source">
      <h3>{c.source}</h3>
      <p>
        {msg(states[c.state])} · {msg("Last successful check")} {c.last_success ? dt(c.last_success) : "—"}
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
      <details>
        <summary>{msg("Reconnect or replace credential")}</summary>
        <Credentials provider={provider} source={c.source} installUrl={view.githubInstallUrl} />
      </details>
      {rules.map((r) => (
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
            run={() => api("/connector-subscriptions/" + r.id, { revision: r.revision, enabled: !r.enabled })}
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
                  · {d.expected_filter} · {msg(states[d.outcome])}{" "}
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
          <button type="button" onClick={() => setPreview(false)}>
            {msg("Revise")}
          </button>
        </>
      )}
      <button>
        {preview
          ? rule
            ? msg("Save subscription")
            : msg("Enable subscription")
          : msg("Preview subscription")}
      </button>
      <button type="button" onClick={close}>
        {msg("Cancel")}
      </button>
    </Form>
  );
}

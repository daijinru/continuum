import React, { useEffect, useId, useState } from "react";
import { ArrowUpRight, Bookmark, Plus } from "lucide-react";
import type { MemoryManagerView } from "../../../packages/contracts/src/outputs.ts";
import { msg } from "./i18n.ts";
import {
  Action,
  api,
  dt,
  field,
  Form,
  Status,
  useApp,
  useData,
  useLoad,
  type Data,
} from "./lib.tsx";

function kindLabel(kind: string) {
  return msg(
    kind === "project"
      ? "Project association"
      : kind === "fact"
        ? "Project knowledge"
        : "Reporting preference",
  );
}

type ManagedMemory = MemoryManagerView["saved"][number];
type Proposal = MemoryManagerView["pending"][number];

function Evidence({
  sources,
  learned,
}: {
  sources: ManagedMemory["sources"];
  learned: boolean;
}) {
  if (!sources.length) return null;
  return (
    <details className="memory-evidence">
      <summary>
        {msg(
          learned ? "Project choices ({0})" : "Source message",
          sources.length,
        )}
      </summary>
      <ul>
        {sources.map((source) => (
          <li key={source.id}>
            <time dateTime={source.created}>{dt(source.created)}</time>{" "}
            {source.text}
          </li>
        ))}
      </ul>
      {learned && sources.length < 3 && (
        <small>
          {msg("Only the available choices from this older history are shown.")}
        </small>
      )}
    </details>
  );
}

export function MemoryManagerPage() {
  const { data, error } = useData<Data>("/settings");
  return data ? (
    <ChatMemory projects={data.workspaces} mode={data.memoryMode} standalone />
  ) : (
    <Status error={error} />
  );
}

export function ChatMemory({
  projects,
  mode,
  standalone = false,
}: {
  projects: Data[];
  mode: string;
  standalone?: boolean;
}) {
  const { notice } = useApp();
  const helpId = useId();
  const enabledProjects = projects.filter((p) => p.enabled);
  const [refresh, invalidate] = useState(0);
  useEffect(() => {
    const changed = () => invalidate((n) => n + 1);
    window.addEventListener("conversation-changed", changed);
    window.addEventListener("focus", changed);
    return () => {
      window.removeEventListener("conversation-changed", changed);
      window.removeEventListener("focus", changed);
    };
  }, []);
  const { data, error } = useLoad<MemoryManagerView>(
    "memory-manager",
    () => api("/memory/manager"),
    refresh,
  );
  const [savedMode, setSavedMode] = useState(mode);
  const [pendingMode, setPendingMode] = useState<string>();
  useEffect(() => setSavedMode(mode), [mode]);
  const [editing, edit] = useState<Data>();
  const [all, setAll] = useState(false);
  const [kind, setKind] = useState("project");
  const open = (row: Data) => {
    setKind(row.kind);
    setAll(row.scope === "profile");
    edit(row);
  };
  const scopeLabel = (r: ManagedMemory | Proposal) =>
    r.scope === "profile"
      ? msg("All assignments in this profile")
      : [r.subject, r.cue].filter(Boolean).join(" · ");
  const valueLabel = (r: ManagedMemory | Proposal) =>
    r.kind === "project"
      ? projects.find((p) => p.id === r.value)?.name ||
        msg("Unavailable project")
      : r.value;
  const review = async (id: string, apply: boolean) => {
    const receipt = await api("/conversation/memory/" + id, { apply });
    notice(receipt.text);
  };
  return (
    <section
      className={"panel pad memory-manager" + (standalone ? " standalone" : "")}
      aria-label={msg("Memory manager")}
    >
      <header className="memory-heading">
        {standalone ? (
          <h1>{msg("Memory manager")}</h1>
        ) : (
          <h2>{msg("Main chat memory")}</h2>
        )}
        <div className="actions">
          {!standalone && (
            <a href="#memory">
              {msg("Open memory manager")}{" "}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
          {!editing && (
            <button
              onClick={() =>
                open({ id: crypto.randomUUID(), version: 0, kind: "project" })
              }
            >
              <Plus size={15} aria-hidden="true" />
              {msg("Add memory")}
            </button>
          )}
        </div>
      </header>
      <Form
        onSubmit={async (f) => {
          const nextMode = field(f, "mode");
          setPendingMode(nextMode);
          try {
            await api("/settings", { memoryMode: nextMode }, "PATCH");
            setSavedMode(nextMode);
          } finally {
            setPendingMode(undefined);
          }
        }}
      >
        <label>
          {msg("How chat uses memory")}
          <select
            name="mode"
            value={pendingMode ?? savedMode}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
          >
            <option value="off">{msg("Off")}</option>
            <option value="suggest">
              {msg("Suggest a project for confirmation")}
            </option>
            <option value="automatic">
              {msg("Use unambiguous matches and relevant notes")}
            </option>
          </select>
        </label>
      </Form>
      {editing && (
        <Form
          key={editing.id + ":" + editing.version}
          onSubmit={async (f) => {
            await api("/memory/" + editing.id, {
              version: editing.version,
              kind,
              scope: all ? "profile" : "subject",
              subject: field(f, "subject"),
              cue: field(f, "cue"),
              value: field(f, "value"),
            });
            edit(undefined);
          }}
        >
          <label>
            {msg("Memory type")}
            <select
              autoFocus
              aria-describedby={helpId + "-type"}
              value={kind}
              onChange={(e) => {
                setAll(false);
                setKind(e.target.value);
              }}
            >
              {["project", "fact", "preference"].map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <small id={helpId + "-type"} className="memory-field-help">
            {msg(
              "Use Project association to remember where to work, Project knowledge for facts, and Reporting preference for how to write results.",
            )}
          </small>
          {kind === "preference" && (
            <>
              <label>
                <input
                  type="checkbox"
                  aria-describedby={helpId + "-scope"}
                  checked={all}
                  onChange={(e) => setAll(e.target.checked)}
                />
                {msg("All assignments in this profile")}
              </label>
              <small id={helpId + "-scope"} className="memory-field-help">
                {msg(
                  "Check this to make it your default reporting style. Leave it unchecked to choose a subject below.",
                )}
              </small>
            </>
          )}
          {!all && (
            <>
              <label>
                {msg("Applies to subject")}
                <input
                  required
                  maxLength={80}
                  name="subject"
                  aria-describedby={helpId + "-subject"}
                  defaultValue={editing.subject}
                />
              </label>
              <small id={helpId + "-subject"} className="memory-field-help">
                {msg(
                  "Enter a product, component, or topic you mention in requests. For “investigate a subagent interruption”, enter “subagent”.",
                )}
              </small>
              <label>
                {msg("Activity keyword (optional)")}
                <input
                  maxLength={80}
                  name="cue"
                  defaultValue={editing.cue}
                  aria-describedby={helpId + "-cue"}
                />
              </label>
              <small id={helpId + "-cue"} className="memory-field-help">
                {msg(
                  "Enter a word such as “interruption” to limit this memory to that kind of work. Leave it blank to match by subject alone.",
                )}
              </small>
            </>
          )}
          {kind === "project" ? (
            <label>
              {msg("Authorized project")}
              <select
                required
                name="value"
                aria-describedby={helpId + "-value"}
                key="project"
                defaultValue={
                  editing.kind === kind ? (editing.value ?? "") : ""
                }
              >
                <option value="">{msg("Choose a project")}</option>
                {enabledProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.path}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {msg("Remembered text")}
              <textarea
                required
                maxLength={400}
                name="value"
                aria-describedby={helpId + "-value"}
                key={kind}
                defaultValue={editing.kind === kind ? editing.value : ""}
              />
            </label>
          )}
          <small id={helpId + "-value"} className="memory-field-help">
            {msg(
              kind === "project"
                ? "Choose the project folder that contains the files for this task, such as the folder with the subagent logs."
                : kind === "fact"
                  ? "Write one fact that will help with future work. For example, “Subagent logs are stored in logs/agents/.”"
                  : "Describe how you want the result written. For example, “Start with the conclusion, then list the supporting evidence.”",
            )}
            {kind === "project" &&
              !enabledProjects.length &&
              " " +
                msg(
                  "To make a project available here, add or enable it in Settings → Authorized projects.",
                )}
          </small>
          <button>{msg("Save memory")}</button>
          <button type="button" onClick={() => edit(undefined)}>
            {msg("Cancel")}
          </button>
        </Form>
      )}
      {!data ? (
        <Status error={error} />
      ) : (
        <>
          <div className="memory-block">
            <h3>
              {msg("Saved memories")} <span>{data.saved.length}</span>
            </h3>
            {data.saved.length === 0 && (
              <div className="memory-empty">
                <Bookmark size={20} aria-hidden="true" />
                <p>
                  {msg(
                    "No memories saved yet. Add a memory or accept a suggestion below.",
                  )}
                </p>
              </div>
            )}
            {data.saved.map((r) => (
              <div className="listrow" key={r.id}>
                <div className="grow">
                  <strong>{scopeLabel(r)}</strong>
                  <p>
                    {kindLabel(r.kind)} · {valueLabel(r)}
                  </p>
                  <small>
                    {msg(
                      (
                        {
                          learned: "Learned from project choices",
                          chat: "Confirmed in chat",
                          settings: "Saved in Settings",
                          correction: "Corrected in chat",
                        } as const
                      )[r.origin],
                    )}{" "}
                    · {dt(r.updated)}
                  </small>
                  {r.kind === "project" && (
                    <p className="muted">
                      {r.lastUse
                        ? msg(
                            r.lastUse.kind === "suggestion"
                              ? "Last suggested {0} · {1}"
                              : "Last automatic assignment {0} · {1}",
                            dt(r.lastUse.created),
                            r.lastUse.text,
                          )
                        : msg("No recorded use of this version.")}
                    </p>
                  )}
                  <Evidence
                    sources={r.sources}
                    learned={r.origin === "learned"}
                  />
                </div>
                <div className="actions">
                  <button onClick={() => open(r)}>{msg("Edit memory")}</button>
                  <Action
                    run={async () => {
                      await api("/memory/" + r.id + "/forget", {
                        version: r.version,
                      });
                      if (editing?.id === r.id) edit(undefined);
                    }}
                  >
                    {msg("Forget memory")}
                  </Action>
                </div>
              </div>
            ))}
          </div>
          <div className="memory-block">
            <h3>
              {msg("Pending review")} <span>{data.pending.length}</span>
            </h3>
            {!data.pending.length && (
              <p className="muted">
                {msg(
                  savedMode === "off"
                    ? "Nothing to review. Automatic learning is off."
                    : "Nothing to review. Three matching project choices prompt a suggestion here.",
                )}
              </p>
            )}
            {data.pending.map((r) => (
              <div className="listrow" key={r.id}>
                <div className="grow">
                  <strong>{scopeLabel(r)}</strong>
                  <p>
                    {kindLabel(r.kind)} · {valueLabel(r)}
                  </p>
                  <small>
                    {msg(
                      r.origin === "learned"
                        ? "Learned from project choices"
                        : r.operation === "forget"
                          ? "Removal requested in chat"
                          : "Save requested in chat",
                    )}{" "}
                    · {dt(r.created)}
                  </small>
                  <Evidence
                    sources={r.sources}
                    learned={r.origin === "learned"}
                  />
                  {r.origin === "learned" && savedMode === "off" && (
                    <p>{msg("Enable memory to accept this suggestion.")}</p>
                  )}
                </div>
                <div className="actions">
                  <Action
                    disabled={r.origin === "learned" && savedMode === "off"}
                    run={() => review(r.id, true)}
                  >
                    {msg(
                      r.operation === "forget"
                        ? "Confirm removal"
                        : r.origin === "learned"
                          ? "Accept suggestion"
                          : "Confirm save",
                    )}
                  </Action>
                  <Action run={() => review(r.id, false)}>
                    {msg(
                      r.origin === "learned"
                        ? "Don't ask about this choice again"
                        : "Cancel",
                    )}
                  </Action>
                </div>
              </div>
            ))}
          </div>
          {!!data.learning.length && (
            <div className="memory-block">
              <h3>
                {msg(
                  savedMode === "off"
                    ? "Learning paused"
                    : "Learning from choices",
                )}{" "}
                <span>{data.learning.length}</span>
              </h3>
              {data.learning.map((row) => (
                <div
                  className="listrow"
                  key={JSON.stringify([row.subject, row.cue, row.projectName])}
                >
                  <div className="grow">
                    <strong>
                      {[row.subject, row.cue].filter(Boolean).join(" · ")}
                    </strong>
                    <p>{row.projectName}</p>
                  </div>
                  <small>
                    {msg("Selected {0} of 3 times", row.selections)}
                  </small>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

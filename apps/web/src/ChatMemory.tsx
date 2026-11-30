import React, { useEffect, useState } from "react";
import { msg } from "./i18n.ts";
import {
  Action,
  api,
  dt,
  field,
  Form,
  Status,
  useData,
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

export function ChatMemory({
  projects,
  mode,
}: {
  projects: Data[];
  mode: string;
}) {
  const { data: rows, error } = useData<Data[]>("/memory");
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
  return (
    <section className="panel pad">
      <h2>{msg("Main chat memory")}</h2>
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
      {!rows ? (
        <Status error={error} />
      ) : (
        rows.map((r) => (
          <div className="listrow" key={r.id}>
            <div className="grow">
              <strong>
                {r.scope === "profile"
                  ? msg("All assignments in this profile")
                  : r.subject}
                {r.cue ? " · " + r.cue : ""}
              </strong>
              <p>
                {kindLabel(r.kind)} ·{" "}
                {r.kind === "project"
                  ? projects.find((p) => p.id === r.value)?.name
                  : r.value}
              </p>
              <small>
                {msg(
                  r.source_message ? "Confirmed in chat" : "Saved in Settings",
                )}{" "}
                · {dt(r.updated)}
              </small>
            </div>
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
        ))
      )}
      {!editing ? (
        <button
          onClick={() =>
            open({ id: crypto.randomUUID(), version: 0, kind: "project" })
          }
        >
          {msg("Add memory")}
        </button>
      ) : (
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
          {kind === "preference" && (
            <label>
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => setAll(e.target.checked)}
              />
              {msg("All assignments in this profile")}
            </label>
          )}
          {!all && (
            <>
              <label>
                {msg("Applies to subject")}
                <input
                  required
                  maxLength={80}
                  name="subject"
                  defaultValue={editing.subject}
                />
              </label>
              <label>
                {msg("Activity keyword (optional)")}
                <input maxLength={80} name="cue" defaultValue={editing.cue} />
              </label>
            </>
          )}
          {kind === "project" ? (
            <label>
              {msg("Authorized project")}
              <select
                required
                name="value"
                key="project"
                defaultValue={
                  editing.kind === kind ? (editing.value ?? "") : ""
                }
              >
                <option value="">{msg("Choose a project")}</option>
                {projects
                  .filter((p) => p.enabled)
                  .map((p) => (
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
                key={kind}
                defaultValue={editing.kind === kind ? editing.value : ""}
              />
            </label>
          )}
          <button>{msg("Save memory")}</button>
          <button type="button" onClick={() => edit(undefined)}>
            {msg("Cancel")}
          </button>
        </Form>
      )}
    </section>
  );
}

import React, { useState } from "react";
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

export function ChatMemory({ projects }: { projects: Data[] }) {
  const { data: rows, error } = useData<Data[]>("/memory");
  const [editing, edit] = useState<Data>();
  const [kind, setKind] = useState("project");
  const open = (row: Data) => {
    setKind(row.kind);
    edit(row);
  };
  return (
    <section className="panel pad">
      <h2>{msg("Main chat memory")}</h2>
      {!rows ? (
        <Status error={error} />
      ) : (
        rows.map((r) => (
          <div className="listrow" key={r.id}>
            <div className="grow">
              <strong>
                {r.subject}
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
              subject: field(f, "subject"),
              cue: field(f, "cue"),
              value: field(f, "value"),
            });
            edit(undefined);
          }}
        >
          <label>
            {msg("Memory type")}
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {["project", "fact", "preference"].map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </label>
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

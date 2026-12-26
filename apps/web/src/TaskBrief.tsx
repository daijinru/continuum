import React, { useState } from "react";
import type { TaskBrief } from "../../../packages/contracts/src/bots.ts";
import { api, Form, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function BriefEditor({
  scope,
  id,
}: {
  scope: "bot" | "group";
  id: string;
}) {
  const url = "/" + scope + "-briefs/" + id;
  const { data, error } = useData<TaskBrief>(url);
  const [saved, setSaved] = useState(false);
  const fields = [
    ["goal", msg("Task objective")],
    ["requirements", msg("Confirmed requirements")],
    ["progress", msg("Progress so far")],
    ["questions", msg("Unresolved questions")],
    ["artifacts", msg("Deliverable references")],
    ["next", msg("Next step")],
  ] as const;
  return (
    <details className="task-record">
      <summary>
        {msg("Task record")}
        {data && fields.some(([k]) => data[k]) ? " · " + msg("In use") : ""}
      </summary>
      <p>
        {scope === "bot"
          ? msg(
              "Only this conversation uses this record. Saving starts a fresh execution thread.",
            )
          : msg(
              "Shared with Bots working in this group topic. Changing members clears the record.",
            )}
      </p>
      {!data ? (
        <Status error={error} />
      ) : (
        <Form
          key={data.version}
          onSubmit={async (f) => {
            await api(url, { version: data.version, ...Object.fromEntries(f) });
            setSaved(true);
          }}
        >
          {fields.map(([key, label]) => (
            <label key={key}>
              {label}
              <textarea
                name={key}
                rows={2}
                maxLength={600}
                onChange={() => setSaved(false)}
                defaultValue={data[key]}
              />
            </label>
          ))}
          <button type="submit">{msg("Save task record")}</button>
          {saved && <small role="status">{msg("Task record saved")}</small>}
        </Form>
      )}
    </details>
  );
}

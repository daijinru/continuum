import React from "react";
import type {
  ProjectMemoryDetail,
  ProjectMemoryUse,
} from "../../../packages/contracts/src/outputs.ts";
import { useRowState } from "./chat-row-state.ts";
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

const originLabels = {
  learned: "Learned from your project choices",
  settings: "Saved in Settings",
  chat: "Confirmed in chat",
  correction: "Corrected in chat",
} as const;

export function ProjectMemoryReason({
  match,
  projects,
  pending,
  jump,
  showGoal,
}: {
  match: ProjectMemoryUse;
  projects: Data[];
  pending: boolean;
  jump: (id: string) => void;
  showGoal: boolean;
}) {
  const [open, setOpen] = useRowState("project-memory-" + match.id, false);
  const scope = [match.subject, match.cue].filter(Boolean).join(" · ");
  return (
    <details
      className="project-memory-reason"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {showGoal && match.goal && match.goal + " · "}
        {msg("Matched memory: {0} → {1}", scope, match.projectName)}
      </summary>
      {open && (
        <MemoryDetail
          match={match}
          projects={projects}
          pending={pending}
          jump={jump}
        />
      )}
    </details>
  );
}

function MemoryDetail({
  match,
  projects,
  pending,
  jump,
}: {
  match: ProjectMemoryUse;
  projects: Data[];
  pending: boolean;
  jump: (id: string) => void;
}) {
  const path = "/conversation/project-memory/" + match.id;
  const { data, error } = useData<ProjectMemoryDetail>(path);
  const [editing, edit] = useRowState(
    "correct-project-memory-" + match.id,
    false,
  );
  if (!data) return <Status error={error} />;
  const change = async (
    decision: { workspaceId: string } | { forget: true },
  ) => {
    await api(path, decision);
    edit(false);
    window.dispatchEvent(new Event("conversation-changed"));
  };
  const current = data.currentRule;
  return (
    <>
      <p>{msg(originLabels[data.origin])}</p>
      {!!data.sources.length && (
        <ul>
          {data.sources.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => jump(s.id)}>
                <time dateTime={s.created}>{dt(s.created)}</time> · {s.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.origin === "learned" && data.sources.length < 3 && (
        <p>
          {msg("Only the available choices from this older history are shown.")}
        </p>
      )}
      {!data.current ? (
        <small>
          {current
            ? msg(
                "Current rule: {0} → {1}",
                [current.subject, current.cue].filter(Boolean).join(" · "),
                current.projectName,
              )
            : msg(
                "This version of the rule has since changed or been forgotten.",
              )}
        </small>
      ) : !editing ? (
        <button onClick={() => edit(true)}>{msg("Correct this rule")}</button>
      ) : (
        <>
          <Form
            onSubmit={(f) => change({ workspaceId: field(f, "workspace") })}
          >
            <label>
              {msg(
                pending
                  ? "Project for this suggestion and future matches"
                  : "Project for future matches",
              )}
              <select required name="workspace" defaultValue="">
                <option value="" disabled>
                  {msg("Choose a project")}
                </option>
                {projects
                  .filter((p) => p.enabled && p.id !== match.workspaceId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.path}
                    </option>
                  ))}
              </select>
            </label>
            <button>{msg("Save correction")}</button>
            <button type="button" onClick={() => edit(false)}>
              {msg("Cancel")}
            </button>
          </Form>
          <Action run={() => change({ forget: true })}>
            {msg("Forget memory")}
          </Action>
        </>
      )}
    </>
  );
}

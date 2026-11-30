import { msg } from "./i18n.ts";
import React, { useState } from "react";
import { api, dt, field, Form, Modal, useApp, type Data } from "./lib.tsx";
import { Markdown } from "./Markdown.tsx";

export function Preference({
  goalId,
  close,
}: {
  goalId: string;
  close: () => void;
}) {
  const { notice } = useApp();
  return (
    <Modal title={msg("Edit instructions")} close={close}>
      <Form
        onSubmit={async (f) => {
          await api(`/goals/${goalId}/preferences`, { text: field(f, "text") });
          close();
          notice(msg("Saved for the next run of this assignment."));
        }}
      >
        <label>{msg("What should change for future runs?")}<textarea
            name="text"
            autoFocus
            required
            rows={3}
            maxLength={1000}
            placeholder={msg("For example, focus on products people can use right away.")}
          />
        </label>
        <p className="muted">{msg("Applies to future runs of this assignment. The current result and schedule stay in place.")}</p>
        <button className="primary">{msg("Save instructions")}</button>
      </Form>
    </Modal>
  );
}

export function Delivery({ r, inGoal = false }: { r: Data; inGoal?: boolean }) {
  const [edit, setEdit] = useState(false);
  const parts = String(r.summary).split(/\n\s*\n/);
  // Keep a short, usable excerpt with source links; don't split Markdown tables.
  const split = parts.findIndex(
    (p, i) =>
      i > 0 &&
      (p.trimStart().startsWith("|") ||
        parts.slice(0, i + 1).join("\n\n").length > 950),
  );
  return (
    <article className="delivery">
      <div className="meta">
        <time dateTime={r.updated}>{dt(r.updated)}</time>
        {!r.native && (
          <span>{r.provider === "demo" ? msg("Demo reply") : msg("Assistant delivery")}</span>
        )}
      </div>
      {!inGoal && (
        <h3>
          <a href={"#goal/" + r.goal_id}>{r.goal}</a>
        </h3>
      )}
      <Markdown
        text={parts.slice(0, split < 0 ? undefined : split).join("\n\n")}
      />
      {split >= 0 && (
        <details className="read-more">
          <summary>{msg("Show full result")}</summary>
          <Markdown text={parts.slice(split).join("\n\n")} />
        </details>
      )}
      <div className="links">
        {r.native ? (
          <a href={"#chat/" + r.goal_id}>{msg("Continue in main chat")}</a>
        ) : (
          <>
            <button onClick={() => setEdit(true)}>{msg("Edit instructions")}</button>
            <a href={"#run/" + r.run_id}>{msg("View evidence")}</a>
          </>
        )}
      </div>
      {edit && <Preference goalId={r.goal_id} close={() => setEdit(false)} />}
    </article>
  );
}

import React from "react";
import { CircleAlert, RotateCw } from "lucide-react";
import { msg } from "./i18n.ts";
import { useRowState } from "./chat-row-state.ts";
import { removeFailed, retryMessage } from "./conversation-outbox.ts";
import type { Data } from "./lib.tsx";

export function FailedDelivery({ message: m }: { message: Data }) {
  const [mode, setMode] = useRowState<"view" | "edit" | "remove">("failure-mode", "view");
  const [text, setText] = useRowState<string>("failure-text", m.body);
  const cancel = <button onClick={() => setMode("view")}>{msg("Cancel")}</button>;
  return <div className="outbox-recovery">
    {mode === "remove" ? <>
      <div role="alert">{msg("Remove this local copy? This will not cancel work already received.")}</div>
      <div>{cancel}<button onClick={() => removeFailed(m.id)}>{msg("Confirm message removal")}</button></div>
    </> : mode === "edit" && m.canEdit ? <>
      <textarea aria-label={msg("Edit unsent message")} value={text} rows={4} maxLength={4000}
        onChange={e => setText(e.target.value)} />
      {m.teamProjectOnly && <small>{msg("Use only this project for this team assignment. Bots with write access may edit here.")}</small>}
      <div>{cancel}<button className="primary" disabled={!text.trim()} onClick={() => {
        setMode("view");
        retryMessage(m.id, text);
      }}>{msg("Send changes")}</button></div>
    </> : <>
      <div role="alert"><CircleAlert size={15} aria-hidden="true" />
        {m.planRejected ? msg("The plan needs distinct Bots and a final reviewer. No work started. Retry or revise your request.") : m.error}
      </div>
      <div>
        <button onClick={() => retryMessage(m.id)}><RotateCw size={13} aria-hidden="true"/>
          {msg(m.planRejected ? "Try team again" : "Retry sending")}</button>
        {m.canEdit && <button onClick={event => {
          const panel = event.currentTarget.closest(".outbox-recovery");
          setMode("edit");
          requestAnimationFrame(() => {
            panel?.querySelector("textarea")?.focus({ preventScroll: true });
            panel?.scrollIntoView({ block: "nearest" });
          });
        }}>{msg("Edit unsent message")}</button>}
        <button onClick={() => setMode("remove")}>{msg("Remove from outbox")}</button>
      </div>
    </>}
  </div>;
}

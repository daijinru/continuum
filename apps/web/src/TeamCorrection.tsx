import React, { useState } from "react";
import { MessageSquarePlus } from "lucide-react";
import type { TeamSupplements } from "../../../packages/contracts/src/outputs.ts";
import { msg } from "./i18n.ts";
import { useRowState } from "./chat-row-state.ts";
import { api, useApp } from "./lib.tsx";

const labels = {
  sending: "Checking whether the current turn received this…",
  queued: "Queued inside Claude Code · awaiting pickup",
  received: "Claude Code received it · awaiting reply",
  accepted: "Received by the running turn · no extra run",
  included: "Claude Code linked this to the current reply",
  continued: "Claude Code answered in a subsequent turn of this session",
  rejected: "The turn did not accept this supplement.",
  unconfirmed: "Delivery unconfirmed. Check the reply before sending again.",
  unlinked:
    "Received by Claude Code. No matching reply confirmed. Check before resending.",
} as const;

type Draft = { run: string; key: string; text: string; limit: number };
export function TeamCorrection({
  root,
  writer,
  reviewer,
  data,
}: {
  root: string;
  writer: string;
  reviewer: string;
  data?: TeamSupplements;
}) {
  const { update } = useApp();
  const [draft, edit] = useRowState<Draft | undefined>(
    "team-correction",
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  if (!draft && !data) return null;
  const available = !!draft && data?.run === draft.run;
  async function send() {
    if (!draft || !available || busy) return;
    setBusy(true);
    fail("");
    try {
      await api("/conversation/teams/" + root + "/supplement", {
        key: draft.key,
        run: draft.run,
        text: draft.text.trim(),
      });
      edit(undefined);
      update();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="team-correction">
      {data?.notes.map(({ content, state }, index) => (
        <div key={index} className="team-correction-note">
          <div>{content}</div>
          <small role="status">{msg(labels[state])}</small>
        </div>
      ))}
      {draft ? (
        <div className="team-correction-editor">
          <label>
            {msg("Correction for @{0}", writer)}
            <textarea
              maxLength={draft.limit}
              disabled={busy}
              value={draft.text}
              onChange={(e) => {
                fail("");
                edit({
                  ...draft,
                  text: e.target.value,
                  key: crypto.randomUUID(),
                });
              }}
              rows={3}
            />
          </label>
          {error ? (
            <small role="alert">{error}</small>
          ) : (
            <small>
              {!available && !busy
                ? msg(
                    "This turn has ended or cannot take more input. Your draft was kept here.",
                  )
                : msg(
                    "Confirmed input also goes to @{0} for review. Keep the original file name. Completed actions cannot be undone.",
                    reviewer,
                  )}
            </small>
          )}
          <div className="team-correction-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                fail("");
                edit(undefined);
              }}
            >
              {msg("Cancel")}
            </button>
            <button
              type="button"
              disabled={busy || !available || !draft.text.trim()}
              onClick={send}
            >
              {msg("Send to the running author")}
            </button>
          </div>
        </div>
      ) : (
        data?.run && (
          <button
            type="button"
            onClick={() =>
              edit({
                run: data.run!,
                key: crypto.randomUUID(),
                text: "",
                limit: data.remaining!,
              })
            }
          >
            <MessageSquarePlus size={14} aria-hidden="true" />
            {msg("Add a requirement for @{0}", writer)}
          </button>
        )
      )}
    </div>
  );
}

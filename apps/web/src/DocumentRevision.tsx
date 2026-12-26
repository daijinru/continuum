import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FileRevision } from "../../../packages/contracts/src/outputs.ts";
import { msg } from "./i18n.ts";
import { api, useApp } from "./lib.tsx";
import "./office-preview.css";

type Props = { id: string; file: string; revision: FileRevision };
export function DocumentRevision(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="delivery-repair">
      {props.revision.requested ? (
        <small>
          {msg(
            "Revision requested. The original file is still available here.",
          )}
        </small>
      ) : (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            {msg("Ask the author to revise")}
          </button>
          {open &&
            createPortal(
              <Request {...props} close={() => setOpen(false)} />,
              document.body,
            )}
        </>
      )}
    </div>
  );
}
function Request({ id, file, revision, close }: Props & { close: () => void }) {
  const { update } = useApp();
  const [note, edit] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function send() {
    setBusy(true);
    fail("");
    try {
      await api("/conversation/messages/" + id + "/revise-document", {
        instruction: note.trim(),
      });
      update();
      close();
    } catch (e) {
      fail((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      className="office-preview file-revision"
      ref={dialog}
      aria-label={msg("Ask the author to revise")}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <strong>{msg("Revise a copy of {0}", file)}</strong>
      </header>
      <p>
        {msg(
          "@{0} will revise a copy in a new folder. @{1} will review it with read-only access. Both runs use model quota.",
          revision.writer,
          revision.reviewer,
        )}
      </p>
      <p>
        {msg(
          "Both members receive the original request, review, previous file and the following sources.",
        )}
        <br />
        {revision.sources.join(" · ")}
      </p>
      <label>
        {msg("What should change?")}
        <textarea
          value={note}
          onChange={(e) => edit(e.target.value)}
          rows={4}
          maxLength={1000}
          required
          disabled={busy}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          {msg("Cancel")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !note.trim()}
          onClick={send}
        >
          {msg("Send for revision and review")}
        </button>
      </footer>
    </dialog>
  );
}

import React, { useEffect, useState } from "react";
import { ChevronRight, PenLine, Bot, UsersRound } from "lucide-react";
import type { DraftTarget } from "../../../packages/contracts/src/outputs.ts";
import { api, Modal, useLoad } from "./lib.tsx";
import { msg } from "./i18n.ts";

const changed = "chat-drafts-changed";
export const draftKey = (kind: DraftTarget["kind"], thread: string) =>
  kind + "-draft-" + thread;

export function saveDraft(key: string, value: string) {
  const hadText = !!sessionStorage.getItem(key)?.trim();
  if (value) sessionStorage.setItem(key, value);
  else sessionStorage.removeItem(key);
  // Edits within an existing draft need no new thread lookup.
  if (hadText !== !!value.trim()) window.dispatchEvent(new Event(changed));
}

function draftIds() {
  const ids = new Set<string>();
  for (const key of Object.keys(sessionStorage)) {
    const match =
      /^(?:bot|group)-draft-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(
        key,
      );
    if (match && sessionStorage.getItem(key)?.trim()) ids.add(match[1]);
  }
  return [...ids].sort();
}

async function targets(ids: string[]) {
  const rows: DraftTarget[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    rows.push(
      ...(await api(
        "/conversation/draft-targets?ids=" + ids.slice(i, i + 80).join(","),
      )),
    );
  }
  return rows
    .filter((row) =>
      sessionStorage.getItem(draftKey(row.kind, row.thread))?.trim(),
    )
    .sort(
      (a, b) => a.name.localeCompare(b.name) || a.title.localeCompare(b.title),
    );
}

export function ChatDrafts({ onSelect }: { onSelect: () => void }) {
  const [ids, setIds] = useState(draftIds);
  useEffect(() => {
    const update = () => setIds(draftIds());
    window.addEventListener(changed, update);
    return () => window.removeEventListener(changed, update);
  }, []);
  const { data, error } = useLoad(ids.join(","), () => targets(ids));
  if (error)
    return (
      <small role="status" title={error}>
        {msg("Draft list unavailable")}
      </small>
    );
  if (!data?.length) return null;
  return <DraftPicker data={data} onSelect={onSelect} />;
}

function DraftPicker({
  data,
  onSelect,
}: {
  data: DraftTarget[];
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="chat-drafts"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <PenLine size={17} />
        {msg("Drafts")}
        <span>{data.length}</span>
      </button>
      {open && (
        <Modal
          title={msg("Drafts")}
          close={() => setOpen(false)}
          className="draft-picker"
        >
          <p>
            {msg(
              "Unsent messages in this tab. Select one to continue writing.",
            )}
          </p>
          {data.map(({ kind, thread, owner, name, title }) => {
            const key = draftKey(kind, thread);
            const Icon = kind === "bot" ? Bot : UsersRound;
            return (
              <a
                key={key}
                href={"#" + kind + "s/" + owner + "/" + thread}
                onClick={() => {
                  setOpen(false);
                  onSelect();
                }}
              >
                <Icon size={17} />
                <div>
                  <strong>
                    {name} · {title || msg("Untitled conversation")}
                  </strong>
                  <small>
                    {sessionStorage.getItem(key)?.trim().slice(0, 140)}
                  </small>
                </div>
                <ChevronRight size={16} />
              </a>
            );
          })}
        </Modal>
      )}
    </>
  );
}

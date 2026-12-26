import React, { createContext, useContext, useEffect, useState } from "react";
import { Bookmark, Bot, MessageCircle, UsersRound } from "lucide-react";
import { msg } from "./i18n.ts";
import { Modal } from "./lib.tsx";
import { parseMessageLink } from "./message-location.ts";
import { useMessagePreview } from "./QuotePreview.tsx";

const key = "continuum.message-bookmarks";
const pageSize = 8;

// Store local fragments only. Resolve the current excerpt when the list opens.
function readBookmarks() {
  const entries = localStorage.getItem(key)?.split(",") ?? [];
  return new Set(entries.filter((hash) => parseMessageLink(hash)));
}

type Bookmarks = {
  saved: Set<string>;
  change: (hash: string, save: boolean) => boolean;
};
const Context = createContext<Bookmarks | null>(null);

export function BookmarkProvider({ children }: { children: React.ReactNode }) {
  const [saved, set] = useState(readBookmarks);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) set(readBookmarks());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function change(hash: string, save: boolean) {
    try {
      const current = readBookmarks();
      current.delete(hash);
      const next = save ? new Set([hash, ...current]) : current;
      if (next.size) localStorage.setItem(key, [...next].join(","));
      else localStorage.removeItem(key);
      set(next);
      return true;
    } catch {
      return false;
    }
  }
  return (
    <Context.Provider value={{ saved, change }}>{children}</Context.Provider>
  );
}

export function BookmarkButton({ hash }: { hash: string }) {
  const { saved, change } = useContext(Context)!;
  const [error, fail] = useState(false);
  const active = saved.has(hash);
  const label = msg(active ? "Remove bookmark" : "Bookmark message");
  return (
    <>
      <button
        type="button"
        className="bookmark-toggle"
        aria-label={label}
        title={label}
        aria-pressed={active}
        onClick={(event) => {
          const changed = change(hash, !active);
          fail(!changed);
          // Removing a row also removes the focused control. Leave the
          // keyboard on a nearby row, or on Close after the last removal.
          const row = event.currentTarget.closest(".saved-message");
          if (changed && row) {
            const sibling =
              row.nextElementSibling ?? row.previousElementSibling;
            const focus =
              sibling?.querySelector<HTMLElement>("a, button") ??
              row
                .closest("dialog")
                ?.querySelector<HTMLElement>(".section-head button");
            focus?.focus();
          }
        }}
      >
        <Bookmark
          size={15}
          fill={active ? "currentColor" : "none"}
          aria-hidden="true"
        />
      </button>
      {error && (
        <small role="alert">
          {msg("Could not update bookmarks on this device.")}
        </small>
      )}
    </>
  );
}

export function MessageBookmarks({ onSelect }: { onSelect: () => void }) {
  const { saved } = useContext(Context)!;
  const [limit, show] = useState(0);
  if (!saved.size && !limit) return null;
  const title = msg("Bookmarked messages");
  function select() {
    show(0);
    onSelect();
  }
  return (
    <>
      <button
        className="chat-drafts"
        aria-haspopup="dialog"
        onClick={() => show(pageSize)}
      >
        <Bookmark size={17} aria-hidden="true" />
        {title}
        <span>{saved.size}</span>
      </button>
      {limit > 0 && (
        <Modal title={title} className="bookmark-picker" close={() => show(0)}>
          {!saved.size && <p role="status">{msg("No bookmarked messages")}</p>}
          {[...saved].slice(0, limit).map((hash) => (
            <SavedMessage key={hash} hash={hash} select={select} />
          ))}
          {saved.size > limit && (
            <button type="button" onClick={() => show(limit + pageSize)}>
              {msg("Show more bookmarks")}
            </button>
          )}
        </Modal>
      )}
    </>
  );
}

function SavedMessage({ hash, select }: { hash: string; select: () => void }) {
  const { preview, title } = useMessagePreview(hash);
  const Icon = hash.startsWith("#chat/")
    ? MessageCircle
    : hash.startsWith("#bots/")
      ? Bot
      : UsersRound;
  return (
    <div className="saved-message">
      <Icon size={17} aria-hidden="true" />
      {preview ? (
        <a className="message-source" href={hash} onClick={select}>
          <strong>{title}</strong>
          <span>{preview.text || msg("Open conversation message")}</span>
        </a>
      ) : (
        <span role="status">
          {msg(preview === null ? "This message is unavailable." : "Loading…")}
        </span>
      )}
      <BookmarkButton hash={hash} />
    </div>
  );
}

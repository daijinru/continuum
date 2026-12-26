import React, { useEffect, useState, type RefObject } from "react";
import { CornerUpLeft, X } from "lucide-react";
import type { MessagePreview } from "../../../packages/contracts/src/outputs.ts";
import { msg } from "./i18n.ts";
import { api, dt } from "./lib.tsx";
import { messageLinks, parseMessageLink } from "./message-location.ts";

export function QuotePreview({
  title,
  text,
  open,
  remove,
  label,
}: {
  title: string;
  text: string;
  open?: string | (() => void);
  remove: () => void;
  label: string;
}) {
  const details = (
    <>
      <strong>{title}</strong>
      <span>{text}</span>
    </>
  );
  const action = msg("Open conversation message");
  return (
    <div className="reply-context quote-preview">
      <CornerUpLeft size={15} aria-hidden="true" />
      {typeof open === "string" ? (
        <a
          className="quote-source"
          href={open}
          aria-label={action}
          aria-description={title + " · " + text}
          title={action}
        >
          {details}
        </a>
      ) : open ? (
        <button
          type="button"
          className="quote-source"
          onClick={open}
          aria-label={action}
          aria-description={title + " · " + text}
          title={action}
        >
          {details}
        </button>
      ) : (
        <div className="quote-source" role="status">
          {details}
        </div>
      )}
      <button type="button" aria-label={label} title={label} onClick={remove}>
        <X size={15} />
      </button>
    </div>
  );
}

type Draft = {
  draft: string;
  write: (draft: string) => void;
  editor: RefObject<HTMLTextAreaElement | null>;
};

export function DraftLink({ draft, write, editor }: Draft) {
  const link = messageLinks(draft).next().value;
  if (!link) return null;
  return (
    <Reference
      key={link.hash}
      hash={link.hash}
      remove={() => {
        write(draft.slice(0, link.start) + draft.slice(link.end));
        editor.current?.focus();
        editor.current?.setSelectionRange(link.start, link.start);
      }}
    />
  );
}

// Key by destination. Editing surrounding draft text must neither reload the
// quote nor let a slower result replace the next link's preview.
export function useMessagePreview(hash: string) {
  const [preview, set] = useState<MessagePreview>();
  useEffect(() => {
    let active = true;
    const { route, seq, id, part } = parseMessageLink(hash)!;
    const [page, owner, thread] = route.split("/");
    const query =
      page === "chat"
        ? { scope: "main", id, seq }
        : {
            scope: page === "bots" ? "bot" : "group",
            id,
            seq,
            owner,
            thread,
            part,
          };
    const timer = setTimeout(() => {
      api("/conversation/preview", query)
        .then((value) => {
          if (active) set(value);
        })
        .catch(() => {
          if (active) set(null);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [hash]);
  const title = preview
    ? [
        preview.conversation,
        preview.question
          ? msg("You")
          : preview.conversation
            ? msg("Bot reply")
            : "Continuum",
        dt(preview.created),
      ]
        .filter(Boolean)
        .join(" · ")
    : msg("Quoted message");
  return {preview, title};
}

function Reference({ hash, remove }: { hash: string; remove: () => void }) {
  const { preview, title } = useMessagePreview(hash);
  return (
    <QuotePreview
      title={title}
      text={
        preview === undefined
          ? msg("Loading…")
          : preview === null
            ? msg("This message is unavailable.")
            : preview.text || msg("Open conversation message")
      }
      open={preview ? hash : undefined}
      remove={remove}
      label={msg("Remove message link")}
    />
  );
}

import React from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { msg } from "./i18n.ts";
import { useCopyFeedback } from "./useCopyFeedback.ts";

// Sequence bounds paging. The stable id verifies that the row still belongs
// to this workspace and conversation, even if another database uses that seq.
export function parseMessageLink(hash: string) {
  const match =
    /^#(chat|(?:bots|groups)\/[\w-]+\/[\w-]+)\/message\/([1-9]\d*)\/([\w-]+)(?:\/(question|reply))?$/.exec(
      hash,
    );
  if (!match) return;
  const [, route, number, id, part] = match;
  const seq = Number(number);
  if (!Number.isSafeInteger(seq) || (route === "chat") === Boolean(part))
    return;
  return { route, seq, id, part };
}

export function localMessageLink(value: string) {
  const prefix = location.origin + "/";
  if (!value.startsWith(prefix)) return;
  const hash = value.slice(prefix.length);
  const link = parseMessageLink(hash);
  return link && { ...link, hash };
}

// Only recognize complete, locally generated links. Never request a pasted URL.
export function* messageLinks(text: string) {
  for (const match of text.matchAll(
    /https?:\/\/[^\s<>"'，。！？；：、（）“”]+/g,
  )) {
    const value = match[0].replace(/[),.\]!?;:]+$/, "");
    const link = localMessageLink(value);
    if (link)
      yield { ...link, start: match.index, end: match.index + value.length };
  }
}

export function RequestText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let index = 0;
  for (const link of messageLinks(text)) {
    parts.push(
      text.slice(index, link.start),
      <a key={link.start} className="message-source" href={link.hash}>
        {msg("Open conversation message")}
      </a>,
    );
    index = link.end;
  }
  return (
    <>
      {parts}
      {text.slice(index)}
    </>
  );
}

export function MessageActions({
  route = "chat",
  row,
  text,
  part,
}: {
  route?: string;
  row: { id: string; seq: number };
  text: string;
  part?: "question" | "reply";
}) {
  const { copy, feedback, status } = useCopyFeedback();
  const label = msg("Copy message link");
  const markdown = msg("Copy message as Markdown");
  const hash =
    "#" +
    route +
    "/message/" +
    row.seq +
    "/" +
    row.id +
    (part ? "/" + part : "");
  return (
    <span className="message-link">
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => copy("link", location.origin + "/" + hash)}
      >
        {feedback === "link" ? <Check size={15} /> : <Link2 size={15} />}
      </button>
      {text && (
        <button
          type="button"
          aria-label={markdown}
          title={markdown}
          onClick={() => copy("markdown", text)}
        >
          {feedback === "markdown" ? <Check size={15} /> : <Copy size={15} />}
        </button>
      )}
      {status && <small role="status">{status}</small>}
    </span>
  );
}

export function MissingMessage() {
  return (
    <div className="bot-log" role="status">
      <p>{msg("This message is unavailable.")}</p>
      <a href={location.hash.split("/message/")[0]}>
        {msg("Open conversation")}
      </a>
    </div>
  );
}

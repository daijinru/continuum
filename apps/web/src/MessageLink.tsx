import React from "react";
import { Check, Link2 } from "lucide-react";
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

export function CopyMessageLink({
  route = "chat",
  row,
  part,
}: {
  route?: string;
  row: { id: string; seq: number };
  part?: "question" | "reply";
}) {
  const { copy, feedback, status } = useCopyFeedback();
  const label = msg("Copy message link");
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

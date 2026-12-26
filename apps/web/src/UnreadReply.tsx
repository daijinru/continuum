import React, { useEffect, useRef, useState } from "react";
import { Mail, MailOpen } from "lucide-react";
import { Action, api } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { parseMessageLink } from "./message-location.ts";
import { focusMessage } from "./HistoryViewport.tsx";
import type { MessageHit } from "./MessageSearch.tsx";

// A virtual list mounts rows outside the viewport. Wait until the reply
// itself stays on screen, including when returning to a background tab.
const visible = new Map<number, boolean>();
let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(delay = 300) {
  if (timer || document.hidden || !visible.size) return;
  timer = setTimeout(async () => {
    timer = undefined;
    if (document.hidden || !visible.size) return;
    const manual = visible.values().next().value;
    const ids = [...visible]
      .filter(([, marked]) => marked === manual)
      .slice(0, 80)
      .map(([id]) => id);
    try {
      await api("/chat-replies/read", { ids, manual });
      for (const id of ids) visible.delete(id);
      schedule();
    } catch {
      schedule(2500);
    }
  }, delay);
}

export function ChatReply({
  scope,
  turn,
  children,
}: {
  scope: "bot" | "group";
  turn: {
    id: string;
    seq: number;
    unreadId?: number | null;
    manualUnread?: boolean;
  };
  children: React.ReactNode;
}) {
  const { unreadId: id, manualUnread: manual = false } = turn;
  const reply = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!id || !reply.current) return;
    // Other tabs may still have this reply on screen. Only following the
    // exact reminder link opts this tab into acknowledging it on visibility.
    if (manual && !location.hash.endsWith("/reply-" + turn.seq + "/mark-" + id))
      return;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last?.isIntersecting && last.intersectionRect.height > 0) {
        visible.set(id, manual);
        schedule();
      } else visible.delete(id);
    });
    observer.observe(reply.current);
    const visibility = () => schedule();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      visible.delete(id);
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [id, manual, turn.seq]);
  return (
    <>
      <div ref={reply}>{children}</div>
      <Action
        className={"reply-mark" + (manual ? " marked" : "")}
        run={() =>
          manual
            ? api("/chat-replies/read", { ids: [id], manual: true })
            : api("/chat-replies/unread", { scope, id: turn.id })
        }
      >
        {manual ? (
          <MailOpen size={14} aria-hidden="true" />
        ) : (
          <Mail size={14} aria-hidden="true" />
        )}
        {msg(manual ? "Mark reply as read" : "Mark as unread")}
      </Action>
    </>
  );
}

// Mount the virtual list at the target, after paging back if needed. Mounting
// at the end first could acknowledge replies the reader never actually saw.
export function useReplyTarget(
  rows: { id: string; seq: number; reply?: string | null }[],
  more: boolean,
  loadEarlier: () => void,
) {
  const [link] = useState(() => parseMessageLink(location.hash));
  const [target, select] = useState(() => ({
    seq:
      link?.seq ??
      Number(location.hash.match(/\/reply-(\d+)(?:\/mark-\d+)?$/)?.[1]),
    revision: 0,
    align: (link?.part === "question" ? "start" : "end") as "start" | "end",
  }));
  const pending = useRef<number | null>(link?.seq ?? null);
  const paging = more && rows[0]?.seq > target.seq;
  useEffect(() => {
    if (paging) loadEarlier();
  }, [paging, rows, loadEarlier]);
  const index = target.seq
    ? rows.findIndex((row) => row.seq === target.seq)
    : -1;
  return {
    missing:
      target.revision === 0 &&
      location.hash.includes("/message/") &&
      (!link ||
        rows[index]?.id !== link.id ||
        (link.part === "reply" && !rows[index].reply)),
    position: paging
      ? undefined
      : { index: index < 0 ? ("LAST" as const) : index, align: target.align },
    revision: target.revision,
    reveal(hit: MessageHit) {
      pending.current = hit.seq;
      select((old) => ({
        seq: hit.seq,
        revision: old.revision + 1,
        align: hit.question ? "start" : "end",
      }));
    },
    focus(el: HTMLDivElement | null, seq: number) {
      if (!el || pending.current !== seq) return;
      const part =
        !target.revision && link
          ? el.querySelector<HTMLElement>(
              link.part === "question" ? ".bot-user" : ".bot-reply-head",
            )
          : null;
      return focusMessage(part ?? el, () => {
        if (part) part.scrollIntoView({ block: "nearest" });
        pending.current = null;
      });
    },
  };
}

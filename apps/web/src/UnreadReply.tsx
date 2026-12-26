import React, { useEffect, useRef, useState } from "react";
import { api } from "./lib.tsx";

// A virtual list mounts rows outside the viewport. Wait until the reply
// itself stays on screen, including when returning to a background tab.
const visible = new Set<number>();
let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(delay = 300) {
  if (timer || document.hidden || !visible.size) return;
  timer = setTimeout(async () => {
    timer = undefined;
    if (document.hidden || !visible.size) return;
    const ids = [...visible].slice(0, 80);
    try {
      await api("/chat-replies/read", { ids });
      for (const id of ids) visible.delete(id);
      schedule();
    } catch {
      schedule(2500);
    }
  }, delay);
}

export function ChatReply({
  id,
  children,
}: {
  id?: number | null;
  children: React.ReactNode;
}) {
  const reply = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!id || !reply.current) return;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last?.isIntersecting && last.intersectionRect.height > 0) {
        visible.add(id);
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
  }, [id]);
  return <div ref={reply}>{children}</div>;
}

// Mount the virtual list at the target, after paging back if needed. Mounting
// at the end first could acknowledge replies the reader never actually saw.
export function useReplyTarget(
  rows: { seq: number }[],
  more: boolean,
  loadEarlier: () => void,
) {
  const [target] = useState(() =>
    Number(location.hash.match(/\/reply-(\d+)$/)?.[1]),
  );
  const paging = more && rows[0]?.seq > target;
  useEffect(() => {
    if (paging) loadEarlier();
  }, [paging, rows, loadEarlier]);
  if (paging) return;
  const index = target ? rows.findIndex((row) => row.seq === target) : -1;
  return index < 0 ? "LAST" : index;
}

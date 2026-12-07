import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronUp, ListTree, X } from "lucide-react";
import { api, type Data } from "./lib.tsx";
import { msg } from "./i18n.ts";
import type { ConversationTurn } from "../../../packages/contracts/src/outputs.ts";

export function ChatTurnNavigation({ rows, more, scroller, jump }: {
  rows: Data[];
  more: boolean;
  scroller: HTMLElement | null;
  jump: (id: string) => void;
}) {
  const [older, setOlder] = useState<ConversationTurn[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [request, setRequest] = useState<"idle" | "loading" | "failed">("idle");
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<{ id: string; y: number } | null>(null);
  const [current, setCurrent] = useState<string>();
  const chosen = useRef<{ id: string; latest: string } | null>(null);
  const nav = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const entries = useRef<HTMLDivElement>(null);
  const listId = useId(), tipId = useId();
  const first = rows[0]?.seq;
  const turns = useMemo(() => {
    const replies = new Map<string, string>();
    for (const row of rows) {
      if (row.role === "assistant" && row.reply_to && row.body && !replies.has(row.reply_to))
        replies.set(row.reply_to, row.body.slice(0, 240));
    }
    const recent: ConversationTurn[] = rows.filter(row => row.role === "user").map(row => ({
      id: row.id, seq: row.seq, prompt: (row.body || (row.projectName ? "@" + row.projectName : "")).slice(0, 160),
      reply: replies.get(row.id) ?? null,
    }));
    return [...(more ? older.filter(turn => turn.seq < first) : []), ...recent];
  }, [rows, first, older, more]);
  const earlier = more && !exhausted;
  const loadEarlier = async () => {
    if (!earlier || request === "loading") return;
    setExpanded(true);
    setPreview(null);
    setRequest("loading");
    try {
      const before = Math.min(first, older[0]?.seq ?? first);
      const page = await api("/conversation/turns?before=" + before);
      setOlder(previous => [...page.turns, ...previous]);
      setExhausted(!page.more);
      setRequest("idle");
      entries.current?.scrollTo(0, 0);
    } catch {
      setRequest("failed");
    }
  };

  useLayoutEffect(() => {
    if (!scroller || !turns.length) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const bounds = scroller.getBoundingClientRect();
      const mounted = Array.from(scroller.querySelectorAll<HTMLElement>(".chat-row"));
      // Near the end several turns can fit in one screen, even after a jump.
      const target = chosen.current;
      if (target && target.latest === rows.at(-1)?.id) {
        const box = mounted.find(node => node.dataset.messageId === target.id)?.getBoundingClientRect();
        if (box && box.bottom > bounds.top && box.top < bounds.bottom) { setCurrent(target.id); return; }
      }
      const last = mounted.at(-1);
      if (last && last.dataset.messageId === rows.at(-1)?.id && last.getBoundingClientRect().bottom <= bounds.bottom + 1) {
        setCurrent(turns.at(-1)?.id);
        return;
      }
      const el = mounted.find(node => node.getBoundingClientRect().bottom > bounds.top + 20);
      if (!el) return;
      const seq = Number(el.dataset.seq);
      const turn = Number.isFinite(seq) ? turns.findLast(t => t.seq <= seq) : turns.find(t => t.id === el.dataset.messageId);
      setCurrent(turn?.id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    const resumeTracking = () => { chosen.current = null; schedule(); };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const input of inputs) scroller.addEventListener(input, resumeTracking, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    const mountedRows = new MutationObserver(schedule);
    mountedRows.observe(scroller, { childList: true, subtree: true });
    scroller.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mountedRows.disconnect();
      for (const input of inputs) scroller.removeEventListener(input, resumeTracking);
      scroller.removeEventListener("scroll", schedule);
    };
  }, [scroller, rows, turns]);

  useLayoutEffect(() => {
    if (expanded) return;
    const pane = entries.current;
    const marker = pane?.querySelector('[aria-current="location"]');
    if (!pane || !marker) return;
    const item = marker.getBoundingClientRect(), box = pane.getBoundingClientRect();
    if (item.top < box.top) pane.scrollTop += item.top - box.top;
    else if (item.bottom > box.bottom) pane.scrollTop += item.bottom - box.bottom;
  }, [current, expanded]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent) => {
      if (!nav.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [expanded]);
  if (!turns.length && !earlier && !expanded) return null;
  const hovered = preview && turns.find(turn => turn.id === preview.id);
  const show = (button: HTMLButtonElement, id: string) => {
    if (!expanded && nav.current) setPreview({ id, y: button.getBoundingClientRect().top - nav.current.getBoundingClientRect().top });
  };
  return (
    <nav className="turn-nav" ref={nav} aria-label={msg("Conversation outline")}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setExpanded(false); setPreview(null); } }}
      onKeyDown={event => {
        if (event.key === "Escape") { setPreview(null); setExpanded(false); toggle.current?.focus(); }
      }}>
      <div className={"turn-nav-panel" + (expanded ? " expanded" : "")}>
        <button className="turn-nav-toggle" ref={toggle} type="button" aria-label={msg("Conversation outline")}
          title={msg("Conversation outline")} aria-controls={listId} aria-expanded={expanded}
          onClick={() => { setExpanded(!expanded); setPreview(null); }}>
          <ListTree size={17} />{expanded && <><strong>{msg("Conversation outline")}</strong><X size={14} /></>}
        </button>
        {earlier && <button className="turn-earlier" type="button" aria-disabled={request === "loading"} aria-busy={request === "loading"}
          aria-label={msg(request === "failed" ? "Could not load earlier questions. Retry" : "Earlier questions")} title={msg("Earlier questions")} onClick={loadEarlier}>
          <ChevronUp size={14} />{expanded && msg(request === "failed" ? "Could not load earlier questions. Retry" : "Earlier questions")}
        </button>}
        <div className="turn-entries" ref={entries} id={listId} onScroll={() => setPreview(null)}
          onKeyDown={event => {
            const item = event.target as HTMLButtonElement;
            const adjacent = { ArrowUp: item.previousElementSibling, ArrowDown: item.nextElementSibling,
              Home: entries.current?.firstElementChild, End: entries.current?.lastElementChild }[event.key];
            if (adjacent instanceof HTMLButtonElement) { event.preventDefault(); adjacent.focus(); }
          }}>
          {turns.map(turn => {
            const title = turn.prompt || msg("Image message");
            return <button key={turn.id} type="button" className="turn-entry"
              tabIndex={expanded || turn.id === (current ?? turns[0]?.id) ? 0 : -1}
              aria-label={msg("Jump to: {0}", title)} aria-current={turn.id === current ? "location" : undefined}
              aria-describedby={!expanded && hovered?.id === turn.id ? tipId : undefined}
              onPointerEnter={e => { if (e.pointerType === "mouse") show(e.currentTarget, turn.id); }}
              onPointerLeave={() => setPreview(null)} onFocus={e => show(e.currentTarget, turn.id)}
              onClick={() => {
                chosen.current = { id: turn.id, latest: rows[rows.length - 1].id };
                setExpanded(false);
                setPreview(null);
                jump(turn.id);
              }}>
              <span className="turn-dot" aria-hidden="true" />
              {expanded && <span className="turn-copy"><strong>{title}</strong>{turn.reply && <small>{turn.reply}</small>}</span>}
            </button>;
          })}
          {expanded && !earlier && !turns.length && <small>{msg("No questions yet")}</small>}
        </div>
      </div>
      {!expanded && hovered && <div className="turn-tip turn-copy" role="tooltip" id={tipId}
        style={preview.y > (nav.current?.clientHeight ?? 0) / 2 ? { bottom: nav.current!.clientHeight - preview.y - 16 } : { top: preview.y }}>
        <strong>{hovered.prompt || msg("Image message")}</strong>{hovered.reply && <small>{hovered.reply}</small>}
      </div>}
    </nav>
  );
}

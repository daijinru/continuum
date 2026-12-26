import React, { useCallback, useState, useRef, useLayoutEffect } from "react";
import type { VirtuosoHandle } from "react-virtuoso";
import { msg } from "./i18n.ts";
export type HeaderProps = {
  more: boolean;
  offline: boolean;
  earlier: () => void;
};
export function Header({ context }: { context: HeaderProps }) {
  return (
    <div className="chat-column chat-history-head">
      {context.more && (
        <button onClick={context.earlier}>{msg("Earlier messages")}</button>
      )}
      {context.offline && (
        <p role="status">{msg("Connection lost. Reconnecting…")}</p>
      )}
    </div>
  );
}
const components = {
  Header,
  Footer: () => <div className="chat-history-foot" />,
};
const atBottomThreshold = 65;
// Virtuoso briefly hides rows while measuring a newly positioned list.
export function focusMessage(el: HTMLElement, done: () => void) {
  let frame: number;
  const focus = () => {
    if (getComputedStyle(el).visibility === "hidden") {
      frame = requestAnimationFrame(focus);
      return;
    }
    el.focus({ preventScroll: true });
    done();
  };
  frame = requestAnimationFrame(focus);
  return () => cancelAnimationFrame(frame);
}

export function useHistoryViewport(
  list: React.RefObject<VirtuosoHandle | null>,
  firstIndex: number,
  { more, offline, earlier }: HeaderProps,
) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const bindScroller = useCallback((el: HTMLElement | Window | null) => {
    setScroller(el instanceof HTMLElement ? el : null);
  }, []);
  const anchor = useRef<{ id: string; index: number; top: number } | null>(
    null,
  );
  const bottomFrame = useRef(0);
  const clearAnchor = () => {
    anchor.current = null;
    cancelAnimationFrame(bottomFrame.current);
  };
  useLayoutEffect(
    () => () => cancelAnimationFrame(bottomFrame.current),
    [scroller],
  );
  const keepBottom = () => {
    // Swapping an expanded row for the last page can temporarily shrink the
    // scroll range. Only restore an exact jump to the end, never a nearby row.
    if (!scroller || anchor.current) return;
    const top = scroller.scrollTop;
    if (top <= 0 || scroller.scrollHeight - scroller.clientHeight - top > 1)
      return;
    cancelAnimationFrame(bottomFrame.current);
    bottomFrame.current = requestAnimationFrame(() => {
      if (!anchor.current && scroller.scrollTop < top - 1)
        scroller.scrollTop = scroller.scrollHeight;
    });
  };
  const prepend = () => {
    if (scroller) {
      const top = scroller.getBoundingClientRect().top;
      const message = [
        ...scroller.querySelectorAll<HTMLElement>(
          ".chat-message, .chat-approvals, .bot-turn",
        ),
      ].find((el) => el.getBoundingClientRect().bottom > top);
      const id =
        message?.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
      if (id && message)
        anchor.current = {
          id,
          index: firstIndex,
          top: message.getBoundingClientRect().top - top,
        };
    }
    earlier();
  };
  useLayoutEffect(() => {
    // Virtuoso accounts for prepended rows; also preserve the exact position
    // inside the row when a date divider or the history button disappears.
    const saved = anchor.current;
    if (!saved || !scroller) return;
    let frame = 0,
      stable = 0,
      attempts = 0;
    const settle = () => {
      if (anchor.current !== saved) return;
      const row = scroller.querySelector(
        `[data-message-id="${CSS.escape(saved.id)}"]`,
      );
      const message = row?.querySelector(
        ".chat-message, .chat-approvals, .bot-turn",
      );
      if (message) {
        const delta =
          message.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          saved.top;
        if (Math.abs(delta) > 1) {
          scroller.scrollTop += delta;
          stable = 0;
        } else stable++;
      }
      // With very different row heights the estimated prepend can push
      // the first turn completely outside the rendered range.
      else if (attempts % 5 === 3) {
        list.current?.scrollToIndex({
          index: saved.index - firstIndex,
          align: "start",
        });
      }
      if (stable < 5 && ++attempts < 30) frame = requestAnimationFrame(settle);
      else clearAnchor();
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [firstIndex, more, scroller, list]);
  return {
    scroller,
    clearAnchor,
    viewport: {
      scrollerRef: bindScroller,
      rangeChanged: keepBottom,
      onWheel: clearAnchor,
      onTouchStart: clearAnchor,
      onPointerDown: clearAnchor,
      onKeyDown: clearAnchor,
      firstItemIndex: firstIndex,
      // Virtuoso also reports true while scrollToIndex restores an older
      // row. Check the actual gap before following an incoming message.
      followOutput: (atBottom: boolean) =>
        atBottom &&
        scroller !== null &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <=
          atBottomThreshold,
      atBottomThreshold,
      defaultItemHeight: 108,
      // Measure before paint so anchor restoration and jumps to the bottom
      // use the updated heights of prepended or expanded rows.
      skipAnimationFrameInResizeObserver: true,
      increaseViewportBy: 360,
      components,
      context: { more, offline, earlier: prepend },
    },
  };
}

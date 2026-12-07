import React, { useLayoutEffect, useRef, useState } from "react";
import { List } from "lucide-react";
import { msg, type Message } from "./i18n.ts";

export type SettingsSection = [title: Message, content: React.ReactNode, boundary?: "end-group"];

export function SettingsLayout({ sections }: { sections: SettingsSection[] }) {
  const content = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  useLayoutEffect(() => {
    const panels = Array.from(content.current!.children);
    const update = () => {
      // The same inset positions a jump and determines when a new section is current.
      const header = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      const inset = header + parseFloat(getComputedStyle(panels[0]).scrollMarginTop) + 1;
      const next = panels.findLastIndex(panel => panel.getBoundingClientRect().top <= inset);
      setCurrent(Math.max(0, next));
    };
    const observer = new ResizeObserver(update);
    panels.forEach(panel => observer.observe(panel));
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [sections.length]);

  const jump = (index: number) => {
    const panel = content.current!.children[index] as HTMLElement;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  };

  return (
    <div className="settings-layout">
      <nav className="settings-directory" aria-label={msg("Settings sections")}>
        <div className="settings-directory-title"><List size={16} aria-hidden="true" />{msg("Settings sections")}</div>
        <div className="settings-directory-list">
          {sections.map(([title, , boundary], index) => (
            <button type="button" key={title} data-boundary={boundary} aria-current={current === index ? "location" : undefined}
              onClick={() => jump(index)}>{msg(title)}</button>
          ))}
        </div>
        <select aria-label={msg("Settings sections")} value={current} onChange={event => jump(Number(event.target.value))}>
          {sections.map(([title], index) => <option key={title} value={index}>{msg(title)}</option>)}
        </select>
      </nav>
      <div className="settings-sections" ref={content}>
        {sections.map(([title, panel, boundary]) => (
          <div className="settings-section" key={title} data-boundary={boundary} tabIndex={-1} role="group" aria-label={msg(title)}>{panel}</div>
        ))}
      </div>
    </div>
  );
}

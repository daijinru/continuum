import React, { useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen, CalendarClock, ChartNoAxesColumn, FileText, FolderOpen,
  Keyboard, List, Monitor, Plug, Server, Terminal,
} from "lucide-react";
import { msg, type Message } from "./i18n.ts";

const sectionIcons = {
  "Authorized projects": FolderOpen,
  Connectors: Plug,
  "Bot library": BookOpen,
  "Runs and briefings": CalendarClock,
  "Main chat memory": BookOpen,
  Appearance: Monitor,
  "Send shortcut": Keyboard,
  "Token usage": ChartNoAxesColumn,
  "Executor connections": Terminal,
  "Local service": Server,
  "Main chat log": FileText,
} satisfies Partial<Record<Message, typeof List>>;

export type SettingsSection = [title: keyof typeof sectionIcons, content: React.ReactNode];
export type SettingsGroup = [label: Message, sections: SettingsSection[]];

export function SettingsLayout({ groups }: { groups: SettingsGroup[] }) {
  const sections = groups.flatMap(([label, items]) => items.map(([title, panel], index) => ({
    title, panel, groupStart: index === 0 ? label : undefined,
  })));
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

  const jump = (title: string) => {
    const index = sections.findIndex(section => section.title === title);
    const panel = content.current!.children[index] as HTMLElement;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  };

  return (
    <div className="settings-layout">
      <nav className="settings-directory" aria-label={msg("Settings sections")}>
        <div className="settings-directory-title"><List size={16} aria-hidden="true" />{msg("Settings sections")}</div>
        <div className="settings-directory-list">
          {groups.map(([label, items]) => (
            <div className="settings-directory-group" role="group" aria-label={msg(label)} key={label}>
              <span className="settings-group-label">{msg(label)}</span>
              {items.map(([title]) => {
                const Icon = sectionIcons[title];
                return (
                  <button type="button" key={title} aria-current={sections[current]?.title === title ? "location" : undefined}
                    onClick={() => jump(title)}>
                    <Icon size={15} aria-hidden="true" />{msg(title)}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <select aria-label={msg("Settings sections")} value={sections[current]?.title} onChange={event => jump(event.target.value)}>
          {groups.map(([label, items]) => (
            <optgroup label={msg(label)} key={label}>
              {items.map(([title]) => <option key={title} value={title}>{msg(title)}</option>)}
            </optgroup>
          ))}
        </select>
      </nav>
      <div className="settings-sections" ref={content}>
        {sections.map(({ title, panel, groupStart }) => (
          <div className="settings-section" key={title} data-group-start={groupStart ? true : undefined} tabIndex={-1} role="group" aria-label={msg(title)}>
            {groupStart && <div className="settings-group-label">{msg(groupStart)}</div>}
            {panel}
          </div>
        ))}
      </div>
    </div>
  );
}

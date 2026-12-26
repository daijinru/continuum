import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Bot, Folder, X } from "lucide-react";
import { mayRequestProjectDefault } from "../../../packages/contracts/src/chat-project.ts";
import type { useSendShortcut } from "./SendShortcut.tsx";
import { msg } from "./i18n.ts";

export type ChatProject = { id: string; name: string; path: string; enabled: number };
type Props = {
  editor: React.RefObject<HTMLTextAreaElement | null>;
  text: string;
  onChange: (text: string) => void;
  onPaste: React.ClipboardEventHandler<HTMLTextAreaElement>;
  bots?: {id:string;name:string}[];
  projects: ChatProject[];
  selection: ChatProject | null;
  onSelect: (project: ChatProject | null) => void;
  continuing: boolean;
  disabled: boolean;
  shortcut: ReturnType<typeof useSendShortcut>;
};

const searchable = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_-]+/gu, "");

export function ProjectEntry({editor,text,onChange,onPaste,projects,bots=[],selection,onSelect,continuing,disabled,shortcut}: Props) {
  const [candidate, setMention] = useState<{start:number; end:number; query:string} | null>(null);
  const [active,setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // A pasted team assignment can arrive before the Bot list. Resolve a
  // complete name as soon as settings arrive, before blur can move the
  // confirmation checkbox between pointerdown and pointerup.
  const atStep = candidate && (!candidate.start ||
    /\n(?:\+|->|→)[ \t]+$/u.test(text.slice(0,candidate.start)));
  const mention = candidate && atStep &&
    bots.some(bot=>candidate.query.startsWith(bot.name+" ")) ? null : candidate;
  const choices = mention ? [
    ...(atStep ? bots.filter(bot=>searchable(bot.name).includes(searchable(mention.query))) : []),
    ...projects.filter(p => p.enabled && [p.name,p.path].some(value => searchable(value).includes(searchable(mention.query))))
  ] : [];
  const index = Math.min(active, choices.length - 1);
  useEffect(() => {
    if (mention) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
  }, [index, mention]);

  // Restore the caret as React commits this edit. Waiting until the next frame
  // can overwrite a new selection or put fast typing before the previous input.
  const pendingRange = useRef<{ value: string; start: number; end: number } | null>(null);
  function insert(value: string, start: number, end = start) {
    pendingRange.current = { value, start, end };
    onChange(value);
  }
  useLayoutEffect(() => {
    const range = pendingRange.current;
    if (!range) return;
    pendingRange.current = null;
    const input = editor.current;
    if (input?.value !== range.value) return;
    input.focus();
    input.setSelectionRange(range.start, range.end);
  });

  function findMention(input: HTMLTextAreaElement) {
    const end = input.selectionStart;
    const match = /(?:^|[\s，。；：、（(]|(?<=[\p{Script=Han}]))@([^@\n，。；：、]*)$/u.exec(input.value.slice(0,end));
    if (!match || end !== input.selectionEnd) return setMention(null);
    setMention({start:end-match[1].length-1,end,query:match[1]});
    setActive(0);
  }
  function choose(project: {id:string;name:string}) {
    if (!mention) return;
    const before = text.slice(0,mention.start), after = text.slice(mention.end);
    const folder=projects.find(p=>p===project);
    const prefix=folder ? before : before+"@"+project.name+" ";
    insert(prefix + after, prefix.length);
    if(folder) onSelect(folder);
    setMention(null);
  }
  function addStep(prefix:string) {
    const next=text.trimEnd()+"\n"+prefix+" @";
    if(next.length>4000)return;
    insert(next, next.length);
    setActive(0);
    setMention({start:next.length-1,end:next.length,query:""});
  }
  const daily = /^@\S+ \/daily\b/i.test(text);
  function scheduleDaily() {
    const start = text.indexOf(" ") + 1;
    const next = text.slice(0,start)+"/daily 09:00 "+text.slice(start);
    if (next.length>4000) return;
    insert(next, start + 7, start + 12);
  }
  const sendsToProject = selection && !mayRequestProjectDefault(text);
  const label = sendsToProject ? msg(continuing ? "Continue in this project" : "Start in this project") : msg("Send");
  return <div className="project-entry">
    {!mention && bots.some(b=>text.startsWith("@"+b.name+" ")) && <div className="bot-steps">
      {daily ? <small>{msg("Daily at the local time shown. Edit the time in the message.")}</small> : <>
      {!text.includes("\n") && <button type="button" onClick={scheduleDaily}>{msg("Schedule daily")}</button>}
      <button type="button" onClick={()=>addStep("+")}>+ {msg("Parallel task")}</button>
      <button type="button" onClick={()=>addStep("→")}>→ {msg("Next step")}</button>
      {selection && <small>{msg("Independent read-only steps can run together. Writes run separately.")}</small>}
      </>}
    </div>}
    {selection && <div className="selected-project" title={selection.path}>
      <Folder size={14}/><span>{selection.name}</span>
      <button type="button" aria-label={msg("Remove project")} onClick={() => {onSelect(null); editor.current?.focus();}}><X size={14}/></button>
    </div>}
    {mention && <div className="project-menu" ref={list} id="composer-projects" role="listbox" aria-label={msg("Authorized projects")}>
      {choices.map((project,i) => <button key={project.id} id={"project-option-"+project.id} type="button" role="option"
        aria-selected={i === index} tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => choose(project)}>
        {"path" in project ? <Folder size={16}/> : <Bot size={16}/>}<span><strong>{project.name}</strong><small>{"path" in project ? String(project.path) : "Bot"}</small></span>
      </button>)}
      {!choices.length && <small role="status">{msg("No matching enabled projects")}</small>}
    </div>}
    <div className="compose-entry">
      <textarea aria-label={msg("Message main chat")} name="message" ref={editor} value={text} onPaste={onPaste}
        aria-autocomplete="list" aria-controls={mention ? "composer-projects" : undefined}
        aria-activedescendant={mention && choices[index] ? "project-option-"+choices[index].id : undefined}
        onBlur={e => { if (!list.current?.contains(e.relatedTarget)) setMention(null); }}
        onClick={e => findMention(e.currentTarget)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (mention && ["ArrowDown","ArrowUp","Escape","Enter"].includes(e.key)) {
            e.preventDefault();
            if (e.key === "Escape") setMention(null);
            else if (e.key === "Enter") { if (choices[index]) choose(choices[index]); }
            else if (choices.length) setActive((index + choices.length + (e.key === "ArrowDown" ? 1 : -1)) % choices.length);
            return;
          }
          shortcut.onKeyDown(e, disabled);
        }}
        onKeyUp={e => { if (["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) findMention(e.currentTarget); }}
        onChange={e => { onChange(e.target.value); findMention(e.currentTarget); }}
        maxLength={4000} rows={1} placeholder={msg("Give an assignment, @ a project, or paste an image…")}/>
      <button className={"send-btn" + (selection ? " with-project" : "")} aria-label={label}
        title={selection ? label : shortcut.title} disabled={disabled}>
        {selection ? <>
          <span className="project-send-label">{label}</span>
          <span className="project-send-short">{sendsToProject ? msg(continuing ? "Continue" : "Start") : msg("Send")}</span>
        </> : <ArrowUp size={18}/>}
      </button>
    </div>
  </div>;
}

import { ReviewDialog, ReviewProgress } from "./PrivateReview.tsx";
import { ChatDetails } from "./ChatDetails.tsx";
import { defaultAccess } from "../../../packages/contracts/src/bots.ts";
import { BotConnectors } from "./BotConnectors.tsx";
import { BotAccessSettings } from "./BotAccess.tsx";
import { BotSkills, checkedSkills } from "./BotSkills.tsx";
import React, { useEffect, useRef, useState } from "react";
import { GroupEditor } from "./GroupChat.tsx";
import type { Group } from "../../../packages/contracts/src/groups.ts";
import { BotConversations } from "./BotConversations.tsx";
import { MessageBookmarks } from "./MessageBookmarks.tsx";
import { ChatDrafts, draftKey, saveDraft } from "./ChatDrafts.tsx";
import { LearnedMark } from "./BotLearning.tsx";
import { BotActions, DailyLimits } from "./BotSettings.tsx";
import {
  UsersRound, Plus, Search, Pin, MailOpen, WandSparkles, Infinity as MainIcon,
  ArrowUp,
  ArrowUpRight,
  FileText,
  FolderOpen,
  ListChecks,
  Settings2,
  Terminal,
  Check,
  ChevronDown,
  LayoutTemplate,
  Info,
} from "lucide-react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { useHistoryViewport } from "./HistoryViewport.tsx";
import { useSendShortcut } from "./SendShortcut.tsx";
import { DraftLink } from "./QuotePreview.tsx";
import { MessageActions, MissingMessage, RequestText } from "./MessageLink.tsx";
import { ChatReply, useReplyTarget } from "./UnreadReply.tsx";
import { useHistory } from "./useHistory.ts";
import {
  api,
  Action,
  useApp,
  useData,
  dt,
  Form,
  Modal,
  field,
  Status,
  Badge,
} from "./lib.tsx";
import { avatars } from "../../../packages/contracts/src/bot-avatars.ts";
import {
  type Bot,
  type BotDetail,
} from "../../../packages/contracts/src/bots.ts";
import { msg } from "./i18n.ts";
import { BotFolders } from "./BotFolders.tsx";
import { Markdown } from "./Markdown.tsx";

const provider = (id: string) => (id === "claude" ? "Claude Code" : "Codex");

export function NewBot({close}: {close: () => void}) {
  const {data,error}=useData<{provider:string}>("/main-bot");
  return data ? <Editor close={close} initial={data.provider}/> :
    <Modal title={msg("New Bot")} close={close}><Status error={error}/></Modal>;
}

function Editor({ bot, close, initial }: { bot?: BotDetail; close: () => void; initial?: string }) {
  const templates = [
    { name: "", role: "", provider: initial ?? "codex", avatar: avatars[0] },
    {
      name: msg("Developer"),
      role: msg(
        "Implement changes, run relevant tests and report what changed.",
      ),
      provider: "codex",
      avatar: avatars[1],
    },
    {
      name: msg("Reviewer"),
      role: msg(
        "Review changes for correctness and regressions. Report findings with file locations before making edits.",
      ),
      provider: "claude",
      avatar: avatars[2],
    },
    {
      name: msg("Librarian"),
      role: msg(
        "Organize notes, link related topics and keep references to the original sources.",
      ),
      provider: "claude",
      avatar: avatars[3],
    },
    {
      name: msg("Writer"),
      role: msg(
        "Turn source material into clear documentation. Highlight uncertain details.",
      ),
      provider: "claude",
      avatar: avatars[4],
    },
    {
      name: msg("Product"),
      role: msg(
        "Clarify requirements and propose user flows and acceptance criteria.",
      ),
      provider: "claude",
      avatar: avatars[5],
    },
    {
      name: msg("Diagnostics"),
      role: msg(
        "Analyze logs, build a timeline and distinguish observations from hypotheses.",
      ),
      provider: "claude",
      avatar: avatars[6],
    },
    {
      name: msg("Secretary"),
      role: msg(
        "Summarize progress, decisions and outstanding tasks from supplied materials.",
      ),
      provider: "claude",
      avatar: avatars[7],
    },
    {
      name: msg("Architect"),
      role: msg(
        "Map dependencies and explain design alternatives and trade-offs across projects.",
      ),
      provider: "claude",
      avatar: avatars[8],
    },
  ];
  const [extensions,setExtensions]=useState(bot?.extensions??[]);
  const [connectors,setConnectors]=useState(bot?.connectors??null);
  const [capabilityRevision]=useState(bot?.capabilityRevision??0);
  const [access,setAccess]=useState(bot?.access??defaultAccess);
  const [skills,setSkills]=useState(bot?.skills??[]);
  const [folders, setFolders] = useState(bot?.folders ?? []);
  const [index, choose] = useState(0);
  const [drafts, setDrafts] = useState<
    Record<number, (typeof templates)[number]>
  >({});
  const draft = drafts[index] ?? bot ?? templates[index];
  function change(part: Partial<typeof draft>) {
    const { name, role, provider, avatar } = { ...draft, ...part };
    setDrafts({ ...drafts, [index]: { name, role, provider, avatar } });
  }
  const writable = folders.filter((f) => f.writable).length;
  const folderSummary = !folders.length
    ? msg("Separate folder")
    : folders.length === 1
      ? (folders[0].path.split("/").filter(Boolean).at(-1) || "/") +
        " · " +
        msg(folders[0].writable ? "Read and write" : "Read only")
      : msg("{0} folders · {1} writable", folders.length, writable);
  const resetsContext =
    bot &&
    (draft.provider !== bot.provider ||
      JSON.stringify(extensions) !== JSON.stringify(bot.extensions ?? []) ||
      JSON.stringify(connectors) !== JSON.stringify(bot.connectors ?? null) ||
      JSON.stringify(access) !== JSON.stringify(bot.access ?? defaultAccess) ||
      JSON.stringify(skills) !== JSON.stringify(bot.skills ?? []) ||
      folders.length !== bot.folders.length ||
      folders.some(
        (f, i) =>
          f.path !== bot.folders[i].path ||
          f.writable !== bot.folders[i].writable,
      ));
  function reveal(event: React.ToggleEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open)
      event.currentTarget.scrollIntoView({ block: "nearest" });
  }
  return (
    <Modal
      className="bot-dialog bot-editor"
      headerAction={
        !bot && (
          <label className="bot-template" title={msg("Role template")}>
            <LayoutTemplate size={16} aria-hidden="true" />
            <select
              aria-label={msg("Role template")}
              value={index}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {templates.map((t, i) => (
                <option key={i} value={i}>
                  {t.name || msg("Start from scratch")}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </label>
        )
      }
      title={msg(bot ? "Edit Bot" : "New Bot")}
      close={close}
    >
      <Form
        onSubmit={async (f) => {
          const body = {
            ...Object.fromEntries(f),
            skills: checkedSkills(skills), access, connectors, extensions, capabilityRevision,
            role: draft.role.trim() || msg("Help with the current request and ask when something is unclear."),
            folders,
            automatic: f.has("automatic"),
            noteVersion: bot?.noteVersion,
            privateStarter: field(f,"privateStarter") === (bot?.privateStarter ?? "") ? undefined : field(f,"privateStarter"),
            follow: f.has("follow"),
            contextual: f.has("contextual"),
            topics: field(f,"topics").split(/[,，\n]/).map(t=>t.trim()).filter(Boolean),
            dailyRuns: Number(f.get("dailyRuns")),
            dailyTokens: Number(f.get("dailyTokens")),
          };
          const id = await api(
            bot ? "/bots/" + bot.id : "/bots",
            body,
            bot ? "PATCH" : "POST",
          );
          close();
          location.hash = "bots/" + id;
        }}
      >
        <div className="bot-fields">
          {!bot && !index && !draft.name && !draft.role && (
            <a className="creator-shortcut" href="#bot-creator" onClick={close}>
              <WandSparkles size={15} />{msg("Describe the job to Bot Creator")}
            </a>
          )}
          <section className="bot-profile">
            <div className="bot-identity">
              <label className="bot-avatar-picker" title={msg("Bot avatar")}>
                <select
                  aria-label={msg("Bot avatar")}
                  name="avatar"
                  value={draft.avatar}
                  onChange={(e) =>
                    change({ avatar: avatars[e.target.selectedIndex] })
                  }
                >
                  {avatars.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </label>
              <label>
                {msg("Bot name")}
                <input
                  autoFocus
                  required
                  name="name"
                  placeholder={msg("Name your Bot")}
                  maxLength={32}
                  pattern="[\p{L}\p{N}_\-]+"
                  title={msg("Use letters, numbers, hyphens or underscores.")}
                  value={draft.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </label>
            </div>
            <label>
              {msg("Responsibilities")}
              <textarea
                name="role"
                maxLength={1000}
                rows={2}
                placeholder={msg("Optional. Leave blank for a general assistant.")}
                value={draft.role}
                onChange={(e) => change({ role: e.target.value })}
              />
            </label>
            <div
              className="bot-executor"
              role="radiogroup"
              aria-label={msg("Executor")}
            >
              <span>{msg("Executor")}</span>
              <div>
                {["codex", "claude"].map((id) => (
                  <label key={id}>
                    <input
                      type="radio"
                      name="provider"
                      value={id}
                      checked={draft.provider === id}
                      onChange={() => change({ provider: id })}
                    />
                    {draft.provider === id && (
                      <Check size={15} aria-hidden="true" />
                    )}
                    {provider(id)}
                  </label>
                ))}
              </div>
            </div>
            {draft.provider === "claude" && (
              <small className="bot-tool-note">
                {msg("Claude Code uses file tools only.")}
              </small>
            )}
          </section>
          <BotSkills botId={bot?.id} value={skills} change={setSkills} />
          <BotAccessSettings provider={draft.provider} value={access} change={setAccess} extensions={extensions} setExtensions={setExtensions} />
          <BotConnectors id={bot?.id} value={connectors} change={setConnectors} />
          <details className="bot-options" onToggle={reveal}>
            <summary>
              <FolderOpen size={17} aria-hidden="true" />
              <span>{msg("Working folders")}</span>
              <small title={folders[0]?.path}>{folderSummary}</small>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <BotFolders
              folders={folders}
              change={setFolders}
              claude={draft.provider === "claude"}
            />
          </details>
          <details className="bot-options" onToggle={reveal}>
            <summary>
              <Settings2 size={17} aria-hidden="true" />
              <span>{msg("Advanced settings")}</span>
              <small>{msg("Routing, memory and limits")}</small>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="bot-extra">
              <label className="bot-auto">
                <input
                  type="checkbox"
                  name="automatic"
                  defaultChecked={bot?.automatic}
                />
                {msg("Let main chat assign matching work and form teams automatically")}
              </label>
              <label>
                {msg("Volunteer for group keywords")}
                <input name="topics" defaultValue={bot?.topics?.join(", ")} placeholder={msg("Leave blank to disable")} />
              </label>
              <label className="check">
                <input type="checkbox" name="follow" defaultChecked={bot?.follow} />
                {msg("Follow up when asked to continue in the same group topic")}
              </label>
              <small>{msg("Read-only work. Up to 12 comma-separated keywords, 2–48 characters each. Mentions take priority.")}</small>
              <label className="check">
                <input type="checkbox" name="contextual" defaultChecked={bot?.contextual} />
                {msg("Volunteer based on role and group context")}
              </label>
              <small>{msg("Main Bot can assess the current message, two recent turns and the shared task record. Uses model quota. Only one volunteer can start a read-only task.")}</small>
              <label>
                {msg("Bot memory")}
                <textarea
                  name="memory"
                  rows={4}
                  maxLength={4000}
                  placeholder={msg(
                    "Working preferences for this Bot. Leave out passwords and keys.",
                  )}
                  defaultValue={bot?.memory}
                />
              </label>
              <small>{msg("Existing Bot memory is shared across private chats, groups and assignments. Accepted assignments keep their copy.")}</small>
              <label>
                {msg("Private chat example")}
                <textarea name="privateStarter" rows={3} maxLength={1000} defaultValue={bot?.privateStarter}/>
              </label>
              <small>{msg("Offer this task in empty private chats. Clear it to remove the suggestion. It is never sent automatically.")}</small>
              <label>
                {msg("Private Bot notes")}
                <textarea name="privateNote" rows={3} maxLength={4000} defaultValue={bot?.privateNote} />
              </label>
              <small>{msg("Used in all private topics of this Bot. Clear and save to remove. Editing either note starts fresh private sessions.")}</small>
              <small>{msg("For this topic only, use Task record. Manage personal and project preferences in Settings. Keep secrets out of notes.")}</small>
              <DailyLimits bot={bot} />
            </div>
          </details>
        </div>
        {resetsContext && (
          <div className="bot-context-note" role="status">
            <Info size={16} aria-hidden="true" />
            {msg(
              "Your next message will start a fresh CLI session. Chat history stays available.",
            )}
          </div>
        )}
        <BotActions close={close} create={!bot} />
      </Form>
    </Modal>
  );
}

const pinsKey = "continuum.pinned-chats";
function readPins() {
  const ids = localStorage.getItem(pinsKey);
  return new Set(ids ? ids.split(",") : []);
}

function useChatPins() {
  const [pins, setPins] = useState(readPins);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === pinsKey || event.key === null) setPins(readPins());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function togglePin(id: string) {
    const next = readPins();
    if (next.has(id)) next.delete(id);
    else next.add(id);
    if (next.size) localStorage.setItem(pinsKey, [...next].join(","));
    else localStorage.removeItem(pinsKey);
    setPins(next);
  }
  return { pins, togglePin };
}

export function BotNavigation({ current, main, creator, close }: { current?: string; main:boolean; creator:boolean; close: () => void }) {
  const { data, error } = useData<Bot[]>("/bots");
  const [editing, set] = useState(false);
  const groups=useData<Group[]>("/groups");
  const [creatingGroup,createGroup]=useState(false);
  const [search, find] = useState<string>();
  const [unreadOnly, filterUnread] = useState(false);
  const query=search?.trim().toLowerCase() || "";
  const { pins, togglePin } = useChatPins();
  const entries = [...(data ?? []), ...(groups.data ?? [])]
    .filter(b => !unreadOnly || b.unread)
    .filter(b => [b.name, b.recentTitle, b.unread?.title].some(s => s?.toLowerCase().includes(query)))
    .sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id))
      || (b.recentAt || "").localeCompare(a.recentAt || ""));
  return (
    <>
      <nav className="main-link">
        <a href="#chat" aria-current={main?"page":undefined}><MainIcon size={21}/>{msg("Main chat")}<Pin size={13}/></a>
        <a href="#bot-creator" aria-current={creator?"page":undefined} onClick={close}>
          <WandSparkles size={20} />{msg("Bot Creator")}<Pin size={13}/>
        </a>
      </nav>
      <MessageBookmarks onSelect={() => { find(undefined); close(); }} />
      <ChatDrafts onSelect={() => { find(undefined); close(); }} />
      <div className="workspace-tag bot-label">
        <span>{msg("Recent chats")}</span>
        <button aria-pressed={unreadOnly} aria-label={msg("Unread only")} title={msg("Unread only")}
          onClick={() => filterUnread(!unreadOnly)}><MailOpen size={15}/></button>
        <button aria-label={msg("Search chats")} aria-expanded={search!==undefined}
          onClick={()=>find(search===undefined?"":undefined)}><Search size={16}/></button>
        <button onClick={()=>createGroup(true)} aria-label={msg("New group")} title={msg("New group")}><UsersRound size={16}/></button>
        <button onClick={() => set(true)} aria-label={msg("New Bot")} title={msg("New Bot")}><Plus size={16}/></button>
      </div>
      {search!==undefined&&<input autoFocus type="search" className="bot-search" aria-label={msg("Search chats")}
        placeholder={msg("Search chats")} value={search} onChange={e=>find(e.target.value)}
        onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();find(undefined)}}}/>}
      <nav className="bot-links" aria-label="Bots">
        {entries.map(bot => {
          const group = "members" in bot;
          const unread = bot.unread;
          const base = (group ? "#groups/" : "#bots/") + bot.id;
          const pinned = pins.has(bot.id);
          const action = msg(pinned ? "Unpin {0}" : "Pin {0}", bot.name);
          return (
            <div key={bot.id} className="recent-chat">
              <a href={unread ? base + "/" + unread.thread + "/reply-" + unread.seq + (unread.mark ? "/mark-" + unread.mark : "") : base}
                aria-label={bot.name} aria-description={unread && msg("Unread reply")}
                onClick={() => find(undefined)} aria-current={current === bot.id ? "page" : undefined}>
                <span aria-hidden="true" className={unread ? "chat-unread" : undefined}>
                  {group ? <UsersRound size={18}/> : bot.avatar}
                </span>
                <span>
                  <strong>{bot.name}</strong>
                  <small>{(unread?.title ?? bot.recentTitle) || (group ? msg("{0} members", bot.members.length) : provider(bot.provider))}</small>
                </span>
              </a>
              <button type="button" className="chat-pin" data-pinned={pinned}
                aria-label={action} title={action} onClick={() => togglePin(bot.id)}>
                <Pin size={14} fill={pinned ? "currentColor" : "none"} aria-hidden="true"/>
              </button>
            </div>
          );
        })}
        {(error || groups.error) && <small role="status">{error || groups.error}</small>}
        {(query || unreadOnly) && !entries.length && data && groups.data && (
          <small role="status">{msg(query ? "No matching chats" : "No unread replies")}</small>
        )}
      </nav>
      {creatingGroup && <GroupEditor close={()=>{createGroup(false);find(undefined)}}/>}
      {editing && <NewBot close={()=>{set(false);find(undefined)}}/>}
    </>
  );
}

export function BotChat({
  id,
  conversationId,
}: {
  id: string;
  conversationId?: string;
}) {
  const { revision } = useApp();
  const { bot, error, rows, firstIndex, more, offline, loadEarlier, refresh } =
    useHistory<BotDetail["messages"][number]>(
      "/bots/" +
        id +
        (conversationId
          ? "?conversationId=" + encodeURIComponent(conversationId)
          : ""),
    );
  const list = useRef<VirtuosoHandle>(null);
  const shortcut = useSendShortcut("bot");
  const target = useReplyTarget(rows, more, loadEarlier);
  const { viewport, latest } = useHistoryViewport(list, firstIndex, {
    more,
    offline,
    earlier: loadEarlier,
  }, rows.at(-1));
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current !== revision) refresh.current();
    seen.current = revision;
  }, [revision, refresh]);
  const [editing, set] = useState(false);
  const [draft, setDraft] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const current = bot?.conversation;
  const chatId = current?.id;
  useEffect(() => {
    if (!chatId) return;
    setDraft(sessionStorage.getItem(draftKey("bot", chatId)) || "");
    if (!conversationId && location.hash === "#bots/" + id)
      history.replaceState(null, "", "#bots/" + id + "/" + chatId);
  }, [chatId, conversationId, id]);
  function write(value: string) {
    setDraft(value);
    if (chatId) saveDraft(draftKey("bot", chatId), value);
  }
  const pending = useRef({ key: crypto.randomUUID(), text: "" });
  const composer = useRef<HTMLTextAreaElement>(null);
  const last = rows.at(-1);
  const queued = rows.some((row) => ["queued", "dispatching", "reviewing", "steering", "claude_queued", "claude_received"].includes(row.status));
  // A queued turn may fail before it creates a run or a live event.
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => refresh.current(), 2500);
    return () => clearInterval(timer);
  }, [queued, refresh]);
  if (!bot)
    return (
      <>
        <Status error={error} />
        {error && conversationId && (
          <a href={"#bots/" + id}>{msg("Back to Bot")}</a>
        )}
      </>
    );
  const messageRoute = "bots/" + id + "/" + bot.conversation.id;
  const suggestions = bot.privateStarter
    ? [[msg("Try the saved example"), bot.privateStarter]]
    : bot.folders.length
    ? [
        [
          msg("Explore the folders"),
          msg(
            "Read the top-level documentation in each working folder. Explain how they fit together and cite the files. Do not edit anything.",
          ),
        ],
        [
          msg("Check the documentation"),
          msg(
            "Compare the documentation with the files in these folders. List missing or outdated instructions with evidence. Do not edit anything.",
          ),
        ],
      ]
    : [
        [
          msg("Plan a first task"),
          msg(
            "Based on your role, suggest a small first task. List the inputs you need and the expected result.",
          ),
        ],
        [
          msg("Summarize my notes"),
          msg(
            "Summarize the notes below into decisions, open questions and next steps.",
          ) + "\n",
        ],
      ];
  return (
    <><section className="bot-chat">
      <BotConversations
        bot={bot}
        hasMessages={!!last}
        onEdit={() => set(true)}
      />
      {!target.position ? (
        <Status error={error} />
      ) : target.missing ? <MissingMessage /> : !last ? (
        <div className="bot-log" role="log">
          <div className="bot-intro">
            <div aria-hidden="true" className="bot-portrait">
              {bot.avatar}
            </div>
            <h1>{bot.name}</h1>
            <p>{bot.role}</p>
            {!!bot.folders.length && (
              <ul className="bot-scope">
                {bot.folders.map(({ path, writable }, i) => (
                  <li key={path}>
                    <FolderOpen size={15} aria-hidden="true" />
                    <span>{path}</span>
                    <small>
                      {i === 0 && msg("Primary folder") + " · "}
                      {bot.provider==="claude"&&bot.access?.claudeFiles===false?msg("No file tools"):
                        msg(writable&&!bot.access?.readOnly ? "Read and write" : "Read only")}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            <div className={bot.privateStarter ? "bot-starters bot-example" : "bot-starters"}>
              {suggestions.map(([title, text], index) => (
                <button
                  type="button"
                  key={title}
                  title={text}
                  disabled={current?.archived || !!draft}
                  onClick={() => {
                    write(text);
                    composer.current?.focus();
                  }}
                >
                  {index ? (
                    <FileText size={18} aria-hidden="true" />
                  ) : (
                    <ListChecks size={18} aria-hidden="true" />
                  )}
                  {bot.privateStarter ? <span>{title}<small>{text}</small></span> : title}
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
            <small>
              {msg("Pick a first task. Review the draft before sending.")}
            </small>
          </div>
        </div>
      ) : (
        <Virtuoso
          key={target.revision}
          ref={list}
          {...viewport}
          role="log"
          className="bot-log bot-history"
          data={rows}
          initialTopMostItemIndex={target.position}
          computeItemKey={(_, m) => m.id}
          itemContent={(_, m) => (
            <div data-message-id={m.id} tabIndex={-1} ref={el => target.focus(el, m.seq)}>
              <article className="bot-turn">
                {!m.notice && <div className="bot-user" tabIndex={-1}>
                  <small>
                    {m.routine === "schedule" ? msg("Scheduled run") : m.routine === "test" ? msg("Test run") : msg("You")} · {dt(m.created)}{" "}
                    <MessageActions route={messageRoute} row={m} part="question" text={m.content} />
                  </small>
                  <p className="bot-request"><RequestText text={m.content} /></p>
                  <LearnedMark bot={bot} message={m.id}/>
                </div>}
                <div className="bot-reply-head" tabIndex={-1}>
                  <span aria-hidden="true">{bot.avatar}</span>
                  <strong>{bot.name}</strong>
                  <small>{m.notice ? msg("Proactive update") + " · " + dt(m.created) : provider(m.provider)}</small>
                  {m.reply && <MessageActions route={messageRoute} row={m} part="reply" text={m.reply} />}
                  {m.run && <a href={"#run/" + m.run}>{msg("Run details")}</a>}
                </div>
                {m.review && <ReviewProgress bot={bot} turn={m}/>}
                {m.reply && <ChatReply scope="bot" turn={m}>{m.notice?<p className="update-text">{m.reply}</p>:<Markdown text={m.reply} />}</ChatReply>}
                {m.notice && !current?.archived && last?.id===m.id && bot.updates?.current?.thread===chatId &&
                  <button disabled={!!draft} onClick={()=>{write(msg("Please check the impact of this change."));composer.current?.focus();}}>{msg("Draft follow-up")}</button>}
                {m.review ? null : m.status === "steering" ? (
                  <small>{msg("Checking whether the current turn received this…")}</small>
                ) : m.status === "claude_queued" ? (
                  <small>{msg("Queued inside Claude Code · awaiting pickup")}</small>
                ) : m.status === "claude_received" ? (
                  <small>{msg("Claude Code received it · awaiting reply")}</small>
                ) : m.status === "claude_included" ? (
                  <small>{msg("Claude Code linked this to the current reply")}</small>
                ) : m.status === "claude_continued" ? (
                  <small>{msg("Claude Code answered in a subsequent turn of this session")}</small>
                ) : m.status === "claude_unlinked" ? (
                  <small role="status">{msg("Received by Claude Code. No matching reply confirmed. Check before resending.")}</small>
                ) : m.status === "steered" ? (
                  <small>{msg("Received by the running turn · no extra run")}</small>
                ) : m.status === "unconfirmed" ? (
                  <small role="status">{msg("Delivery unconfirmed. Check the reply before sending again.")}</small>
                ) : m.status === "rejected" ? (
                  <div className="row">
                    <small>{msg("The turn did not accept this supplement.")}</small>
                    {!current?.archived && <Action run={()=>api("/bots/"+id+"/messages/queue",{conversationId:chatId,key:m.id})}>
                      {msg("Queue for next turn")}
                    </Action>}
                  </div>
                ) : m.status === "queued" && !m.run ? (
                  <div className="row">
                    <small>{msg("Queued · will run in order as a separate turn")}</small>
                    <Action run={() => api("/bots/" + id + "/messages/withdraw", {
                      key: m.id, conversationId: chatId,
                    })}>{msg("Withdraw message")}</Action>
                  </div>
                ) : m.status === "withdrawn" ? (
                  <small>{msg("Withdrawn · never sent to the Bot")}</small>
                ) : (m.status !== "succeeded" || !m.reply) && (
                  <Badge value={m.status} />
                )}
              </article>
            </div>
          )}
        />
      )}
      {latest}
      {current?.archived ? (
        <div className="bot-archived">
          {msg("Archived")}
          <Action
            run={() =>
              api(
                "/bots/" + id + "/conversations",
                { action: "restore", id: chatId },
                "PATCH",
              )
            }
          >
            {msg("Restore")}
          </Action>
        </div>
      ) : (
        <Form
          onSubmit={async (f) => {
            const text = field(f, "text").trim();
            if (!text) return;
            if (pending.current.text !== text)
              pending.current = { key: crypto.randomUUID(), text };
            const run = field(f, "steer");
            await api("/bots/" + id + "/messages" + (run ? "/steer" : ""), {
              ...pending.current,
              ...(run && {run}),
              conversationId: chatId,
            });
            pending.current = { key: crypto.randomUUID(), text: "" };
            write("");
          }}
        >
          <div className="bot-compose">
            {bot.activeTurn && <div className="steer-turn">
              <small>{bot.provider==="claude"?msg("Claude Code can pick this up after tools finish or answer next in the same process. Send queues a separate run."):msg("Send queues a separate turn. A supplement cannot undo completed actions.")}</small>
              <button type="submit" name="steer" value={bot.activeTurn} disabled={!draft.trim()}>{msg(bot.provider==="claude"?"Add to running Claude Code":"Add to running turn")}</button>
            </div>}
            <DraftLink draft={draft} write={write} editor={composer} />
            <textarea
              ref={composer}
              name="text"
              value={draft}
              maxLength={4000}
              rows={2}
              aria-label={msg("Message {0}", bot.name)}
              placeholder={msg("Message {0}", bot.name)}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => shortcut.onKeyDown(e, !draft.trim())}
            />
            <div className="bot-compose-tools">
              <span>
                <Terminal size={14} aria-hidden="true" />
                {provider(bot.provider)}
              </span>
              <span>
                <FolderOpen size={14} aria-hidden="true" />
                {bot.folders.length
                  ? msg("{0} working folders", bot.folders.length)
                  : msg("Separate folder")}
              </span>
              <button type="button" onClick={()=>setReviewing(true)} aria-label={msg("Request a review")} title={msg("Request a review")}>
                <UsersRound size={16}/>
              </button>
              <small>{shortcut.hint}</small>
              <button
                className="primary"
                aria-label={msg("Send")}
                title={shortcut.title}
                disabled={!draft.trim()}
              >
                <ArrowUp size={17} />
              </button>
            </div>
          </div>
        </Form>
      )}
      {reviewing && <ReviewDialog key={chatId} bot={bot} close={()=>setReviewing(false)}/>}
      {editing && <Editor bot={bot} close={() => set(false)} />}
    </section>
    <ChatDetails scope="bot" rows={rows} list={list} bot={bot} id={bot.conversation.id} edit={()=>set(true)} reveal={target.reveal}/></>
  );
}

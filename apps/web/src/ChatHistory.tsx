import { ProjectMemoryReason } from "./ProjectMemoryReason.tsx";
import type { ProjectMemoryUse } from "../../../packages/contracts/src/outputs.ts";
import { locale, useLanguage, msg } from "./i18n.ts";
import { chatImageUrl } from "../../../packages/contracts/src/chat-images.ts";
import { ImagePreview } from "./ImagePreview.tsx";
import { observeMessage } from "./conversation-log.ts";
import React, { memo, useCallback, useEffect, useState, useLayoutEffect, useRef, type RefObject } from "react";
import { ChatTurnNavigation } from "./ChatTurnNavigation.tsx";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import {
  ArrowUpRight,
  FileCheck2,
  ChevronDown,
  CornerUpLeft,
  Link2,
  Infinity as Loop,
} from "lucide-react";
import { Action, api, Form, field, type Data } from "./lib.tsx";
import { Markdown } from "./Markdown.tsx";
import { ProjectFolder } from "./ProjectFolder.tsx";
import { ChatApprovals } from "./ChatApprovals.tsx";
import { sender, messageTime, type ReplyQuote } from "./reply-quote.ts";
import { retryMessage } from "./conversation-outbox.ts";
import { ChatRowState, useRowState, messageKey } from "./chat-row-state.ts";

type Actions = {
  settings?: Data;
  replyTo: (message: Data) => void;
  resolved: (id: string) => Promise<void>;
};
type HeaderProps = { more: boolean; offline: boolean; earlier: () => void };
function Header({ context }: { context: HeaderProps }) {
  return (
    <div className="chat-column chat-history-head">
      {context.more && (
        <button onClick={context.earlier}>{msg("Earlier messages")}</button>
      )}
      {context.offline && <p role="status">{msg("Connection lost. Reconnecting…")}</p>}
    </div>
  );
}
const components = {
  Header,
  Footer: () => <div className="chat-history-foot" />,
};
export default memo(function ChatHistory({
  rows,
  firstIndex,
  loaded,
  more,
  offline,
  earlier,
  list,
  settings,
  replyTo,
  resolved,
}: Actions &
  HeaderProps & {
    rows: Data[];
    firstIndex: number;
    loaded: boolean;
    list: RefObject<VirtuosoHandle | null>;
  }) {
  useLanguage();
  const memory = useRef(new Map<string, unknown>());
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const bindScroller = useCallback((el: HTMLElement | Window | null) => {
    setScroller(el instanceof HTMLElement ? el : null);
  }, []);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const clearAnchor = () => {
    anchor.current = null;
  };
  const prepend = () => {
    if (scroller) {
      const top = scroller.getBoundingClientRect().top;
      const message = [
        ...scroller.querySelectorAll<HTMLElement>(
          ".chat-message, .chat-approvals",
        ),
      ].find((el) => el.getBoundingClientRect().bottom > top);
      const id = message?.closest<HTMLElement>(".chat-row")?.dataset.messageId;
      if (id && message)
        anchor.current = { id, top: message.getBoundingClientRect().top - top };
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
      const message = row?.querySelector(".chat-message, .chat-approvals");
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
      if (stable < 3 && ++attempts < 30) frame = requestAnimationFrame(settle);
      else clearAnchor();
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [firstIndex, more, scroller]);
  const [jump, setJump] = useState<{ id: string; align: "center" | "start" } | null>(null);
  const [position, setPosition] = useState({ revision: 0, index: "LAST" as "LAST" | number, align: "end" as "end" | "center" | "start" });
  const focusOnMount = useRef<string | null>(null);
  useEffect(() => {
    if (!jump || !loaded) return;
    const index = rows.findIndex(row => row.id === jump.id);
    if (index < 0 && more) {
      earlier();
      return;
    }
    if (index >= 0) {
      // Prepending history preserves the old viewport. Start the virtual list
      // at the selected row once all pages up to it have arrived.
      clearAnchor();
      focusOnMount.current = jump.id;
      setPosition(old => ({ revision: old.revision + 1, index, align: jump.align }));
    }
    setJump(null);
  }, [jump, rows, more, earlier, loaded]);
  if (!rows.length)
    return (
      <div className="chat-stream">
        <Header context={{ more, offline, earlier }} />
        {loaded && (
          <section className="chat-empty chat-column">
            <Loop size={30} aria-hidden="true" />
            <h2>{msg("What would you like me to look after?")}</h2>
            <p>{msg("Give me an assignment or ask how your work is going.")}</p>
          </section>
        )}
      </div>
    );
  return (
    <div className="chat-history-layout">
      <ChatTurnNavigation rows={rows} more={more} scroller={scroller} jump={id => setJump({ id, align: "start" })} />
      <Virtuoso
        key={position.revision}
        ref={list}
        className="chat-stream"
        scrollerRef={bindScroller}
        onWheel={clearAnchor}
        onTouchStart={clearAnchor}
        onPointerDown={clearAnchor}
        onKeyDown={clearAnchor}
        data={rows}
        firstItemIndex={firstIndex}
        initialTopMostItemIndex={{ index: position.index, align: position.align }}
        followOutput
        atBottomThreshold={65}
        defaultItemHeight={108}
        increaseViewportBy={360}
        computeItemKey={(_, message) => messageKey(message)}
        components={components}
        context={{ more, offline, earlier: prepend }}
        itemContent={(index, m) => {
          const previous = rows[index - firstIndex - 1];
          const newDay =
            !previous ||
            new Date(previous.created).toDateString() !==
              new Date(m.created).toDateString();
          const divided =
            !newDay && !previous.approvalGoal && previous.role === "assistant";
          return (
            <div
              className={"chat-column chat-row" + (divided ? " divided" : "")}
              data-message-id={m.id}
              data-seq={m.seq}
              tabIndex={-1}
              ref={el => {
                if (!el) return;
                const unobserve = observeMessage(el);
                if (focusOnMount.current !== m.id) return unobserve;
                // Virtuoso briefly hides rows while measuring the new viewport.
                let frame: number;
                const focus = () => {
                  if (getComputedStyle(el).visibility === "hidden") {
                    frame = requestAnimationFrame(focus);
                    return;
                  }
                  el.focus({ preventScroll: true });
                  focusOnMount.current = null;
                };
                frame = requestAnimationFrame(focus);
                return () => { unobserve(); cancelAnimationFrame(frame); };
              }}
            >
              <ChatRowState.Provider
                value={{ values: memory.current, id: messageKey(m) }}
              >
                <Message
                  m={m}
                  newDay={newDay}
                  jump={id => setJump({ id, align: "center" })}
                  settings={settings}
                  replyTo={replyTo}
                  resolved={resolved}
                />
              </ChatRowState.Provider>
            </div>
          );
        }}
      />
    </div>
  );
});

function LongMessage({ text, messageId }: { text: string; messageId?: string }) {
  const [open, setOpen] = useRowState("full-text", false);
  const excerpt = text.split(/\n\s*\n/, 1)[0].slice(0, 360);
  return (
    <div className="long-message">
      {!open && <Markdown messageId={messageId} text={text} excerpt={excerpt} />}
      <details className="read-more" open={open}>
        <summary
          onClick={(e) => {
            e.preventDefault();
            setOpen(!open);
          }}
        >{msg("Read more")}</summary>
        {open && <Markdown messageId={messageId} text={text} />}
      </details>
    </div>
  );
}

function Message({
  m,
  newDay,
  jump,
  settings,
  replyTo,
  resolved,
}: Actions & { m: Data; newDay: boolean; jump: (id: string) => void }) {
  const fileMessageId = m.role === "assistant" && /^(run|event):/.test(m.origin) ? m.id : undefined;
  const report = m.role === "assistant" && (m.kind === "result" || m.kind === "history");
  const projectSuggestion = m.origin?.startsWith("project-memory-suggestion:");
  return (
    <>
      {newDay && (
        <div className="day-stamp">
          <time>
            {new Date(m.created).toLocaleDateString(locale(), {
              month: "long",
              day: "numeric",
              weekday: "long",
            })}
          </time>
        </div>
      )}
      {m.approvalGoal ? (
        <ChatApprovals message={m} reply={() => replyTo(m)} />
      ) : (
        <article className={"chat-message " + m.role} data-kind={m.kind} data-report={report || undefined}>
          <div className="meta">
            <b>{report && <FileCheck2 size={15} aria-hidden="true" />}
              {report && m.kind === "result" ? msg("Assignment result") : sender(m.role, m.kind)}
            </b>
            {m.botName && <strong>@{m.botName}</strong>}
            <time dateTime={m.created}>{messageTime(m.created)}</time>
            {m.delivery && (
              <span role="status">
                {
                  {
                    queued: msg("Queued to send"),
                    sending: msg("Sending…"),
                    sent: msg("Sent"),
                    failed: msg("Delivery unconfirmed"),
                  }[m.delivery as string]
                }
              </span>
            )}
          </div>
          {m.projectName && <span className="selected-project">@{m.projectName}</span>}
          {m.quote && <Quote quote={m.quote} jump={jump} />}
          {m.body.length > 800 ? (
            <LongMessage text={m.body} messageId={fileMessageId} />
          ) : (
            <Markdown text={m.body} messageId={fileMessageId} />
          )}
          {m.kind === "connector_rule" && <a href={"#settings/" + m.id}>{msg("Preview subscription")}</a>}
          {m.kind === "connector_settings" && <a href="#settings/connectors">{msg("Manage subscriptions")}</a>}
          {!!m.images?.length && <div className="chat-image-list">{m.images.map((id: string, index: number) =>
            <ImagePreview key={id} src={chatImageUrl(id)} alt={msg("Sent image {0}", index + 1)} />)}</div>}
          {m.delivery === "failed" && (
            <div className="links">
              <span role="alert">{m.error}</span>
              <button onClick={() => retryMessage(m.id)}>{msg("Retry sending")}</button>
            </div>
          )}
          {m.kind === "memory" && !m.resolvedBy && <div className="actions">
            {[true,false].map(apply=><Action key={String(apply)} run={async ()=>{
              await api("/conversation/memory/"+m.id,{apply}); await resolved(m.id);
            }}>{projectSuggestion
              ? msg(apply ? "Remember this project" : "Don't ask about this choice again")
              : msg(apply ? "Apply memory change" : "Cancel memory change")}</Action>)}
          </div>}
          {m.projectMemories?.map((match: ProjectMemoryUse) => <ProjectMemoryReason key={match.id} match={match}
            showGoal={m.refs.length > 1} projects={settings?.workspaces ?? []} pending={m.kind === "project" && !m.resolvedBy} jump={jump} />)}
          {m.kind === "project" && !m.resolvedBy && settings && (
            <ProjectQuestion key={m.project}
              message={m}
              projects={settings.workspaces}
              canChooseFolder={settings.service.canChooseFolder}
              onResolved={() => resolved(m.id)}
            />
          )}
          {m.kind === "directory" && (
            <>
              <p>{msg("Original project folder ")}<code>{m.directoryPath}</code>
              </p>
              {m.directoryResolvedAt || m.resolvedBy ? (
                <small>{msg("Folder confirmed")}</small>
              ) : (
                !!m.canRecover && (
                  <DirectoryQuestion
                    message={m}
                    canChooseFolder={!!settings?.service.canChooseFolder}
                    onResolved={() => resolved(m.id)}
                  />
                )
              )}
            </>
          )}
          {m.role === "assistant" && (
            <MessageLinks message={m} reply={() => replyTo(m)} />
          )}
        </article>
      )}
    </>
  );
}

function Quote({ quote, jump }: { quote: ReplyQuote; jump: (id: string) => void }) {
  const label = quote.type === "goal" ? msg("Reply to assignment")
    : msg("Reply to {0} · {1}", sender(quote.role, quote.kind), messageTime(quote.created));
  const content = <><strong>{label}</strong><span>{quote.text}</span></>;
  if (quote.type === "goal")
    return <a className="reply-quote" href={"#goal/" + quote.id}>{content}</a>;
  // Approval notices may have been folded into a newer row for the same goal.
  if (quote.origin?.startsWith("inbox:"))
    return <a className="reply-quote" href={"#inbox/" + quote.origin.slice(6)}>{content}</a>;
  return <button className="reply-quote" onClick={() => jump(quote.id)}>{content}</button>;
}

function MessageLinks({
  message: m,
  reply,
}: {
  message: Data;
  reply: () => void;
}) {
  const [open, setOpen] = useRowState("links", false);
  const refs = m.quotedRecords?.refs ?? m.refs;
  const run = m.origin?.startsWith("run:") ? m.origin.slice(4) : m.quotedRecords?.run;
  const inbox = m.origin?.startsWith("inbox:") && m.origin.slice(6);
  const canReply = ["ack", "answer", "question", "memory", "memory-receipt"].includes(m.kind) ||
    m.refs.length > 0 ||
    m.origin?.startsWith("control-question:") || (m.kind === "project" && !m.resolvedBy);
  if (!inbox && !canReply && !run) return null;
  return (
    <footer>
      <div className="links message-links">
        {inbox && <a href={"#inbox/" + inbox}>{msg("View request")}</a>}
        {canReply && (
          <button onClick={reply}>
            <CornerUpLeft size={14} />{msg("Reply")}</button>
        )}
        {(refs.length > 0 || run) && (
          <button
            aria-expanded={open}
            aria-controls={"sources-" + m.id}
            onClick={() => setOpen(!open)}
          >
            <Link2 size={14} />{msg("Related records ")}<ChevronDown size={12} className="disclosure-arrow" />
          </button>
        )}
      </div>
      <div className="chat-sources" id={"sources-" + m.id} hidden={!open}>
        {refs.map((g: Data) => (
          <a key={g.id} href={"#goal/" + g.id}>
            <span>{msg("Assignment")}</span>
            <strong>{g.title}</strong>
            <ArrowUpRight size={14} />
          </a>
        ))}
        {run && (
          <a href={"#run/" + run}>
            <span>{msg("Run")}</span>
            <strong>{msg("View evidence")}</strong>
            <ArrowUpRight size={14} />
          </a>
        )}
      </div>
    </footer>
  );
}

function DirectoryQuestion({
  message,
  canChooseFolder,
  onResolved,
}: {
  message: Data;
  canChooseFolder: boolean;
  onResolved: () => Promise<void>;
}) {
  const [moving, setMoving] = useRowState("moving", false);
  return (
    <Form
      onSubmit={async (form) => {
        await api(
          "/conversation/directories/" + message.id,
          moving ? { path: field(form, "path") } : {},
        );
        await onResolved();
      }}
    >
      {moving && <ProjectFolder canChoose={canChooseFolder} />}
      <button>{moving ? msg("Confirm new location and continue") : msg("Original folder restored. Continue")}</button>
      <button type="button" onClick={() => setMoving(!moving)}>
        {moving ? msg("Back") : msg("Change folder for this assignment")}
      </button>
    </Form>
  );
}

function ProjectQuestion({
  message,
  projects,
  canChooseFolder,
  onResolved,
}: {
  message: Data;
  projects: Data[];
  canChooseFolder: boolean;
  onResolved: () => Promise<void>;
}) {
  const matching = projects.filter(
    (p) => p.name.toLowerCase() === message.project?.toLowerCase(),
  );
  const [name, setName] = useRowState<string>(
    "project-name",
    message.project === "?" ? "" : message.project,
  );
  const [selection, select] = useRowState(
    "project-selection:" + message.project,
    matching.length === 1
      ? matching[0].id
      : projects.length && (matching.length || message.project === "?")
        ? ""
        : "new",
  );
  const selected = projects.find((p) => p.id === selection);
  return (
    <Form
      onSubmit={async (f) => {
        const decision =
          selection === "new"
            ? {
                kind: "authorize",
                path: field(f, "path"),
                name: field(f, "name") || undefined,
              }
            : selection === "independent"
              ? { kind: "independent" }
              : selection === "cancel"
                ? { kind: "cancel" }
                : {
                    kind: "select",
                    workspaceId: selection,
                    enable: selected?.enabled === 0,
                  };
        await api("/conversation/projects/" + message.id, decision);
        await onResolved();
      }}
    >
      <label>{msg("Project for this assignment")}<select
          value={selection}
          onChange={(e) => select(e.target.value)}
          required
        >
          <option value="" disabled>{msg("Choose a project")}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.path}
              {p.enabled ? "" : msg(" (disabled)")}
            </option>
          ))}
          <option value="independent">{msg("Use a separate workspace")}</option>
          <option value="new">{msg("Authorize a new local project…")}</option>
          <option value="cancel">{msg("Cancel this assignment")}</option>
        </select>
      </label>
      {selection === "new" && (
        <>
          <label>{msg("Project name")}<input
              name="name"
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <ProjectFolder canChoose={canChooseFolder} />
          <small>{msg("Once authorized, you can refer to this project by name.")}</small>
        </>
      )}
      <button disabled={!selection}>
        {selection === "new"
          ? msg("Authorize and continue")
          : selection === "independent"
            ? msg("Run independently")
            : selection === "cancel"
              ? msg("Confirm cancellation")
              : selected && !selected.enabled
                ? msg("Re-enable and continue")
                : msg("Use this project")}
      </button>
    </Form>
  );
}

import { summaryOffset } from "./team-summary.ts";
import { ChatDetails, participationLabel } from "./ChatDetails.tsx";
import { draftKey, saveDraft } from "./ChatDrafts.tsx";
import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Plus, UsersRound, Settings2, AtSign } from "lucide-react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import {
  api,
  Badge,
  dt,
  field,
  Form,
  Modal,
  Status,
  useApp,
  useData,
} from "./lib.tsx";
import { msg } from "./i18n.ts";
import { Markdown } from "./Markdown.tsx";
import { useHistory } from "./useHistory.ts";
import { useHistoryViewport } from "./HistoryViewport.tsx";
import { useSendShortcut } from "./SendShortcut.tsx";
import { DraftLink } from "./QuotePreview.tsx";
import { MessageActions, MissingMessage, RequestText } from "./MessageLink.tsx";
import { ChatReply, useReplyTarget } from "./UnreadReply.tsx";
import type { Bot } from "../../../packages/contracts/src/bots.ts";
import type {
  GroupDetail,
  GroupTurn,
} from "../../../packages/contracts/src/groups.ts";
import "./groups.css";

export function GroupEditor({
  group,
  close,
}: {
  group?: GroupDetail;
  close: () => void;
}) {
  const { data, error } = useData<Bot[]>("/bots");
  const [revision] = useState(group?.revision);
  return (
    <Modal
      title={group ? msg("Group settings") : msg("New group")}
      close={close}
      className="group-dialog"
    >
      {!data ? (
        <Status error={error} />
      ) : !data.length ? (
        <p>{msg("Create a Bot first, then add it here.")}</p>
      ) : (
        <Form
          onSubmit={async (f) => {
            const members = f.getAll("member");
            if (!members.length)
              throw Error(msg("Select at least one member."));
            const id = await api(
              group ? "/groups/" + group.id : "/groups",
              { name: field(f, "name"), members, revision },
              group ? "PATCH" : "POST",
            );
            if (!group) location.hash = "groups/" + id;
            close();
          }}
        >
          <label>
            {msg("Group name")}
            <input
              name="name"
              autoFocus
              maxLength={64}
              required
              defaultValue={group?.name}
            />
          </label>
          <strong>{msg("Group members")}</strong>
          <div className="group-roster">
            {data.map((b) => (
              <label key={b.id}>
                <input
                  type="checkbox"
                  name="member"
                  value={b.id}
                  defaultChecked={group?.members.includes(b.id)}
                />
                <span>
                  {b.avatar} {b.name}
                </span>
                <small>
                  {participationLabel(b)}
                </small>
              </label>
            ))}
          </div>
          <small>
            {msg(
              "Only members with automatic assignment enabled can be selected by Main Bot.",
            )}
          </small>
          <button type="submit" className="primary">
            {group ? msg("Save group") : msg("Create group")}
          </button>
        </Form>
      )}
    </Modal>
  );
}

export function GroupChat({ id, threadId }: { id: string; threadId?: string }) {
  const { data: group, error } = useData<GroupDetail>("/groups/" + id);
  const bots = useData<Bot[]>("/bots");
  const [pinned, pin] = useState(threadId);
  useEffect(() => {
    if (!pinned && group?.threads.length) {
      const thread = group.threads[0].id;
      pin(thread);
      history.replaceState(null, "", "#groups/" + id + "/" + thread);
    }
  }, [id, group, pinned]);
  if (!group || !pinned || !bots.data)
    return <Status error={error || bots.error} />;
  if (!group.threads.some((t) => t.id === pinned))
    return <Status error={msg("Group conversation not found.")} />;
  return (
    <Thread
      key={pinned}
      group={group}
      members={bots.data.filter((b) => group.members.includes(b.id))}
      thread={pinned}
    />
  );
}

function Thread({
  group,
  members,
  thread,
}: {
  group: GroupDetail;
  members: Bot[];
  thread: string;
}) {
  const { revision, update } = useApp();
  const path = "/group-threads/" + thread + "/messages";
  const {
    rows,
    refresh,
    firstIndex,
    more,
    offline,
    loadEarlier,
    loaded,
    error,
  } = useHistory<GroupTurn>(path);
  const list = useRef<VirtuosoHandle>(null);
  const shortcut = useSendShortcut("group");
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
  const [editing, edit] = useState(false);
  const [creating, create] = useState(false);
  const [failure, fail] = useState("");
  const key = draftKey("group", thread);
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, set] = useState(() => sessionStorage.getItem(key) || "");
  const sendId = useRef(crypto.randomUUID());
  function write(value: string) {
    set(value);
    sendId.current = crypto.randomUUID();
    saveDraft(key, value);
  }
  function mention(name: string) {
    write("@" + name + " " + draft.replace(/^@[^\s]*\s*/u, ""));
    input.current?.focus();
  }
  const link = "#groups/" + group.id + "/";
  const messageRoute = "groups/" + group.id + "/" + thread;
  const hint = members.some(m=>m.contextual) ? msg("Use @ to choose a member or let volunteers decide whether to help.") : members.some(m=>m.volunteers||m.follow) ? msg("Use @ to choose a member. Opted-in Bots can also respond to keywords or follow-ups.") : members.some((m) => m.automatic)
    ? msg("Choose a member with @ or let Main Bot coordinate.")
    : msg("Use @ to choose who responds.");
  return (
    <>
      <section className="bot-chat">
        <div className="group-head">
          <div>
            <UsersRound size={18} />
            <strong>{group.name}</strong>
            <small>{msg("{0} members", members.length)}</small>
            <button
              aria-label={msg("Group settings")}
              title={msg("Group settings")}
              onClick={() => edit(true)}
            >
              <Settings2 size={17} />
            </button>
          </div>
          <div>
            <select
              value={thread}
              aria-label={msg("Group conversation")}
              onChange={(e) => (location.hash = link + e.target.value)}
            >
              {group.threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title || msg("New conversation")}
                </option>
              ))}
            </select>
            <button
              disabled={creating}
              onClick={async () => {
                create(true);
                fail("");
                try {
                  const id = await api("/groups/" + group.id + "/threads", {});
                  update();
                  location.hash = link + id;
                } catch (e) {
                  fail((e as Error).message);
                } finally {
                  create(false);
                }
              }}
            >
              <Plus size={15} />
              {msg("New conversation")}
            </button>
          </div>
          {failure && <small role="alert">{failure}</small>}
        </div>
        {!loaded || !target.position ? (
          <Status error={error} />
        ) : target.missing ? <MissingMessage /> : !rows.length ? (
          <div className="bot-log">
            <div className="bot-intro">
              <div className="group-avatars">
                {members.slice(0, 5).map((m) => (
                  <span key={m.id}>{m.avatar}</span>
                ))}
              </div>
              <h1>{group.name}</h1>
              <p>{hint}</p>
              <div className="group-picks">
                {members.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    onClick={() => mention(m.name)}
                  >
                    @{m.name}
                  </button>
                ))}
              </div>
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
                  <div className="bot-user" tabIndex={-1}>
                    <small>
                      {msg("You")} · {dt(m.created)}{" "}
                      <MessageActions route={messageRoute} row={m} part="question" text={m.content} />
                    </small>
                    <p className="bot-request"><RequestText text={m.content} /></p>
                  </div>
                  <div className="bot-reply-head" tabIndex={-1}>
                    {m.reason && <small>{msg(({
                      mention:"Mentioned directly", automatic:"Main Bot routing", topic:"Matched a group keyword",
                      follow:"Authorized follow-up", ambiguous:"Multiple matches", quiet:"No matching member · no run",
                      context:"Role and topic matched · read-only", ask:"Scope unclear · no run",
                      pass:"No help needed · no run", unavailable:"Could not verify a match · use @",
                      limit:"Daily limit reached · no run", busy:"Topic busy · no new run",
                    } as const)[m.reason])}</small>}
                    {(m.root || m.reply) && <strong>
                      {m.steps.length > 1
                        ? msg("Team progress")
                        : (m.steps[0]?.name ?? msg("Main Bot"))}
                    </strong>}
                    {m.reply && <MessageActions route={messageRoute} row={m} part="reply" text={m.reply} />}
                    {m.root && (
                      <a href={"#goal/" + m.root}>{msg("View assignment")}</a>
                    )}
                  </div>
                  {m.steps.length > 1 && (
                    <div className="group-steps">
                      {m.steps.map((s, i) => (
                        <span key={i}>
                          {s.name}{" "}
                          {s.status === "waiting" ? (
                            msg("Waiting for earlier steps")
                          ) : (
                            <Badge value={s.status} />
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.status !== "result" &&
                    (m.status === "running" ? (
                      <Badge value={m.status} />
                    ) : (
                      <strong>{msg("Needs attention")}</strong>
                    ))}
                  {m.reply && (
                    <ChatReply scope="group" turn={m}>
                      <GroupReply turn={m} text={m.reply} />
                    </ChatReply>
                  )}
                </article>
              </div>
            )}
          />
        )}
        {latest}
        <Form
          onSubmit={async () => {
            if (!draft.trim()) return;
            await api(path, {
              key: sendId.current,
              text: draft,
              revision: group.revision,
            });
            write("");
            refresh.current();
          }}
        >
          {offline && <small role="alert">{error}</small>}
          <div className="bot-compose">
            <DraftLink draft={draft} write={write} editor={input} />
            <textarea
              value={draft}
              ref={input}
              placeholder={msg("Message the group")}
              aria-label={msg("Message the group")}
              rows={2}
              maxLength={4000}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => shortcut.onKeyDown(e, !draft.trim() || !loaded)}
            />
            <div className="bot-compose-tools group-tools">
              <AtSign size={15} />
              <select
                aria-label={msg("Mention a member")}
                value=""
                onChange={(e) => mention(e.target.value)}
              >
                <option value="" disabled>
                  {msg("Mention a member")}
                </option>
                {members.map((m) => (
                  <option key={m.id} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
              <small>{shortcut.isDefault ? hint : shortcut.hint}</small>
              <button
                className="primary"
                type="submit"
                title={shortcut.title}
                disabled={!draft.trim() || !loaded}
                aria-label={msg("Send")}
              >
                <ArrowUp size={18} />
              </button>
            </div>
          </div>
        </Form>
        {editing && <GroupEditor group={group} close={() => edit(false)} />}
      </section>
      <ChatDetails
        scope="group"
        rows={rows}
        reveal={target.reveal}
        list={list}
        members={members}
        id={thread}
        edit={() => edit(true)}
      />
    </>
  );
}

function GroupReply({ turn, text }: { turn: GroupTurn; text: string }) {
  const [open, set] = useState(false);
  const offset =
    turn.status === "result" && turn.steps.length > 1
      ? summaryOffset(text, turn.steps.at(-1)?.name)
      : -1;
  if (offset <= 0) {
    const prefix = "**@" + turn.steps[0]?.name + "**\n\n";
    const single = turn.steps.length === 1 && text.startsWith(prefix);
    return <Markdown text={single ? text.slice(prefix.length) : text} />;
  }
  return (
    <>
      <Markdown text={text.slice(offset + 2)} />
      <details
        className="read-more"
        onToggle={(e) => set(e.currentTarget.open)}
      >
        <summary>{msg("Member reports")}</summary>
        {open && <Markdown text={text.slice(0, offset)} />}
      </details>
    </>
  );
}

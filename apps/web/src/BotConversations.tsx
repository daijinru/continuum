import React, { useId, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChartNoAxesColumn,
  Check,
  Ellipsis,
  MessageSquare,
  SlidersHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  BotConversation,
  BotDetail,
} from "../../../packages/contracts/src/bots.ts";
import {
  api,
  Action,
  dt,
  field,
  Form,
  Modal,
  Status,
  useData,
} from "./lib.tsx";
import { msg } from "./i18n.ts";

const name = (c: BotConversation) => c.title || msg("Untitled conversation");
export const draftKey = (id: string) => "bot-draft-" + id;

export function BotConversations({
  bot,
  hasMessages,
  onEdit,
}: {
  bot: BotDetail;
  hasMessages: boolean;
  onEdit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const current = bot.conversation;
  const path = "/bots/" + bot.id + "/conversations";
  const select = (id: string) => {
    setOpen(false);
    location.hash = "bots/" + bot.id + "/" + id;
  };
  return (
    <>
      <header className="bot-overview">
        {hasMessages && (
          <span className="bot-avatar" aria-hidden="true">
            {bot.avatar}
          </span>
        )}
        <div className="bot-heading">
          {hasMessages && <h1 title={bot.name}>{bot.name}</h1>}
          <button
            type="button"
            className="bot-switch"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-label={msg("Manage conversations")}
            title={name(current)}
          >
            {!hasMessages && <MessageSquare size={16} />}
            <span>{name(current)}</span>
            <ChevronDown size={15} />
          </button>
        </div>
        <Usage bot={bot} />
        <button
          className="bot-tool"
          onClick={onEdit}
          title={msg("Edit Bot")}
          aria-label={msg("Edit Bot")}
        >
          <SlidersHorizontal size={17} />
        </button>
        <Action
          className="primary bot-new"
          run={async () => select(await api(path, {}))}
        >
          <Plus size={17} />
          <span>{msg("New conversation")}</span>
        </Action>
      </header>
      {open && (
        <Manager
          path={path}
          current={current}
          select={select}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Usage({ bot }: { bot: BotDetail }) {
  const id = useId();
  const amount = (n: number | null, limit?: number) =>
    (n?.toLocaleString() ?? "—") +
    (limit ? " / " + limit.toLocaleString() : "");
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        className="bot-tool"
        title={msg("Bot usage")}
        aria-label={msg("Bot usage")}
      >
        <ChartNoAxesColumn size={18} />
      </button>
      <div popover="auto" id={id} className="bot-popover bot-usage">
        <h3>{msg("Bot usage")}</h3>
        <dl>
          <dt>{msg("Runs today")}</dt>
          <dd>{amount(bot.todayRuns, bot.dailyRuns)}</dd>
          <dt>{msg("Tokens today")}</dt>
          <dd>{amount(bot.todayTokens, bot.dailyTokens)}</dd>
          <dt>{msg("Conversation tokens")}</dt>
          <dd>{amount(bot.conversation.tokens)}</dd>
        </dl>
      </div>
    </>
  );
}

type Edit = { id: string; action: "rename" | "delete" };

function ConversationActions({
  chat,
  edit,
  archive,
}: {
  chat: BotConversation;
  edit: (value: Edit) => void;
  archive: () => Promise<void>;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const start = (action: Edit["action"]) => {
    menu.current?.hidePopover();
    edit({ id: chat.id, action });
  };
  return (
    <>
      <button
        type="button"
        className="bot-tool"
        popoverTarget={id}
        title={msg("Conversation actions")}
        aria-label={msg("Conversation actions")}
      >
        <Ellipsis size={19} />
      </button>
      <div
        popover="auto"
        id={id}
        ref={menu}
        className="bot-popover bot-options-menu"
      >
        <button type="button" onClick={() => start("rename")}>
          <Pencil size={15} />
          {msg("Rename")}
        </button>
        <Action
          run={async () => {
            menu.current?.hidePopover();
            await archive();
          }}
        >
          {chat.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          {msg(chat.archived ? "Restore" : "Archive")}
        </Action>
        <button
          className="bot-remove"
          type="button"
          onClick={() => start("delete")}
        >
          <Trash2 size={16} />
          {msg("Delete")}
        </button>
      </div>
    </>
  );
}

function Manager({
  path,
  current,
  select,
  close,
}: {
  path: string;
  current: BotConversation;
  select: (id: string) => void;
  close: () => void;
}) {
  const [failure, setFailure] = useState("");
  const { data, error } = useData<BotConversation[]>(path);
  const [edit, setEdit] = useState<Edit>();
  const change = async (
    id: string,
    action: "restore" | "delete" | "rename" | "archive",
    title?: string,
  ) => {
    setFailure("");
    const next = await api(path, { id, action, title }, "PATCH");
    setEdit(undefined);
    if (action === "delete") sessionStorage.removeItem(draftKey(id));
    if (action === "restore" || (id === current.id && action !== "rename"))
      select(next);
  };
  function entry(c: BotConversation) {
    return (
      <div className="bot-conversation-entry" key={c.id}>
        <div className="bot-conversation-row">
          <button
            type="button"
            className="bot-select"
            aria-current={current.id === c.id ? "page" : undefined}
            onClick={() => select(c.id)}
            title={name(c)}
          >
            <span className="bot-conversation-mark" aria-hidden="true">
              {current.id === c.id ? (
                <Check size={16} />
              ) : c.archived ? (
                <Archive size={16} />
              ) : (
                <MessageSquare size={16} />
              )}
            </span>
            <span className="bot-conversation-text">
              <strong>{name(c)}</strong>
              <small>
                {dt(c.updated)}
                {c.tokens !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    {msg("{0} tokens", c.tokens.toLocaleString())}
                  </>
                )}
              </small>
            </span>
          </button>
          <ConversationActions
            chat={c}
            edit={(value) => {
              setFailure("");
              setEdit(value);
            }}
            archive={() =>
              change(c.id, c.archived ? "restore" : "archive").catch((e) =>
                setFailure(e.message),
              )
            }
          />
        </div>
        {edit?.id === c.id && (
          <Form
            key={edit.action}
            onSubmit={async (f) =>
              change(
                c.id,
                edit.action,
                edit.action === "rename" ? field(f, "title") : undefined,
              )
            }
          >
            {edit.action === "rename" ? (
              <input
                aria-label={msg("Conversation title")}
                name="title"
                required
                maxLength={80}
                defaultValue={c.title}
                autoFocus
              />
            ) : (
              <p>
                {msg(
                  "Remove this conversation permanently? Run records and usage will be retained.",
                )}
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                autoFocus={edit.action === "delete"}
                onClick={() => setEdit(undefined)}
              >
                {msg("Cancel")}
              </button>
              <button className="primary">
                {msg(
                  edit.action === "rename" ? "Save title" : "Confirm deletion",
                )}
              </button>
            </div>
          </Form>
        )}
      </div>
    );
  }

  return (
    <Modal
      className="bot-conversation-dialog"
      title={msg("Manage conversations")}
      close={close}
    >
      {failure && (
        <p role="alert" className="error">
          {failure}
        </p>
      )}
      {!data ? (
        <Status error={error} />
      ) : (
        <div className="bot-conversation-list">
          {[false, true].map((archived) => {
            const rows = data.filter((c) => c.archived === archived);
            return (
              rows.length > 0 && (
                <section key={String(archived)}>
                  {archived && <h3>{msg("Archived")}</h3>}
                  {rows.map(entry)}
                </section>
              )
            );
          })}
        </div>
      )}
    </Modal>
  );
}

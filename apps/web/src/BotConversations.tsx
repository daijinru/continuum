import React, { useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  MessagesSquare,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import type { BotConversation } from "../../../packages/contracts/src/bots.ts";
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
const tokens = (c: BotConversation) =>
  msg("This conversation · {0} tokens", c.tokens?.toLocaleString() ?? "—");
export const draftKey = (id: string) => "bot-draft-" + id;

export function BotConversations({
  bot,
  current,
}: {
  bot: string;
  current: BotConversation;
}) {
  const [open, setOpen] = useState(false);
  const path = "/bots/" + bot + "/conversations";
  const select = (id: string) => {
    setOpen(false);
    location.hash = "bots/" + bot + "/" + id;
  };
  return (
    <>
      <div className="bot-conversation-bar">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={msg("Manage conversations")}
          title={name(current)}
        >
          <MessagesSquare size={16} />
          <span>{name(current)}</span>
          <ChevronDown size={14} />
        </button>
        <small>{tokens(current)}</small>
        <Action run={async () => select(await api(path, {}))}>
          <Plus size={15} />
          {msg("New conversation")}
        </Action>
      </div>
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
  const [edit, setEdit] = useState<{
    id: string;
    action: "rename" | "delete";
  }>();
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
        [false, true].map((archived) => {
          const rows = data.filter((c) => c.archived === archived);
          return (
            rows.length > 0 && (
              <section key={String(archived)}>
                <h3>{msg(archived ? "Archived" : "Conversations")}</h3>
                {rows.map((c) => (
                  <div className="bot-conversation-entry" key={c.id}>
                    <div className="bot-conversation-row">
                      <button
                        type="button"
                        aria-current={current.id === c.id ? "page" : undefined}
                        onClick={() => select(c.id)}
                      >
                        <strong>{name(c)}</strong>
                        <small>
                          {dt(c.updated)} · {tokens(c)}
                        </small>
                      </button>
                      <button
                        title={msg("Rename")}
                        aria-label={msg("Rename")}
                        onClick={() => setEdit({ id: c.id, action: "rename" })}
                      >
                        <Pencil size={16} />
                      </button>
                      <Action
                        run={() =>
                          change(c.id, archived ? "restore" : "archive").catch(
                            (e) => setFailure(e.message),
                          )
                        }
                      >
                        {archived ? (
                          <ArchiveRestore size={16} />
                        ) : (
                          <Archive size={16} />
                        )}{" "}
                        {msg(archived ? "Restore" : "Archive")}
                      </Action>
                      <button
                        title={msg("Delete")}
                        aria-label={msg("Delete")}
                        onClick={() => setEdit({ id: c.id, action: "delete" })}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    {edit?.id === c.id && (
                      <Form
                        key={edit.action}
                        onSubmit={async (f) =>
                          change(
                            c.id,
                            edit.action,
                            edit.action === "rename"
                              ? field(f, "title")
                              : undefined,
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
                            onClick={() => setEdit(undefined)}
                          >
                            {msg("Cancel")}
                          </button>
                          <button className="primary">
                            {msg(
                              edit.action === "rename"
                                ? "Save title"
                                : "Confirm deletion",
                            )}
                          </button>
                        </div>
                      </Form>
                    )}
                  </div>
                ))}
              </section>
            )
          );
        })
      )}
    </Modal>
  );
}

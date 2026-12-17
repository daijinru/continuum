import React, { useState } from "react";
import { Plus, Wrench } from "lucide-react";
import {
  toolDefinition,
  type ToolRecord,
} from "../../../packages/contracts/src/tool-library.ts";
import { Action, api, Form, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function ToolLibrary() {
  const { data, error } = useData<ToolRecord[]>("/bot-tools");
  const [draft, set] = useState<ToolRecord | "new">();
  const [kind, choose] = useState("read");
  const [remove, confirm] = useState(false);
  const item = draft === "new" ? undefined : draft;
  const close = () => {
    set(undefined);
    confirm(false);
  };
  if (!data) return <Status error={error} />;
  const read = kind === "read";
  const current = data.find((t) => t.id === item?.id);
  return (
    <div className="library-block">
      <div className="library-bar">
        <h3>
          <Wrench size={17} />
          {msg("Tool extensions")}
        </h3>
        {!draft && (
          <button
            type="button"
            onClick={() => {
              set("new");
              choose("read");
            }}
          >
            <Plus size={15} />
            {msg("Register tool")}
          </button>
        )}
      </div>
      <small>
        {msg(
          "Codex · Off by default. Grant access under Tools and permissions for each Bot. Keep credentials out of definitions.",
        )}
      </small>
      {draft ? (
        <div className="library-block">
          {current?.bots.map((b) => (
            <div className="library-bar" key={b.id}>
              <strong>{b.name}</strong>
              <Action
                run={() =>
                  api("/bot-tools/" + current.id + "/revoke", {
                    revision: current.revision,
                    bot: b.id,
                  })
                }
              >
                {msg("Revoke for {0}", b.name)}
              </Action>
            </div>
          ))}
          <Form
            key={item?.id ?? "new"}
            onSubmit={async (f) => {
              if (remove && item)
                await api("/bot-tools/" + item.id + "/remove", {
                  revision: item.revision,
                });
              else {
                const spec = String(f.get("spec"))
                  .trim()
                  .split(read ? /\r?\n/ : /\s+/);
                const parsed = toolDefinition.safeParse({
                  name: f.get("name"),
                  description: f.get("description"),
                  kind,
                  spec,
                });
                if (!parsed.success)
                  throw Error(
                    msg(
                      "Check the tool name and paths or command. Use simple arguments without shell syntax.",
                    ),
                  );
                if (item)
                  await api(
                    "/bot-tools/" + item.id,
                    { revision: item.revision, definition: parsed.data },
                    "PATCH",
                  );
                else await api("/bot-tools", parsed.data);
              }
              close();
            }}
          >
            <div className="library-editor">
              {item && (
                <small>
                  {msg(
                    "Saving or deleting this definition revokes all grants. Running processes continue.",
                  )}
                </small>
              )}
              {remove ? (
                <strong>
                  {msg(
                    "Delete {0} from the library and unlink it from every Bot?",
                    item?.name ?? "",
                  )}
                </strong>
              ) : (
                <>
                  <label>
                    {msg("Tool type")}
                    <select
                      value={kind}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="read">{msg("File lookup")}</option>
                      <option value="check">{msg("Fixed sandbox check")}</option>
                    </select>
                  </label>
                  <label>
                    {msg("Tool identifier")}
                    <input
                      required
                      maxLength={40}
                      name="name"
                      placeholder={read ? "read_guides" : "unit_tests"}
                      defaultValue={item?.name}
                    />
                  </label>
                  <small>
                    {msg(
                      "Start with a lowercase letter. Use lowercase letters, digits and underscores.",
                    )}
                  </small>
                  <label>
                    {msg("When to use")}
                    <input
                      required
                      name="description"
                      maxLength={240}
                      defaultValue={item?.description}
                      placeholder={
                        read
                          ? msg(
                              "Look up team conventions before reviewing code.",
                            )
                          : msg("Run unit tests after changing business logic.")
                      }
                    />
                  </label>
                  <label>
                    {read ? msg("Relative file paths") : msg("Fixed command")}
                    <textarea
                      key={kind}
                      required
                      name="spec"
                      rows={read ? 3 : 2}
                      defaultValue={
                        item?.kind === kind
                          ? item.spec.join(read ? "\n" : " ")
                          : ""
                      }
                      placeholder={
                        read ? "README.md\ndocs/guide.md" : "pnpm test"
                      }
                    />
                  </label>
                  <small>
                    {read
                      ? msg(
                          "One file per line, up to eight. The Bot can search for text within those files.",
                        )
                      : msg(
                          "Space-separated arguments. Runs in the existing managed sandbox with write access. No shell expansion or desktop grants.",
                        )}
                  </small>
                </>
              )}
              <div className="library-actions">
                {item && !remove && (
                  <button type="button" onClick={() => confirm(true)}>
                    {msg("Delete")}
                  </button>
                )}
                <button type="button" onClick={close}>
                  {msg("Cancel")}
                </button>
                <button className="primary" type="submit" key={String(remove)}>
                  {remove ? msg("Confirm deletion") : msg("Save tool")}
                </button>
              </div>
            </div>
          </Form>
        </div>
      ) : (
        data.map((t) => (
          <button
            type="button"
            className="library-entry"
            key={t.id}
            onClick={() => {
              set(t);
              choose(t.kind);
            }}
          >
            <span>
              <strong>{t.name}</strong>
              <small>{t.description}</small>
            </span>
            <small>
              {t.kind === "read" ? msg("File lookup") : msg("Fixed sandbox check")} ·{" "}
              {msg("{0} grants", t.bots.length)}
            </small>
          </button>
        ))
      )}
    </div>
  );
}

import { ToolLibrary } from "./ToolLibrary.tsx";
import React, { useState } from "react";
import { BookOpen, Plus } from "lucide-react";
import type { LibrarySkill } from "../../../packages/contracts/src/bots.ts";
import { api, Form, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function BotLibrary() {
  return (
    <div className="bot-library">
      <SkillLibrary />
      <ToolLibrary />
    </div>
  );
}

function SkillLibrary() {
  const { data, error } = useData<LibrarySkill[]>("/shared-skills");
  const [draft, set] = useState<LibrarySkill | "new">();
  const [remove, confirm] = useState(false);
  const item = draft === "new" ? undefined : draft;
  const close = () => {
    set(undefined);
    confirm(false);
  };
  if (!data) return <Status error={error} />;
  return (
    <div className="library-block">
      <div className="library-bar">
        <h3>
          <BookOpen size={17} />
          {msg("Shared skills")}
        </h3>
        {!draft && (
          <button type="button" onClick={() => set("new")}>
            <Plus size={15} />
            {msg("New shared skill")}
          </button>
        )}
      </div>
      <small>
        {msg(
          "Link skills in Bot settings. Changes apply to every linked Bot on its next run.",
        )}
      </small>
      {draft ? (
        <Form
          key={item?.id ?? "new"}
          onSubmit={async (f) => {
            if (remove && item)
              await api("/shared-skills/" + item.id + "/remove", {
                revision: item.revision,
              });
            else
              await api(
                "/shared-skills" + (item ? "/" + item.id : ""),
                {
                  name: f.get("name"),
                  instructions: f.get("instructions"),
                  revision: item?.revision,
                },
                item ? "PATCH" : "POST",
              );
            close();
          }}
        >
          <div className="library-editor">
            {item && (
              <small>
                {msg("Linked Bots · {0}", item.bots.join(" · ") || "—")}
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
                  {msg("Skill name")}
                  <input
                    autoFocus
                    name="name"
                    required
                    maxLength={48}
                    defaultValue={item?.name}
                  />
                </label>
                <label>
                  {msg("Skill instructions")}
                  <textarea
                    name="instructions"
                    rows={4}
                    required
                    maxLength={1200}
                    defaultValue={item?.instructions}
                  />
                </label>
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
                {remove ? msg("Confirm deletion") : msg("Save shared skill")}
              </button>
            </div>
          </div>
        </Form>
      ) : (
        data.map((s) => (
          <button
            type="button"
            className="library-entry"
            key={s.id}
            onClick={() => set(s)}
          >
            <span>
              <strong>{s.name}</strong>
              <small>{s.instructions}</small>
            </span>
            <small>{msg("{0} linked", s.bots.length)}</small>
          </button>
        ))
      )}
    </div>
  );
}

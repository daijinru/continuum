import React, { useState } from "react";
import { BookOpen, ChevronDown, Trash2 } from "lucide-react";
import { Status, useData } from "./lib.tsx";
import {
  skills,
  type Skill,
  type LibrarySkill,
} from "../../../packages/contracts/src/bots.ts";
import { SkillHistory } from "./SkillHistory.tsx";
import { msg } from "./i18n.ts";

export function checkedSkills(items: Skill[]) {
  const parsed = skills.safeParse(items);
  if (!parsed.success)
    throw Error(
      msg(
        "Give each skill a unique name and instructions. Enabled instructions can total up to 4,000 characters.",
      ),
    );
  return parsed.data;
}

export function BotSkills({
  botId,
  value,
  change,
}: {
  botId?: string;
  value: Skill[];
  change: (v: Skill[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [focus, select] = useState<number>();
  const presets = [
    [
      msg("Code review"),
      msg(
        "Check correctness, regressions and missing tests. Cite the affected code and rank findings by impact.",
      ),
    ],
    [
      msg("Test design"),
      msg(
        "Cover the main workflow, boundary conditions and recovery. Separate observed results from proposed tests.",
      ),
    ],
    [
      msg("Evidence review"),
      msg(
        "Trace conclusions to sources. Flag conflicts and separate confirmed facts from assumptions.",
      ),
    ],
    ["", ""],
  ];
  const enabled = value.filter((s) => s.enabled);
  const update = (i: number, patch: Partial<Skill>) =>
    change(value.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  return (
    <details
      className="bot-options"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open)
          e.currentTarget.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary>
        <BookOpen size={17} />
        <span>{msg("Skills")}</span>
        <small>{msg("{0} enabled", enabled.length)}</small>
        <ChevronDown size={16} />
      </summary>
      <div className="cap-fields">
        <small>
          {msg(
            "Only enabled instructions are shared with this Bot. Changing them starts a new CLI session and keeps chat history.",
          )}
        </small>
        {open && botId && (
          <SkillHistory
            botId={botId}
            skills={value}
            restore={(items, index) => {
              change(items);
              select(index);
            }}
          />
        )}
        {value.map((s, i) => (
          <div key={i} className="skill-card">
            <div className="skill-row">
              <button
                type="button"
                aria-expanded={focus === i}
                onClick={() => select(focus === i ? undefined : i)}
              >
                {s.name || msg("Custom skill")}
                {s.shared && <small>{msg("Shared")}</small>}
                <ChevronDown size={14} />
              </button>
              <label className="bot-auto">
                <input
                  type="checkbox"
                  checked={s.enabled}
                  aria-label={msg("Enable skill {0}", s.name)}
                  onChange={(e) => update(i, { enabled: e.target.checked })}
                />
              </label>
              <button
                type="button"
                aria-label={msg("Remove skill {0}", s.name)}
                onClick={() => {
                  change(value.filter((_, n) => i !== n));
                  select(undefined);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
            {focus === i && s.shared && (
              <>
                <p className="skill-preview">{s.instructions}</p>
                <button
                  type="button"
                  onClick={() => update(i, { shared: undefined })}
                >
                  {msg("Make a private copy")}
                </button>
              </>
            )}
            {focus === i && !s.shared && (
              <>
                <label>
                  {msg("Skill name")}
                  <input
                    autoFocus={!s.name}
                    maxLength={48}
                    value={s.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  {msg("Skill instructions")}
                  <textarea
                    rows={3}
                    maxLength={1200}
                    value={s.instructions}
                    onChange={(e) =>
                      update(i, { instructions: e.target.value })
                    }
                  />
                </label>
              </>
            )}
          </div>
        ))}
        {value.length < 8 && (
          <select
            aria-label={msg("Add skill")}
            value=""
            onChange={(e) => {
              const [name, instructions] = presets[Number(e.target.value)];
              select(value.length);
              change([...value, { name, instructions, enabled: true }]);
            }}
          >
            <option value="" disabled>
              ＋ {msg("Add skill")}
            </option>
            {presets.map(([name], i) => (
              <option
                value={i}
                key={i}
                disabled={!!name && value.some((s) => s.name === name)}
              >
                {name || msg("Custom skill")}
              </option>
            ))}
          </select>
        )}
        {open && value.length < 8 && (
          <SharedPicker
            value={value}
            add={(s) => {
              select(value.length);
              change([...value, s]);
            }}
          />
        )}
        {!!value.length && (
          <small>
            {msg(
              "Enabled instructions · {0} / 4,000 characters",
              enabled.reduce((n, s) => n + s.instructions.length, 0),
            )}
          </small>
        )}
      </div>
    </details>
  );
}

function SharedPicker({
  value,
  add,
}: {
  value: Skill[];
  add: (s: Skill) => void;
}) {
  const { data, error } = useData<LibrarySkill[]>("/shared-skills");
  if (!data) return <Status error={error} />;
  if (!data.length)
    return (
      <small>{msg("Create reusable skills in Settings → Bot library.")}</small>
    );
  return (
    <select
      aria-label={msg("Link shared skill")}
      value=""
      onChange={(e) => {
        const s = data.find((x) => x.id === e.target.value);
        if (s)
          add({
            name: s.name,
            instructions: s.instructions,
            enabled: true,
            shared: { id: s.id, revision: s.revision },
          });
      }}
    >
      <option value="" disabled>
        ＋ {msg("Link shared skill")}
      </option>
      {data.map((s) => (
        <option
          key={s.id}
          value={s.id}
          disabled={value.some(
            (x) =>
              x.name.toLowerCase() === s.name.toLowerCase() ||
              x.shared?.id === s.id,
          )}
        >
          {s.name}
        </option>
      ))}
    </select>
  );
}

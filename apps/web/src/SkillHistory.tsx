import React, { useState } from "react";
import { History } from "lucide-react";
import type {
  Skill,
  SkillSnapshot,
} from "../../../packages/contracts/src/bots.ts";
import { msg, locale } from "./i18n.ts";
import { useData, Status } from "./lib.tsx";

type Props = {
  botId: string;
  skills: Skill[];
  restore: (items: Skill[], index: number) => void;
};

export function SkillHistory(props: Props) {
  const [open, toggle] = useState(false);
  const [restored, setRestored] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          toggle(!open);
          setRestored(false);
        }}
      >
        <History size={15} />
        {msg("Skill history")}
      </button>
      {restored && (
        <small role="status">
          {msg("Restored in the editor. Save to apply, or cancel to discard.")}
        </small>
      )}
      {open && (
        <Versions
          {...props}
          restore={(items, i) => {
            props.restore(items, i);
            toggle(false);
            setRestored(true);
          }}
        />
      )}
    </>
  );
}

function Versions({ botId, skills, restore }: Props) {
  const { data, error } = useData<SkillSnapshot[]>(
    "/bots/" + botId + "/skill-history",
  );
  const [revision, chooseVersion] = useState<number>();
  const [source, chooseSource] = useState(0);
  const [target, chooseTarget] = useState<Skill | "new">();
  if (!data) return <Status error={error} />;
  if (!data.length)
    return (
      <small>
        {msg(
          "Earlier versions appear after you change or remove a saved skill.",
        )}
      </small>
    );
  const version = data.find((v) => v.revision === revision) ?? data[0];
  const old = version.skills[source] ?? version.skills[0];
  // A name suggests a destination. Renames and removals never imply a
  // positional match, since the editor can reorder skills between saves.
  const match = skills.findIndex(
    (s) => s.name.trim().toLowerCase() === old.name.toLowerCase(),
  );
  const selected =
    target === "new"
      ? -1
      : target && skills.includes(target)
        ? skills.indexOf(target)
        : match;
  const index = selected < 0 ? skills.length : selected;
  const destination = selected < 0 ? "new" : String(selected);
  const current = skills[index];
  const conflict = match !== -1 && match !== index;
  const full = !current && skills.length >= 8;
  const same =
    current &&
    !current.shared &&
    current.name === old.name &&
    current.instructions === old.instructions;
  function apply() {
    const item = {
      name: old.name,
      instructions: old.instructions,
      enabled: current?.enabled ?? false,
    };
    const next = [...skills];
    next[index] = item;
    restore(next, index);
  }
  return (
    <div className="skill-history">
      <small>
        {msg(
          "Choose one skill from the last 20 versions. Times show when each version was replaced.",
        )}
      </small>
      <label>
        {msg("Earlier version")}
        <select
          value={version.revision}
          onChange={(e) => {
            chooseVersion(Number(e.target.value));
            chooseSource(0);
            chooseTarget(undefined);
          }}
        >
          {data.map((v) => (
            <option key={v.revision} value={v.revision}>
              #{v.revision} · {new Date(v.savedAt).toLocaleString(locale())}
            </option>
          ))}
        </select>
      </label>
      <label>
        {msg("Earlier skill")}
        <select
          value={source}
          onChange={(e) => {
            chooseSource(Number(e.target.value));
            chooseTarget(undefined);
          }}
        >
          {version.skills.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
              {s.shared ? " · " + msg("Shared") : ""}
            </option>
          ))}
        </select>
      </label>
      <div>
        <small>{msg("Earlier instructions")}</small>
        <p className="skill-preview">{old.instructions}</p>
      </div>
      <label>
        {msg("Restore to")}
        <select
          value={destination}
          onChange={(e) =>
            chooseTarget(
              e.target.value === "new" ? "new" : skills[Number(e.target.value)],
            )
          }
        >
          <option value="new">{msg("Add a disabled private skill")}</option>
          {skills.map((s, i) => (
            <option value={i} key={i}>
              {s.name || msg("Custom skill")}
            </option>
          ))}
        </select>
      </label>
      {current && (
        <div>
          <small>{msg("Current instructions")}</small>
          <p className="skill-preview">{current.instructions}</p>
        </div>
      )}
      <small>
        {conflict
          ? msg(
              "A skill with this name already exists. Select it as the destination.",
            )
          : full
            ? msg(
                "This Bot already has eight skills. Choose a skill to replace.",
              )
            : current?.shared
              ? msg(
                  "Saving replaces this link with a private copy. The library and other Bots stay unchanged.",
                )
              : same
                ? msg("This skill already matches the selected version.")
                : current
                  ? msg(
                      "Replaces the name and instructions. Keeps the current on/off setting.",
                    )
                  : msg("The copy starts disabled. Enable it when ready.")}
      </small>
      <button type="button" disabled={conflict || full || same} onClick={apply}>
        {msg("Restore in editor")}
      </button>
    </div>
  );
}

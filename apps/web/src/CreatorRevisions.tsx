import React, { useState } from "react";
import type { BotProposal } from "../../../packages/contracts/src/bot-creator.ts";
import type { Version } from "./creator-draft.ts";
import { msg } from "./i18n.ts";

function differences(before: BotProposal, now: BotProposal) {
  const format = (output: BotProposal["output"]) =>
    msg(output === "files" ? "Produce files" : "Reply in chat");
  const fields: [string, string, string, Partial<BotProposal>][] = [
    [msg("Bot name"), before.name, now.name, { name: before.name }],
    [msg("Bot avatar"), before.avatar, now.avatar, { avatar: before.avatar }],
    [msg("Responsibilities"), before.role, now.role, { role: before.role }],
    [
      msg("Skill name"),
      before.skill.name,
      now.skill.name,
      { skill: { ...now.skill, name: before.skill.name } },
    ],
    [
      msg("Working instructions"),
      before.skill.instructions,
      now.skill.instructions,
      { skill: { ...now.skill, instructions: before.skill.instructions } },
    ],
    [
      msg("First task"),
      before.firstTask,
      now.firstTask,
      { firstTask: before.firstTask },
    ],
    [
      msg("Suggested output"),
      format(before.output),
      format(now.output),
      { output: before.output },
    ],
  ];
  return fields.filter(([, old, value]) => old !== value);
}

export function CreatorRevisions({
  current,
  versions,
  change,
  restore,
  disabled,
}: {
  current: Version;
  versions: Version[];
  change: (patch: Partial<BotProposal>) => void;
  restore: (version: Version) => void;
  disabled: boolean;
}) {
  const [selected, select] = useState<{ versions: Version[]; index: number }>();
  const index = selected?.versions === versions ? selected.index : 0;
  const previous = versions[index];
  const changes = differences(previous.draft, current.draft);
  const differentAnswer =
    previous.clarification?.answer !== current.clarification?.answer;
  return (
    <details className="creator-versions">
      <summary>
        {msg("Compare versions · {0} fields changed", changes.length)}
      </summary>
      <div>
        <select
          aria-label={msg("Earlier drafts")}
          disabled={disabled}
          value={index}
          onChange={(e) => select({ versions, index: e.target.selectedIndex })}
        >
          {versions.map(({ message }, i) => (
            <option value={i} key={i}>
              {versions.length - i} · {message.slice(0, 68)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled || (!changes.length && !differentAnswer)}
          onClick={() => restore(previous)}
        >
          {msg("Restore this version")}
        </button>
      </div>
      <small>
        {msg(
          "The last five drafts stay in this tab. Restoring text keeps the executor and permissions you chose.",
        )}
      </small>
      {changes.map(([label, old, value, patch]) => (
        <section key={label}>
          <div>
            <b>{label}</b>
            <button
              type="button"
              disabled={disabled}
              onClick={() => change(patch)}
              aria-label={msg("Restore {0}", label)}
            >
              {msg("Restore field")}
            </button>
          </div>
          <div className="creator-diff">
            <div>
              <small>{msg("Earlier value")}</small>
              <p>{old || "—"}</p>
            </div>
            <div>
              <small>{msg("Current value")}</small>
              <p>{value || "—"}</p>
            </div>
          </div>
        </section>
      ))}
    </details>
  );
}

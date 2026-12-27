import React, { useState } from "react";
import { Copy } from "lucide-react";
import type { Bot } from "../../../packages/contracts/src/bots.ts";
import type {
  BotProposal,
  CreatorTemplate,
} from "../../../packages/contracts/src/bot-creator.ts";
import { Modal, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

type PickTemplate = (source: string, draft: BotProposal) => void;

export function TemplatePicker({
  disabled,
  choose,
}: {
  disabled: boolean;
  choose: PickTemplate;
}) {
  const { data } = useData<Bot[]>("/bots");
  const [selection, select] = useState<string>();
  if (!data?.length) return null;
  const current = data.find((bot) => bot.id === selection);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => select(data[0].id)}
      >
        <Copy size={15} />
        {msg("Start from a Bot")}
      </button>
      {selection && (
        <Modal title={msg("Start from a Bot")} close={() => select(undefined)}>
          <div className="creator-template">
            <small>
              {msg(
                "Reuse the role, avatar and one enabled skill locally. No chats, memories, permissions or connections are copied.",
              )}
            </small>
            <label>
              {msg("Source Bot")}
              <select
                aria-label={msg("Source Bot")}
                value={selection}
                onChange={(e) => select(e.target.value)}
              >
                {data.map((bot) => (
                  <option key={bot.id} value={bot.id}>
                    {bot.avatar} {bot.name}
                  </option>
                ))}
              </select>
            </label>
            {current && (
              <Preview
                key={current.id}
                bot={current}
                choose={choose}
                disabled={disabled}
              />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function Preview({
  bot,
  choose,
  disabled,
}: {
  bot: Bot;
  choose: PickTemplate;
  disabled: boolean;
}) {
  const { data, error } = useData<CreatorTemplate>(
    "/bot-creator/templates/" + bot.id,
  );
  const [selected, select] = useState<string>();
  if (!data) return <Status error={error} />;
  const { name, role, avatar, skills } = data;
  const skill = skills.find((s) => s.name === (selected ?? skills[0]?.name));
  const base = {
    name: msg("Check the deliverable"),
    instructions: msg(
      "Confirm inputs and intended output. Flag missing evidence. Check each requirement against the result and list any remaining gaps.",
    ),
  };
  const draft: BotProposal = {
    name,
    role,
    avatar,
    skill: skill ?? base,
    output: "reply",
    firstTask: msg(
      "Show me how you work on a small fictional example. Include the input, a sample result and a way to verify it. Reply here without making external changes.",
    ),
  };
  return (
    <>
      <div>
        <b>{msg("Responsibilities")}</b>
        <p>{role}</p>
      </div>
      {skills.length > 0 && (
        <label>
          {msg("Skill to copy")}
          <select
            aria-label={msg("Skill to copy")}
            value={skill?.name ?? ""}
            onChange={(e) => select(e.target.value)}
          >
            {skills.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
            <option value="">{msg("Role only")}</option>
          </select>
        </label>
      )}
      {!skill && (
        <small>
          {msg(
            "No skill copied. Start with editable checks for a finished task.",
          )}
        </small>
      )}
      <div>
        <b>{draft.skill.name}</b>
        <p>{draft.skill.instructions}</p>
      </div>
      <button
        type="button"
        className="primary"
        disabled={disabled}
        onClick={() => choose(bot.name, draft)}
      >
        {msg("Use this setup")}
      </button>
    </>
  );
}

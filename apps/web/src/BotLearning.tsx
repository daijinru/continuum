import React from "react";
import {
  preferences,
  preferenceLabels,
  preferenceKind,
  type BotDetail,
} from "../../../packages/contracts/src/bots.ts";
import { Action, Form, api, dt, field } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function LearnedMark({
  bot,
  message,
}: {
  bot: BotDetail;
  message: string;
}) {
  const fact = bot.learning?.facts.find((f) => f.message === message);
  return bot.learning?.enabled && fact && !fact.edited ? (
    <small>
      {msg(
        "Learned for this Bot · {0}",
        msg(preferenceLabels[fact.preference]),
      )}
    </small>
  ) : null;
}

export function BotLearning({ bot }: { bot: BotDetail }) {
  if (!bot.learning) return null;
  const { enabled, facts, version } = bot.learning;
  const save = (action: object) =>
    api("/bots/" + bot.id + "/learning", { version, ...action });
  return (
    <details className="bot-learning">
      <summary>
        {msg("Learn private preferences")}
        <small>
          {enabled ? msg("On · {0} saved", facts.length) : msg("Learning off")}
        </small>
      </summary>
      <p>
        {msg(
          "Only this Bot’s private chats. Say “From now on, reply in English” or “I prefer short replies” in a separate message. Learns language, length, order and format.",
        )}
      </p>
      <Action run={() => save({ enabled: !enabled })}>
        {msg(enabled ? "Pause learning and use" : "Enable learning")}
      </Action>
      {!enabled && !!facts.length && (
        <p>
          {msg(
            "Paused. Saved choices are kept but will not be applied to new runs.",
          )}
        </p>
      )}
      {enabled && !facts.length && (
        <small>{msg("No preferences learned yet.")}</small>
      )}
      {facts.map((f) => (
        <Form
          key={f.seq + "-" + version}
          onSubmit={async (data) => {
            await save({
              current: f.preference,
              replace: field(data, "forget") ? null : field(data, "replace"),
            });
          }}
        >
          <small>
            {msg("Learned on {0}", dt(f.learned))}{" "}
            {f.edited && msg("Corrected by you")}{" "}
            {f.thread && (
              <a
                href={[
                  "#bots",
                  bot.id,
                  f.thread,
                  "message",
                  f.seq,
                  f.message,
                  "question",
                ].join("/")}
              >
                {msg("Open conversation message")}
              </a>
            )}
          </small>
          <select
            name="replace"
            aria-label={msg("Correct preference")}
            defaultValue={f.preference}
          >
            {preferences
              .filter((p) => preferenceKind(p) === preferenceKind(f.preference))
              .map((p) => (
                <option key={p} value={p}>
                  {msg(preferenceLabels[p])}
                </option>
              ))}
          </select>
          <div className="row">
            <button type="submit">{msg("Save preference")}</button>
            <button type="submit" name="forget" value="1">
              {msg("Forget memory")}
            </button>
          </div>
        </Form>
      ))}
    </details>
  );
}

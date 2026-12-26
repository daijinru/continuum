import React from "react";
import type { BotDetail } from "../../../packages/contracts/src/bots.ts";
import { Action, Form, api, dt, field } from "./lib.tsx";
import { msg } from "./i18n.ts";

export function BotStudy({ bot }: { bot: BotDetail }) {
  if (!bot.study || bot.conversation.archived) return null;
  const { enabled, version, shared, items, failed } = bot.study;
  const save = (patch: object) =>
    api("/bots/" + bot.id + "/study", {
      thread: bot.conversation.id,
      version,
      ...patch,
    });
  return (
    <details className="bot-learning bot-study">
      <summary>
        {msg("Project knowledge and habits")}
        <small>
          {enabled ? msg("On · {0} saved", items.length) : msg("Learning off")}
        </small>
      </summary>
      <p>
        {msg(
          "Applies to all private chats with this Bot. Main Bot uses model quota to summarize up to six new user messages at a time. Habits require two messages.",
        )}
      </p>
      <p>
        {shared
          ? msg("Shared across this Bot’s private topics for its one project.")
          : msg(
              "Separate by topic unless the Bot has exactly one working folder.",
            )}{" "}
        {msg("Changing folders or permissions clears these notes.")}
      </p>
      <Action run={() => save({ enabled: !enabled })}>
        {msg(
          enabled
            ? "Pause project learning and use"
            : "Enable project learning",
        )}
      </Action>
      {enabled && failed && (
        <small role="status">
          {msg("Could not verify the last summary. No new note saved.")}
        </small>
      )}
      {enabled && !items.length && (
        <small>
          {msg("New knowledge appears after a successful conversation.")}
        </small>
      )}
      {items.map((item) => (
        <Form
          key={item.id + item.learned + item.edited}
          onSubmit={async (f) => {
            await save({
              id: item.id,
              summary: field(f, "forget") ? null : field(f, "summary"),
            });
          }}
        >
          <small>
            {msg(item.kind === "project" ? "Project fact" : "Work habit")} ·{" "}
            {dt(item.learned)} {item.edited && msg("Corrected by you")}
          </small>
          <label>
            {item.topic}
            <textarea
              name="summary"
              rows={2}
              minLength={4}
              maxLength={180}
              defaultValue={item.summary}
            />
          </label>
          <div className="row">
            {item.sources.map((s, i) => (
              <a
                key={s.seq}
                href={[
                  "#bots",
                  bot.id,
                  s.thread,
                  "message",
                  s.seq,
                  s.message,
                  "question",
                ].join("/")}
              >
                {msg("Source {0}", i + 1)}
              </a>
            ))}
          </div>
          <div className="row">
            <button type="submit">{msg("Save correction")}</button>
            <button type="submit" formNoValidate name="forget" value="1">
              {msg("Forget memory")}
            </button>
          </div>
        </Form>
      ))}
    </details>
  );
}

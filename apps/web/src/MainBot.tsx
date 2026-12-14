import React, { useState } from "react";
import { BotFolders } from "./BotFolders.tsx";
import { Bot } from "lucide-react";
import type { MainBot } from "../../../packages/contracts/src/bots.ts";
import { api, Form, Modal, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

function Executor({
  bot,
  chat,
  onProvider,
}: {
  bot: MainBot;
  chat: boolean;
  onProvider?: (value: string) => void;
}) {
  const key = chat ? "chatProvider" : "workProvider";
  const model = chat ? "chatModel" : "workModel";
  const [provider, set] = useState<string>(bot[key]);
  return (
    <div className="bot-limits">
      <label>
        {msg(chat ? "Chat and Trending filtering" : "New assignments")}
        <select
          name={key}
          value={provider}
          onChange={(e) => {
            set(e.target.value);
            onProvider?.(e.target.value);
          }}
        >
          <option value="codex">Codex</option>
          <option value="claude">
            {chat ? "Claude Code" : msg("Claude Code · File tools only")}
          </option>
        </select>
      </label>
      <label>
        {msg(chat ? "Chat model" : "Work model")}
        <input
          key={provider}
          name={model}
          placeholder={msg("Automatic model")}
          defaultValue={bot[key] === provider ? bot[model] : ""}
          maxLength={128}
        />
      </label>
    </div>
  );
}

function Settings({ close }: { close: () => void }) {
  const { data: bot, error } = useData<MainBot>("/main-bot");
  if (!bot) return <Status error={error} />;
  return <Editor bot={bot} close={close} />;
}

function Editor({ bot, close }: { bot: MainBot; close: () => void }) {
  const [folders, setFolders] = useState(bot.folders);
  const [provider, setProvider] = useState<string>(bot.workProvider);
  return (
    <Form
      onSubmit={async (f) => {
        await api(
          "/main-bot",
          {
            ...Object.fromEntries(f),
            folders,
            dailyRuns: Number(f.get("dailyRuns")),
            dailyTokens: Number(f.get("dailyTokens")),
          },
          "PATCH",
        );
        close();
      }}
    >
      <p className="muted">
        {msg(
          "Main Bot answers in this chat, handles new assignments and can delegate to other Bots.",
        )}
      </p>
      <label>
        {msg("Responsibilities")}
        <textarea
          rows={2}
          maxLength={1000}
          name="role"
          defaultValue={bot.role}
          placeholder={msg(
            "For example, help me plan and review engineering work.",
          )}
        />
      </label>
      <label>
        {msg("Bot memory")}
        <textarea
          rows={2}
          maxLength={4000}
          name="memory"
          defaultValue={bot.memory}
          placeholder={msg(
            "Working preferences for this Bot. Leave out passwords and keys.",
          )}
        />
      </label>
      <Executor bot={bot} chat />
      <Executor bot={bot} chat={false} onProvider={setProvider} />
      <small>
        {msg(
          "Use a model ID supported by the selected CLI, or leave it blank. Existing assignments keep their executor.",
        )}
      </small>
      <BotFolders
        folders={folders}
        change={setFolders}
        claude={provider === "claude"}
        main
      />
      <section className="main-bot-usage">
        <strong>
          {msg(
            "Today · {0} runs · {1} tokens",
            bot.todayRuns,
            bot.todayTokens?.toLocaleString() ?? "—",
          )}
        </strong>
        <small>
          {msg(
            "Chat and filtering · {0} · Assignment runs · {1}",
            bot.todayChat,
            bot.todayRuns - bot.todayChat,
          )}
        </small>
        <div className="bot-limits">
          <label>
            {msg("Daily run limit")}
            <input
              type="number"
              name="dailyRuns"
              required
              min={0}
              max={1000000}
              defaultValue={bot.dailyRuns}
            />
          </label>
          <label>
            {msg("Daily token threshold")}
            <input
              type="number"
              name="dailyTokens"
              required
              min={0}
              max={1000000000000}
              defaultValue={bot.dailyTokens}
            />
          </label>
        </div>
        <small>
          {msg(
            "Each chat or filtering call and each Main Bot work run counts once. One message may use several calls. Other Bots have their own limits.",
          )}
        </small>
        <small>
          {msg(
            "Zero means unlimited. Reported tokens only block new runs. Active runs can exceed the threshold.",
          )}
        </small>
      </section>
      <div className="actions">
        <button className="primary">{msg("Save settings")}</button>
      </div>
    </Form>
  );
}

export function MainBotButton() {
  const [open, set] = useState(false);
  return (
    <>
      <button
        className="main-bot-button"
        aria-label={msg("Main Bot settings")}
        title={msg("Main Bot settings")}
        onClick={() => set(true)}
      >
        <Bot size={16} />
        <span>{msg("Main Bot")}</span>
      </button>
      {open && (
        <Modal title={msg("Main Bot settings")} close={() => set(false)}>
          <Settings close={() => set(false)} />
        </Modal>
      )}
    </>
  );
}

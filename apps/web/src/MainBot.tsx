import { defaultAccess } from "../../../packages/contracts/src/bots.ts";
import { BotConnectors } from "./BotConnectors.tsx";
import { BotAccessSettings } from "./BotAccess.tsx";
import { BotSkills, checkedSkills } from "./BotSkills.tsx";
import React, { useState } from "react";
import { BotFolders } from "./BotFolders.tsx";
import { BotActions, DailyLimits } from "./BotSettings.tsx";
import { Bot, ChartNoAxesColumn, UserRound } from "lucide-react";
import type { MainBot } from "../../../packages/contracts/src/bots.ts";
import { api, Form, Modal, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { MainExecutor } from "./MainExecutor.tsx";

function Settings({ close }: { close: () => void }) {
  const { data: bot, error } = useData<MainBot>("/main-bot");
  if (!bot) return <Status error={error} />;
  return <Editor bot={bot} close={close} />;
}

function Editor({ bot, close }: { bot: MainBot; close: () => void }) {
  const [extensions,setExtensions]=useState(bot.extensions??[]);
  const [connectors,setConnectors]=useState(bot.connectors??null);
  const [capabilityRevision]=useState(bot.capabilityRevision??0);
  const [access,setAccess]=useState(bot.access??defaultAccess);
  const [skills,setSkills]=useState(bot.skills??[]);
  const [folders, setFolders] = useState(bot.folders);
  const [provider, setProvider] = useState<string>(bot.provider);
  return (
    <Form
      onSubmit={async (f) => {
        await api(
          "/main-bot",
          {
            ...Object.fromEntries(f),
            skills: checkedSkills(skills), access, connectors, extensions, capabilityRevision,
            folders,
            dailyRuns: Number(f.get("dailyRuns")),
            dailyTokens: Number(f.get("dailyTokens")),
          },
          "PATCH",
        );
        close();
      }}
    >
      <div className="bot-fields">
        <section>
          <h3>
            <UserRound size={17} aria-hidden="true" />
            {msg("Bot profile")}
          </h3>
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
          <MainExecutor provider={provider} onChange={setProvider} />
        </section>
        <BotSkills botId={bot.id} value={skills} change={setSkills}/>
        <BotAccessSettings provider={provider} value={access} change={setAccess} extensions={extensions} setExtensions={setExtensions}/>
        <BotConnectors main value={connectors} change={setConnectors}/>
        <BotFolders
          folders={folders}
          change={setFolders}
          claude={provider === "claude"}
          main
        />
        <section>
          <h3>
            <ChartNoAxesColumn size={17} aria-hidden="true" />
            {msg("Usage and limits")}
          </h3>
          <div className="main-bot-usage">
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
          </div>
          <DailyLimits bot={bot} />
          <small>
            {msg(
              "Each chat or filtering call and each Main Bot work run counts once. One message may use several calls. Other Bots have their own limits.",
            )}
          </small>
        </section>
      </div>
      <BotActions close={close} />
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
        <Modal
          className="bot-dialog"
          title={msg("Main Bot settings")}
          close={() => set(false)}
        >
          <Settings close={() => set(false)} />
        </Modal>
      )}
    </>
  );
}

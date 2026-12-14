import React, { useEffect, useRef, useState } from "react";
import { Bot as Robot, Plus, SlidersHorizontal, ArrowUp } from "lucide-react";
import { api, useData, dt, Form, Modal, field, Status, Badge } from "./lib.tsx";
import type { Bot, BotDetail } from "../../../packages/contracts/src/bots.ts";
import { msg } from "./i18n.ts";
import { Markdown } from "./Markdown.tsx";

const provider = (id: string) => (id === "claude" ? "Claude Code" : "Codex");

function Editor({ bot, close }: { bot?: BotDetail; close: () => void }) {
  return (
    <Modal title={msg(bot ? "Edit Bot" : "New Bot")} close={close}>
      <Form
        onSubmit={async (f) => {
          const body = {
            ...Object.fromEntries(f),
            automatic: f.has("automatic"),
            dailyRuns: Number(f.get("dailyRuns")),
            dailyTokens: Number(f.get("dailyTokens")),
          };
          const id = await api(
            bot ? "/bots/" + bot.id : "/bots",
            body,
            bot ? "PATCH" : "POST",
          );
          close();
          location.hash = "bots/" + id;
        }}
      >
        <label>
          {msg("Bot name")}
          <input
            autoFocus
            required
            name="name"
            maxLength={32}
            pattern="[\p{L}\p{N}_\-]+"
            title={msg("Use letters, numbers, hyphens or underscores.")}
            defaultValue={bot?.name}
          />
        </label>
        <label>
          {msg("Responsibilities")}
          <textarea
            required
            name="role"
            maxLength={1000}
            rows={3}
            placeholder={msg(
              "For example, summarize feedback and flag recurring problems.",
            )}
            defaultValue={bot?.role}
          />
        </label>
        <label>
          {msg("Executor")}
          <select name="provider" defaultValue={bot?.provider}>
            <option value="codex">Codex</option>
            <option value="claude">
              {msg("Claude Code · File tools only")}
            </option>
          </select>
        </label>
        <div className="bot-limits">
          <label>
            {msg("Daily run limit")}
            <input
              type="number"
              name="dailyRuns"
              required
              min={0}
              max={1000000}
              defaultValue={bot?.dailyRuns ?? 0}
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
              defaultValue={bot?.dailyTokens ?? 0}
            />
          </label>
        </div>
        <small>
          {msg(
            "Zero means unlimited. Reported tokens only block new runs. Active runs can exceed the threshold.",
          )}
        </small>
        <label className="bot-auto">
          <input
            type="checkbox"
            name="automatic"
            defaultChecked={bot?.automatic}
          />
          {msg("Let main chat assign matching work automatically")}
        </label>
        <label>
          {msg("Bot memory")}
          <textarea
            name="memory"
            rows={4}
            maxLength={4000}
            placeholder={msg(
              "Working preferences for this Bot. Leave out passwords and keys.",
            )}
            defaultValue={bot?.memory}
          />
        </label>
        <p className="muted">
          {msg(
            "Direct chats use a separate folder. Saving changes starts a new session and keeps the history.",
          )}
        </p>
        <button className="primary">
          {msg(bot ? "Save settings" : "Create Bot")}
        </button>
      </Form>
    </Modal>
  );
}

export function BotNavigation({ current }: { current?: string }) {
  const { data } = useData<Bot[]>("/bots");
  const [editing, set] = useState(false);
  return (
    <>
      <div className="workspace-tag bot-label">
        Bots
        <button
          onClick={() => set(true)}
          aria-label={msg("New Bot")}
          title={msg("New Bot")}
        >
          <Plus size={16} />
        </button>
      </div>
      <nav className="bot-links" aria-label="Bots">
        {data?.map((bot) => (
          <a
            key={bot.id}
            href={"#bots/" + bot.id}
            aria-current={current === bot.id ? "page" : undefined}
          >
            <Robot size={17} />
            <span>{bot.name}</span>
          </a>
        ))}
      </nav>
      {editing && <Editor close={() => set(false)} />}
    </>
  );
}

export function BotChat({ id }: { id: string }) {
  const { data: bot, error } = useData<BotDetail>("/bots/" + id);
  const [editing, set] = useState(false);
  const [draft, write] = useState("");
  const pending = useRef({ key: crypto.randomUUID(), text: "" });
  const log = useRef<HTMLDivElement>(null);
  const last = bot?.messages.at(-1);
  const busy =
    last && !["failed", "interrupted", "succeeded"].includes(last.status);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last?.id, last?.status]);
  if (!bot) return <Status error={error} />;
  return (
    <section className="bot-chat">
      <div className="section-head">
        <div>
          <h2>{bot.name}</h2>
          <small>
            {provider(bot.provider)} ·{" "}
            {msg(
              "Today · {0} runs · {1} tokens",
              String(bot.todayRuns) +
                (bot.dailyRuns ? " / " + bot.dailyRuns : ""),
              (bot.todayTokens?.toLocaleString() ?? "—") +
                (bot.dailyTokens
                  ? " / " + bot.dailyTokens.toLocaleString()
                  : ""),
            )}
          </small>
        </div>
        <button onClick={() => set(true)}>
          <SlidersHorizontal size={15} />
          {msg("Edit Bot")}
        </button>
      </div>
      <div className="bot-log" ref={log} role="log">
        {!last && (
          <div className="bot-intro">
            <Robot size={30} />
            <h2>{bot.name}</h2>
            <p>{bot.role}</p>
          </div>
        )}
        {bot.messages.map((m) => (
          <article key={m.id}>
            <small>
              {msg("You")} · {dt(m.created)}
            </small>
            <p className="bot-request">{m.content}</p>
            <strong>{bot.name}</strong> <small>{provider(m.provider)}</small>
            {m.run && (
              <>
                {" "}
                · <a href={"#run/" + m.run}>{msg("Run details")}</a>
              </>
            )}
            {m.reply && <Markdown text={m.reply} />}
            {(m.status !== "succeeded" || !m.reply) && (
              <Badge value={m.status} />
            )}
          </article>
        ))}
      </div>
      <Form
        onSubmit={async (f) => {
          const text = field(f, "text").trim();
          if (!text || busy) return;
          if (pending.current.text !== text)
            pending.current = { key: crypto.randomUUID(), text };
          await api("/bots/" + id + "/messages", pending.current);
          pending.current = { key: crypto.randomUUID(), text: "" };
          write("");
        }}
      >
        <div className="bot-compose">
          <textarea
            name="text"
            value={draft}
            maxLength={4000}
            rows={2}
            aria-label={msg("Message {0}", bot.name)}
            placeholder={msg("Message {0}", bot.name)}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !e.shiftKey
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            className="primary"
            aria-label={msg("Send")}
            disabled={busy || !draft.trim()}
          >
            <ArrowUp size={17} />
          </button>
        </div>
      </Form>
      {editing && <Editor bot={bot} close={() => set(false)} />}
    </section>
  );
}

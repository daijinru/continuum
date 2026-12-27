import React, { useRef, useState } from "react";
import {
  ArrowRight,
  CalendarRange,
  ClipboardCheck,
  FileSpreadsheet,
  RotateCcw,
  WandSparkles,
} from "lucide-react";
import { avatars } from "../../../packages/contracts/src/bot-avatars.ts";
import { defaultAccess } from "../../../packages/contracts/src/bots.ts";
import {
  botProposal,
  type BotProposal,
  type CreatorResponse,
} from "../../../packages/contracts/src/bot-creator.ts";
import { api, useApp, useData } from "./lib.tsx";
import { draftKey, saveDraft } from "./ChatDrafts.tsx";
import { NewBot } from "./Bots.tsx";
import { useSendShortcut } from "./SendShortcut.tsx";
import { msg } from "./i18n.ts";
import "./bot-creator.css";

type Provider = "codex" | "claude";
// Local choices never enter the prompt or get overwritten by a revision.
type Options = { provider: Provider; automatic: boolean; writable: boolean };
const defaults: Options = {
  provider: "codex",
  automatic: false,
  writable: false,
};
type Turn = { message: string; answer: CreatorResponse };
const executor = (id: Provider) => (id === "codex" ? "Codex" : "Claude Code");

const examples = [
  [
    FileSpreadsheet,
    "Check expenses",
    "Check expense tables for duplicate receipts and incorrect totals. Give me a list of exceptions.",
  ],
  [
    ClipboardCheck,
    "Review changes",
    "Review code changes without editing. Rank issues by impact and cite the relevant files and tests.",
  ],
  [
    CalendarRange,
    "Plan events",
    "Turn notes from teams in different time zones into a CSV schedule and call out overlaps.",
  ],
] as const;

// Keep the current design when switching pages. It has no Bot ID, private
// thread or work queue. Only the explicitly confirmed profile is durable.
export function BotCreator({ active }: { active: boolean }) {
  const [turn, setTurn] = useState<Turn>();
  const [text, write] = useState("");
  const [options, setOptions] = useState(defaults);
  const [busy, setBusy] = useState<"design" | "save">();
  const [error, fail] = useState("");
  const { update, notice } = useApp();
  const draft = turn?.answer.draft;
  const valid = !draft || botProposal.safeParse(draft).success;

  function reset() {
    setTurn(undefined);
    write("");
    setOptions(defaults);
    fail("");
  }

  async function design(using: Provider) {
    const message = text.trim();
    if (!message || busy || !valid) return;
    setBusy("design");
    fail("");
    try {
      const context = draft
        ? { draft }
        : turn
          ? { request: turn.message, question: turn.answer.reply }
          : undefined;
      const answer: CreatorResponse = await api("/bot-creator/draft", {
        message,
        context,
        provider: using,
      });
      if (!draft) setOptions({ ...defaults, provider: using });
      setTurn({ message, answer });
      write("");
      if (location.hash === "#bot-creator") window.scrollTo(0, 0);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      update();
      setBusy(undefined);
    }
  }

  async function create() {
    if (!draft || busy || text.trim() || !valid) return;
    setBusy("save");
    fail("");
    try {
      const { name, avatar, role, skill, firstTask } = botProposal.parse(draft);
      const id: string = await api("/bots", {
        name,
        avatar,
        role,
        provider: options.provider,
        automatic: options.automatic,
        skills: [{ ...skill, enabled: true }],
        connectors: [],
        access: {
          ...defaultAccess,
          desktop: false,
          readOnly: !options.writable,
        },
      });
      reset();
      update();
      // saveBot gives the first private topic the new Bot's ID.
      try {
        saveDraft(draftKey("bot", id), firstTask);
      } catch {
        notice(msg("Bot created. The first draft could not be stored."));
      }
      if (location.hash === "#bot-creator") location.hash = "bots/" + id;
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  if (!active) return null;
  return (
    <main className="creator">
      <div className="creator-top">
        <span>
          <WandSparkles size={17} />
          {draft ? msg("Review your Bot") : msg("Describe the job")}
        </span>
        {turn && (
          <button type="button" onClick={reset} disabled={!!busy}>
            <RotateCcw size={14} />
            {msg("Start over")}
          </button>
        )}
      </div>
      {turn ? (
        <>
          <div className="creator-request">{turn.message}</div>
          <div className="creator-reply" role="status">
            <WandSparkles size={18} />
            {turn.answer.reply}
          </div>
          {draft ? (
            <Proposal
              draft={draft}
              disabled={!!busy}
              options={options}
              setOptions={setOptions}
              change={(patch) => {
                fail("");
                setTurn({
                  ...turn,
                  answer: {
                    ...turn.answer,
                    draft: { ...draft, ...patch },
                    choices: [],
                  },
                });
              }}
            />
          ) : (
            <div className="creator-choices">
              {turn.answer.choices.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!!busy}
                  onClick={() => write(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="creator-intro">
          <h1>{msg("What should your new Bot do?")}</h1>
          <p>
            {msg(
              "Describe a typical task. I'll draft a role, a reusable skill and a first message for you to try.",
            )}
          </p>
        </div>
      )}
      <Composer
        text={text}
        write={write}
        send={design}
        first={!turn}
        revising={!!draft}
        busy={!!busy}
        valid={valid}
      />
      {busy === "design" && <p role="status">{msg("Preparing your Bot…")}</p>}
      {!valid && (
        <p className="error" role="alert">
          {msg(
            "Complete all fields. Use letters, numbers, hyphens or underscores for the Bot name.",
          )}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <div className="creator-confirm">
          <div>
            <label>
              <input
                type="checkbox"
                disabled={!!busy}
                checked={options.writable}
                onChange={(e) =>
                  setOptions({ ...options, writable: e.target.checked })
                }
              />
              {msg("Allow writing files in the task folder")}
            </label>
            <small>
              {text.trim()
                ? msg("Update the draft or clear your changes before creating.")
                : draft.output === "files" && !options.writable
                  ? msg(
                      "Enable writing to produce files. The first task stays in drafts.",
                    )
                  : msg("The first task opens as an unsent private draft.")}
            </small>
          </div>
          <button
            type="button"
            className="primary"
            disabled={!valid || !!busy || !!text.trim()}
            onClick={create}
          >
            {msg("Create and open chat")}
            <ArrowRight size={16} />
          </button>
        </div>
      )}
    </main>
  );
}

function Composer({
  text,
  write,
  send,
  first,
  revising,
  busy,
  valid,
}: {
  text: string;
  write: (s: string) => void;
  send: (provider: Provider) => void;
  first: boolean;
  revising: boolean;
  busy: boolean;
  valid: boolean;
}) {
  const { data, error } = useData<{ provider: Provider }>("/main-bot");
  const shortcut = useSendShortcut("bot");
  const input = useRef<HTMLTextAreaElement>(null);
  const [manual, open] = useState(false);
  const disabled = !data || !text.trim() || busy || !valid;
  return (
    <>
      <form
        className="creator-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) send(data.provider);
        }}
      >
        <textarea
          ref={input}
          autoFocus={first}
          rows={first ? 4 : 2}
          disabled={busy}
          maxLength={2000}
          aria-label={msg(
            revising ? "Describe changes" : "Message Bot Creator",
          )}
          placeholder={
            first
              ? msg(
                  "For example, turn meeting notes into a list of owners, deadlines and open questions.",
                )
              : revising
                ? msg(
                    "What should I change? You can also edit the fields above.",
                  )
                : msg("Choose a suggestion or write your own answer.")
          }
          value={text}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => shortcut.onKeyDown(e, disabled)}
        />
        <div>
          <small>
            {data
              ? msg("Uses Main Bot's quota · {0}", executor(data.provider))
              : error || msg("Loading local records…")}
          </small>
          <button
            className={revising ? "" : "primary"}
            disabled={disabled}
            title={shortcut.title}
          >
            {msg(revising ? "Update draft" : "Draft a Bot")}
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
      {first && (
        <>
          <div className="creator-examples">
            {examples.map(([Icon, title, value]) => (
              <button
                type="button"
                key={title}
                disabled={busy}
                onClick={() => {
                  write(msg(value));
                  input.current?.focus();
                }}
              >
                <Icon size={18} />
                <b>{msg(title)}</b>
                <span>{msg(value)}</span>
              </button>
            ))}
          </div>
          <div className="creator-manual">
            <small>
              {msg(
                "Leave out credentials and private data. Nothing is created until you confirm.",
              )}
            </small>
            <button type="button" disabled={busy} onClick={() => open(true)}>
              {msg("Create manually")}
            </button>
          </div>
          {manual && <NewBot close={() => open(false)} />}
        </>
      )}
    </>
  );
}

function Proposal({
  draft,
  change,
  disabled,
  options,
  setOptions,
}: {
  draft: BotProposal;
  change: (patch: Partial<BotProposal>) => void;
  disabled: boolean;
  options: Options;
  setOptions: (value: Options) => void;
}) {
  return (
    <fieldset className="creator-proposal" disabled={disabled}>
      <legend>{msg("Bot draft")}</legend>
      <div className="creator-identity">
        <label>
          {msg("Bot avatar")}
          <select
            value={draft.avatar}
            onChange={(e) =>
              change({ avatar: avatars[e.target.selectedIndex] })
            }
          >
            {avatars.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label>
          {msg("Bot name")}
          <input
            value={draft.name}
            maxLength={32}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          {msg("Executor")}
          <select
            aria-label={msg("Executor")}
            value={options.provider}
            onChange={(e) =>
              setOptions({ ...options, provider: e.target.value as Provider })
            }
          >
            <option value="codex">Codex</option>
            <option value="claude">Claude Code</option>
          </select>
        </label>
      </div>
      <label>
        {msg("Responsibilities")}
        <textarea
          rows={2}
          value={draft.role}
          maxLength={1000}
          onChange={(e) => change({ role: e.target.value })}
        />
      </label>
      <label>
        {msg("Skill name")}
        <input
          value={draft.skill.name}
          maxLength={48}
          onChange={(e) =>
            change({ skill: { ...draft.skill, name: e.target.value } })
          }
        />
      </label>
      <label>
        {msg("Working instructions")}
        <textarea
          rows={3}
          value={draft.skill.instructions}
          maxLength={1200}
          onChange={(e) =>
            change({ skill: { ...draft.skill, instructions: e.target.value } })
          }
        />
      </label>
      <label>
        {msg("First task")}
        <textarea
          rows={2}
          value={draft.firstTask}
          maxLength={1000}
          onChange={(e) => change({ firstTask: e.target.value })}
        />
      </label>
      <div className="creator-access">
        <label>
          <input
            type="checkbox"
            checked={options.automatic}
            onChange={(e) =>
              setOptions({ ...options, automatic: e.target.checked })
            }
          />
          {msg(
            "Let main chat assign matching work and form teams automatically",
          )}
        </label>
        <small>
          {msg(
            "Starts in a separate folder with no connected sources. You can change access in Bot settings.",
          )}
        </small>
      </div>
    </fieldset>
  );
}

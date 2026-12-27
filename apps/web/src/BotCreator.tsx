import React, { useRef, useState } from "react";
import { ArrowRight, RotateCcw, WandSparkles } from "lucide-react";
import { avatars } from "../../../packages/contracts/src/bot-avatars.ts";
import { defaultAccess } from "../../../packages/contracts/src/bots.ts";
import {
  botProposal,
  type BotProposal,
  type CreatorResponse,
} from "../../../packages/contracts/src/bot-creator.ts";
import { api, useApp, useData } from "./lib.tsx";
import { draftKey, saveDraft } from "./ChatDrafts.tsx";
import { CreatorExamples } from "./CreatorExamples.tsx";
import { CreatorRevisions } from "./CreatorRevisions.tsx";
import {
  emptyDesign,
  remember,
  useCreatorDraft,
  type Options,
} from "./creator-draft.ts";
import { TemplatePicker } from "./CreatorTemplate.tsx";
import { NewBot } from "./Bots.tsx";
import { useSendShortcut } from "./SendShortcut.tsx";
import { msg } from "./i18n.ts";
import "./bot-creator.css";

type Provider = Options["provider"];
const executor = (id: Provider) => (id === "codex" ? "Codex" : "Claude Code");

const requestLimit = 2000;

export function BotCreator({ active }: { active: boolean }) {
  const { value, set, unsaved } = useCreatorDraft();
  const { turn, options, history = [], reanswer } = value;
  const snapshot = turn?.answer.draft
    ? {
        message: turn.message,
        draft: turn.answer.draft,
        clarification: turn.clarification,
      }
    : undefined;
  // Keep an unsent revision separate while trying another answer.
  const brief = snapshot?.clarification;
  const revisiting = !!brief && reanswer !== undefined;
  const shown = revisiting
    ? { message: brief.request, answer: brief.question }
    : turn;
  const text = revisiting ? reanswer : value.text;
  const write = (text: string) =>
    set(revisiting ? { ...value, reanswer: text } : { ...value, text });
  const setOptions = (options: Options) => set({ ...value, options });
  const [busy, setBusy] = useState<"design" | "save">();
  const [error, fail] = useState("");
  const { update, notice } = useApp();
  const draft = shown?.answer.draft;
  const valid = !draft || botProposal.safeParse(draft).success;

  function change(patch: Partial<BotProposal>) {
    if (!turn || !draft || busy) return;
    fail("");
    set({
      ...value,
      turn: {
        ...turn,
        answer: { ...turn.answer, draft: { ...draft, ...patch }, choices: [] },
      },
    });
  }

  function reset() {
    set(emptyDesign);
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
        : shown
          ? { request: shown.message, question: shown.answer.reply }
          : undefined;
      const answer: CreatorResponse = await api("/bot-creator/draft", {
        message,
        context,
        provider: using,
      });
      // Apply this after generation. A replacement answer never needs to
      // include the old draft or its name in the model request.
      if (options.keepName && snapshot && answer.draft)
        answer.draft.name = snapshot.draft.name;
      const clarification =
        shown?.answer.draft === null
          ? { request: shown.message, question: shown.answer, answer: message }
          : brief;
      set({
        text: revisiting ? value.text : "",
        turn: { message, answer, clarification },
        history: snapshot ? remember(snapshot, history) : undefined,
        options: snapshot
          ? options
          : { ...emptyDesign.options, provider: using },
      });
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
        privateStarter: options.keepStarter ? firstTask : undefined,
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
        {(turn || text) && (
          <button type="button" onClick={reset} disabled={!!busy}>
            <RotateCcw size={14} />
            {msg("Start over")}
          </button>
        )}
      </div>
      {unsaved && (
        <p role="status">
          {msg("Tab storage unavailable. Refreshing may clear this design.")}
        </p>
      )}
      {shown ? (
        <>
          {brief &&
            (revisiting ? (
              <div className="creator-brief">
                <p>
                  {msg(
                    "Only the original request, question and new answer go to the model. You can restore this draft and keep your unsent changes.",
                  )}
                </p>
                {options.keepName && snapshot?.draft.name && (
                  <p>
                    {msg(
                      "The new draft will keep the name {0}.",
                      snapshot.draft.name,
                    )}
                  </p>
                )}
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    fail("");
                    set({ ...value, reanswer: undefined });
                  }}
                >
                  {msg("Back to current draft")}
                </button>
              </div>
            ) : (
              <details className="creator-brief">
                <summary>{msg("Original request and answer")}</summary>
                <dl>
                  <dt>{msg("Original request")}</dt>
                  <dd>{brief.request}</dd>
                  <dt>{msg("Creator's question")}</dt>
                  <dd>{brief.question.reply}</dd>
                  <dt>{msg("Your answer")}</dt>
                  <dd>{brief.answer}</dd>
                </dl>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    fail("");
                    set({ ...value, reanswer: brief.answer });
                    window.scrollTo(0, 0);
                  }}
                >
                  {msg("Answer again")}
                </button>
              </details>
            ))}
          <div className="creator-request">{shown.message}</div>
          <div className="creator-reply" role="status">
            <WandSparkles size={18} />
            {shown.answer.reply}
          </div>
          {draft && snapshot && history.length > 0 && (
            <CreatorRevisions
              current={snapshot}
              versions={history}
              disabled={!!busy}
              change={change}
              restore={(version) => {
                fail("");
                set({
                  ...value,
                  turn: {
                    message: version.message,
                    clarification: version.clarification,
                    answer: {
                      choices: [],
                      draft: version.draft,
                      reply: msg(
                        "Earlier draft restored. The version you replaced is in the history.",
                      ),
                    },
                  },
                  history: remember(
                    snapshot,
                    history.filter((v) => v !== version),
                  ),
                });
              }}
            />
          )}
          {draft ? (
            <Proposal
              draft={draft}
              disabled={!!busy}
              options={options}
              setOptions={setOptions}
              change={change}
            />
          ) : (
            <div className="creator-choices">
              {shown.answer.choices.map((choice, i) => {
                const answer =
                  typeof choice === "string"
                    ? choice
                    : choice.label + "\n" + choice.description;
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={text === answer}
                    disabled={!!busy}
                    onClick={() => write(answer)}
                  >
                    {typeof choice === "string" ? (
                      choice
                    ) : (
                      <>
                        <b>{choice.label}</b>
                        <span>{choice.description}</span>
                      </>
                    )}
                  </button>
                );
              })}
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
        reuse={(source, draft, provider) => {
          set({
            text,
            options: { ...emptyDesign.options, provider },
            turn: {
              message: msg("Start from {0}", source),
              answer: {
                draft,
                choices: [],
                reply: msg(
                  "Independent draft. Review the text before asking the model for changes.",
                ),
              },
            },
          });
          fail("");
          window.scrollTo(0, 0);
        }}
        first={!turn}
        revising={!!draft}
        reanswering={revisiting}
        busy={!!busy}
        valid={valid && (!revisiting || text.trim() !== brief.answer)}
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
  reuse,
  first,
  revising,
  reanswering,
  busy,
  valid,
}: {
  text: string;
  write: (s: string) => void;
  send: (provider: Provider) => void;
  reuse: (source: string, draft: BotProposal, provider: Provider) => void;
  first: boolean;
  revising: boolean;
  reanswering: boolean;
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
          maxLength={requestLimit}
          aria-label={msg(
            reanswering
              ? "New answer"
              : revising
                ? "Describe changes"
                : "Message Bot Creator",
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
            {msg(
              reanswering
                ? "Draft from new answer"
                : revising
                  ? "Update draft"
                  : "Draft a Bot",
            )}
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
      {first && (
        <>
          <CreatorExamples
            text={text}
            limit={requestLimit}
            disabled={busy}
            fill={(next) => {
              write(next);
              input.current?.focus();
            }}
          />
          <div className="creator-manual">
            <small>
              {msg(
                "Leave out credentials and private data. Nothing is created until you confirm.",
              )}
            </small>
            <TemplatePicker
              disabled={busy || !data}
              choose={(source, draft) =>
                data && reuse(source, draft, data.provider)
              }
            />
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
      <label className="creator-keep-name">
        <input
          type="checkbox"
          checked={!!options.keepName}
          onChange={(e) =>
            setOptions({ ...options, keepName: e.target.checked })
          }
        />
        {msg("Keep this name for revisions and new answers")}
      </label>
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
            checked={!!options.keepStarter}
            onChange={(e) =>
              setOptions({ ...options, keepStarter: e.target.checked })
            }
          />
          {msg("Keep the first task as a private chat example")}
        </label>
        <small>
          {msg(
            "This saves the example on this device for new chats with this Bot. Leave out private data.",
          )}
        </small>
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

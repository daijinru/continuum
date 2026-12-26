import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Clock3,
  File,
  Folder,
  Settings2,
  UsersRound,
  X,
} from "lucide-react";
import type { VirtuosoHandle } from "react-virtuoso";
import type { Bot, BotDetail } from "../../../packages/contracts/src/bots.ts";
import type { BotSchedule } from "../../../packages/contracts/src/outputs.ts";
import { ProjectUpdates } from "./ProjectUpdates.tsx";
import { BotStudy } from "./BotStudy.tsx";
import { BotLearning } from "./BotLearning.tsx";
import { Routines } from "./Routines.tsx";
import { BriefEditor } from "./TaskBrief.tsx";
import { FileSearchButton } from "./FileSearch.tsx";
import { sourceSummary } from "./BotConnectors.tsx";
import { accessSummary } from "./BotAccess.tsx";
import { messagePreview } from "./team-summary.ts";
import { msg } from "./i18n.ts";
import {
  Badge,
  statusLabel,
  dt,
  Modal,
  Status,
  useData,
  type Data,
} from "./lib.tsx";
import { MainBotButton } from "./MainBot.tsx";
import { DetailsSearch, matchPreview } from "./DetailsSearch.tsx";
import { MessageSearch, type MessageHit } from "./MessageSearch.tsx";

export const DetailsState = createContext({
  open: false,
  set: (_open: boolean) => {},
});
type Props = {
  scope: "main" | "group" | "bot";
  id?: string;
  rows: Data[];
  list: RefObject<VirtuosoHandle | null>;
  reveal: (hit: MessageHit) => void;
  bot?: BotDetail;
  members?: Bot[];
  edit?: () => void;
};
export function ChatDetails(props: Props) {
  const { open, set } = useContext(DetailsState);
  const [find, focusSearch] = useState(0);
  const archived = props.bot?.conversation.archived;
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== "f" ||
        e.shiftKey ||
        e.altKey ||
        e.isComposing ||
        e.defaultPrevented ||
        archived ||
        document.querySelector("dialog[open]:not(.details-drawer)")
      )
        return;
      e.preventDefault();
      set(true);
      focusSearch((n) => n + 1);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [set, archived]);
  useEffect(() => {
    if (!open) focusSearch(0);
  }, [open]);
  return open ? (
    <Panel key={props.id} {...props} find={find} close={() => set(false)} />
  ) : null;
}

function Panel({
  close,
  find,
  ...props
}: Props & {
  close: () => void;
  find: number;
}) {
  const [tab, select] = useState("activity");
  const [librarySearch, setLibrarySearch] = useState("");
  const query = librarySearch.trim();
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!find) return;
    select("activity");
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [find]);
  const [narrow, change] = useState(
    () => window.matchMedia("(max-width: 1160px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1160px)");
    const resize = () => change(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  function jump(index: number) {
    if (narrow) close();
    requestAnimationFrame(() =>
      props.list.current?.scrollToIndex({ index, align: "start" }),
    );
  }
  const tabs = [
    ["activity", Activity, msg("Recent activity")],
    ["library", BookOpen, msg("Library")],
    [
      "controls",
      props.members ? UsersRound : Settings2,
      props.members ? msg("Members") : msg("Bot settings"),
    ],
  ] as const;
  const content = (
    <div className="details-body">
      <div className="details-tabs">
        {tabs.map(([key, Icon, label]) => (
          <button
            key={key}
            aria-pressed={tab === key}
            onClick={() => select(key)}
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </div>
      <div
        key={tab}
        className="details-scroll"
        onKeyDown={(e) => {
          if (e.target !== input.current || e.nativeEvent.isComposing) return;
          if (e.key !== "Enter" && e.key !== "ArrowDown") return;
          const first = e.currentTarget.querySelector<HTMLButtonElement>(
            ".message-match button",
          );
          if (!first) return;
          e.preventDefault();
          if (e.key === "Enter") first.click();
          else first.focus();
        }}
      >
        {tab === "controls" ? (
          <>
          {props.scope !== "main" && props.id && !props.bot?.conversation.archived &&
            <BriefEditor key={props.id} scope={props.scope} id={props.id} />}
          <Controls
            {...props}
            edit={() => {
              close();
              props.edit?.();
            }}
          />
          </>
        ) : tab === "library" ? (
          <>
            <DetailsSearch
              label={msg("Search files and deliveries")}
              value={librarySearch}
              change={setLibrarySearch}
            />
            <Files {...props} query={query} />
            <h3>{msg("Recent deliveries")}</h3>
            <Recent {...props} jump={jump} results query={query} />
          </>
        ) : (
          <>
            {!props.bot?.conversation.archived && (
              <DetailsSearch
                label={msg("Find in conversation")}
                inputRef={input}
                maxLength={160}
                value={search}
                change={setSearch}
              />
            )}
            {search.trim() && !props.bot?.conversation.archived ? (
              <MessageSearch
                key={search.trim()}
                scope={props.scope}
                id={props.id}
                query={search.trim()}
                select={(hit) => {
                  if (narrow) close();
                  props.reveal(hit);
                }}
              />
            ) : (
              <Recent {...props} jump={jump} results={false} />
            )}
          </>
        )}
      </div>
    </div>
  );
  if (narrow)
    return (
      <Modal
        title={msg("Conversation details")}
        close={close}
        className="details-drawer"
      >
        {content}
      </Modal>
    );
  return (
    <section
      className="chat-details"
      aria-label={msg("Conversation details")}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="details-title">
        <h2>{msg("Conversation details")}</h2>
        <button aria-label={msg("Close")} onClick={close}>
          <X size={17} />
        </button>
      </div>
      {content}
    </section>
  );
}

export function participationLabel(bot:Bot) {
  const labels=[
    bot.automatic && msg("Available for automatic assignment"),
    bot.volunteers && msg("Group keywords"),
    bot.follow && msg("Group follow-up"),
    bot.contextual && msg("Contextual participation"),
  ].filter(Boolean);
  return labels.join(" · ") || msg("Mention only");
}

function Controls({ bot, members, edit }: Props) {
  if (members)
    return (
      <>
        <h3>{msg("{0} members", members.length)}</h3>
        {members.map((b) => (
          <a
            key={b.id}
            href={"#bots/" + b.id}
            className="details-member"
            title={msg("View private chat")}
          >
            <span>{b.avatar}</span>
            <div>
              <strong>{b.name}</strong>
              <small>
                {participationLabel(b)}
              </small>
            </div>
            <ChevronRight size={15} />
          </a>
        ))}
        <button onClick={edit}>
          <Settings2 size={15} />
          {msg("Member settings")}
        </button>
      </>
    );
  if (!bot)
    return (
      <>
        <h3>{msg("Main Bot")}</h3>
        <p>
          {msg(
            "Main Bot answers in this chat, handles new assignments and can delegate to other Bots.",
          )}
        </p>
        <MainBotButton />
        <BotSchedules />
      </>
    );
  return (
    <>
      <h3>
        {bot.avatar} {bot.name}
      </h3>
      <p>{bot.role}</p>
      <small>
        {bot.provider === "claude" ? "Claude Code" : "Codex"} ·{" "}
        {participationLabel({...bot,volunteers:!!bot.topics?.length})}
      </small>
      <h3>{msg("Tools and permissions")}</h3>
      <p>{accessSummary(bot.provider,bot.access)}</p>
      <small>{msg("Skills")} · {msg("{0} enabled",bot.skills?.filter(s=>s.enabled).length??0)}</small>
      {!!bot.extensions?.length&&bot.provider==="codex"&&<small> · {msg("{0} extensions",bot.extensions.length)}</small>}
      <h3>{msg("Connectors")}</h3>
      <p>{sourceSummary(bot.connectors)}</p>
      <h3>{msg("Working folders")}</h3>
      {bot.folders.length ? (
        bot.folders.map((f) => (
          <div className="details-file" key={f.path}>
            <Folder size={16} />
            <div>
              {f.path}
              <small>
                {bot.provider==="claude" && bot.access?.claudeFiles===false?msg("No file tools"):
                  f.writable&&!bot.access?.readOnly ? msg("Read and write") : msg("Read only")}
              </small>
            </div>
          </div>
        ))
      ) : (
        <p>{msg("Separate folder")}</p>
      )}
      <button onClick={edit}>
        <Settings2 size={15} />
        {msg("Edit Bot")}
      </button>
      <BotLearning bot={bot} />
      <BotStudy bot={bot} />
      <ProjectUpdates bot={bot} />
      {!bot.conversation.archived && <Routines key={bot.conversation.id} bot={bot}/>}
      <BotSchedules botId={bot.id} />
    </>
  );
}

function BotSchedules({ botId }: { botId?: string }) {
  const { data, error } = useData<BotSchedule[]>(
    botId ? "/bots/" + botId + "/schedules" : "/main-bot/schedules",
  );
  return (
    <section aria-label={msg("Scheduled assignments")}>
      <h3>{msg("Scheduled assignments")}</h3>
      {!data ? (
        <Status error={error} />
      ) : !data.length ? (
        <p>{msg("No scheduled assignments for this Bot.")}</p>
      ) : data.map(item => (
        <a key={item.id} className="details-member" href={"#goal/" + item.id}>
          <Clock3 size={16} aria-hidden="true" />
          <div>
            <strong>{item.title}</strong>
            <small>
              {item.state === "active" ? msg("Enabled") : statusLabel(item.state)}
              {item.nextAt && (
                <> · {msg("Next: ")}<time dateTime={item.nextAt}>{dt(item.nextAt)}</time></>
              )}
            </small>
            {item.runStatus && (
              <small>{msg("Current run · {0}", statusLabel(item.runStatus))}</small>
            )}
          </div>
          <ChevronRight size={15} aria-hidden="true" />
        </a>
      ))}
    </section>
  );
}

function Files({ scope, id, query }: Props & { query: string }) {
  const { data, error } = useData(
    "/conversation/library?scope=" +
      scope +
      (id ? "&id=" + encodeURIComponent(id) : ""),
  );
  const needle = query.toLowerCase();
  const files = data?.filter((file) => file.path.toLowerCase().includes(needle));
  return (
    <>
      <h3>{msg("Recorded files")}</h3>
      {!data ? (
        <Status error={error} />
      ) : !data.length ? (
        <p>{msg("No files recorded in this conversation.")}</p>
      ) : !files?.length ? (
        <p role="status">{msg("No matching files")}</p>
      ) : (
        <>
          <small>
            {msg("Latest 100 file records. Open a run to see its source.")}
          </small>
          {files.map((file) => (
            <div className="library-record" key={file.id}>
              <a
                title={file.path}
                className="details-file"
                href={"#run/" + file.run_id}
              >
                <File size={16} />
                <div>
                  <strong>{file.path.split("/").pop()}</strong>
                  <small>
                    {query ? matchPreview(file.path, query) : file.path}
                  </small>
                </div>
                <ArrowUpRight size={14} />
              </a>
              {file.verified && (
                <FileSearchButton path={file.path} artifact={file.id} />
              )}
            </div>
          ))}
        </>
      )}
    </>
  );
}

function Recent({
  rows,
  scope,
  jump,
  results,
  query = "",
}: Props & { jump: (index: number) => void; results: boolean; query?: string }) {
  const entries = [];
  // Bound the work even after paging through a very long history.
  for (
    let i = rows.length - 1;
    i >= Math.max(0, rows.length - 80) && entries.length < 24;
    i--
  ) {
    const row = rows[i];
    if (scope === "main" && row.role !== "assistant") continue;
    const steps: Data[] = row.steps ?? row.team ?? [];
    const status = row.verification?.state ?? row.status ?? row.kind;
    const delivered = ["succeeded", "result", "passed"].includes(status);
    if (results && (!delivered || row.kind === "ack")) continue;
    const text = results
      ? (row.reply ?? row.body)
      : (row.content ??
        row.verification?.reason ??
        (steps.length ? steps.map((s) => "@" + s.name).join(" · ") : row.body));
    if (!text) continue;
    const match = query ? matchPreview(text, query) : null;
    if (query && !match) continue;
    const blocked = [
      "problem",
      "blocked",
      "failed",
      "interrupted",
      "unknown",
      "question",
      "unverified",
    ].includes(status);
    const root = row.root ?? row.teamRoot ?? row.refs?.[0]?.id;
    const label = blocked
      ? msg("Needs attention")
      : delivered
        ? msg("Delivered")
        : status === "running"
          ? msg("Running")
          : steps.length
            ? msg("Team progress")
            : scope !== "main"
              ? statusLabel(status)
              : row.botName || msg("Main Bot");
    entries.push(
      <div key={row.id} className="details-entry" data-blocked={blocked}>
        <small>
          <strong>{label}</strong>
          {dt(row.created)}
        </small>
        <button
          title={msg("Open conversation message")}
          onClick={() => jump(i)}
        >
          <span>
            {match ?? messagePreview(
              text,
              row.teamReporter ?? (results ? steps.at(-1)?.name : undefined),
            )}
          </span>
        </button>
        {!results &&
          steps.map((s, n) => {
            const info = (
              <>
                <span>{s.name}</span>
                {s.status === "waiting" ? (
                  <small>{msg("Waiting for earlier steps")}</small>
                ) : s.status === "question" ? (
                  <small>{msg("Waiting for a reply")}</small>
                ) : (
                  <Badge value={s.status} />
                )}
              </>
            );
            return s.run ? (
              <a key={n} className="details-step" href={"#run/" + s.run}>
                {info}
                <ArrowUpRight size={12} />
              </a>
            ) : (
              <div key={n} className="details-step">
                {info}
              </div>
            );
          })}
        {row.run ? (
          <a href={"#run/" + row.run}>{msg("Run details")} ↗</a>
        ) : root ? (
          <a href={"#goal/" + root}>{msg("View assignment")} ↗</a>
        ) : null}
      </div>,
    );
  }
  if (entries.length) return <>{entries}</>;
  return query ? (
    <p role="status">{msg("No matching deliveries")}</p>
  ) : (
    <p>{msg("Nothing to show yet.")}</p>
  );
}

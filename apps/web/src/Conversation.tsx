import { msg } from "./i18n.ts";
import { chatImageUrl, imageTypes, maxImageBytes, maxImages } from "../../../packages/contracts/src/chat-images.ts";
import { RunProgressList } from "./RunProgressList.tsx";
import { logPage } from "./conversation-log.ts";
import { messageQuote, type ReplyQuote } from "./reply-quote.ts";
import { messageKey } from "./chat-row-state.ts";
import type { VirtuosoHandle } from "react-virtuoso";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { api, useData, type Data } from "./lib.tsx";
import { conversationStorage, outgoingRow, queueMessage, reconcileOutbox, useOutbox } from "./conversation-outbox.ts";
import { tokenTotal } from "./TokenUsage.tsx";
import { ProjectEntry, type ChatProject } from "./ProjectEntry.tsx";
import { CornerUpLeft, X } from "lucide-react";

const ChatHistory = React.lazy(() => import("./ChatHistory.tsx"));

export function Conversation({ focus, live }: { focus?: string; live: boolean }) {
  const { data: settings } = useData<Data>("/settings");
  const outbox = useOutbox();
  const [{ rows: messages, firstIndex }, setHistory] = useState({ rows: [] as Data[], firstIndex: 1 }),
    [more, setMore] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [appliedVersion, setAppliedVersion] = useState<number>();
  useEffect(() => {
    if (appliedVersion !== undefined) logPage("applied", { version: appliedVersion });
  }, [appliedVersion]);
  const [text, setText] = useState(
      () => conversationStorage().getItem("main-draft") || "",
    ),
    [reply, setReply] = useState<Data | null>(() => {
      try { return JSON.parse(conversationStorage().getItem("main-draft-reply") || "null"); }
      catch { return null; }
    }),
    [target, setTarget] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [offline, setOffline] = useState(false);
  const [images, setImages] = useState<{ id: string; size: number }[]>(() => {
    try { return JSON.parse(conversationStorage().getItem("main-draft-images") || "[]"); }
    catch { return []; }
  });
  const [project, setProject] = useState<ChatProject | null>(() => {
    try { return JSON.parse(conversationStorage().getItem("main-draft-project") || "null"); }
    catch { return null; }
  });
  function changeProject(value: ChatProject | null) {
    draftKey.current = crypto.randomUUID();
    setProject(value);
    if (value) conversationStorage().setItem("main-draft-project", JSON.stringify(value));
    else conversationStorage().removeItem("main-draft-project");
  }
  useEffect(() => {
    if (project && reply) {
      const {id,role,kind,created,origin,body} = reply;
      conversationStorage().setItem("main-draft-reply",JSON.stringify({id,role,kind,created,origin,body:body.slice(0,240)}));
    } else conversationStorage().removeItem("main-draft-reply");
  }, [project,reply]);
  const [uploading, setUploading] = useState(false);
  const pasteInFlight = useRef(false);
  function changeImages(next: typeof images) {
    draftKey.current = crypto.randomUUID();
    setImages(next);
    if (next.length) conversationStorage().setItem("main-draft-images", JSON.stringify(next));
    else conversationStorage().removeItem("main-draft-images");
  }
  async function pasteImages(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files).filter(file => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    if (pasteInFlight.current) return;
    setError("");
    if (files.some(file => !imageTypes.includes(file.type))) return setError(msg("Paste a PNG, JPEG, or WebP image."));
    if (images.length + files.length > maxImages) return setError(msg("You can send up to four images per message."));
    if ([...files, ...images].reduce((total, file) => total + file.size, 0) > maxImageBytes)
      return setError(msg("Images in a message can total up to 8 MB."));
    pasteInFlight.current = true;
    setUploading(true);
    try {
      const added = await Promise.all(files.map(async file => {
        const { id } = await api("/conversation/images", file);
        return { id, size: file.size };
      }));
      changeImages([...images, ...added]);
    } catch (err) { setError((err as Error).message); }
    finally { pasteInFlight.current = false; setUploading(false); }
  }
  const draftKey = useRef(crypto.randomUUID()),
    refresh = useRef<() => void>(() => {}),
    earlier = useRef<() => void>(() => {}),
    floor = useRef(0),
    list = useRef<VirtuosoHandle>(null),
    jumpToSent = useRef(false),
    editor = useRef<HTMLTextAreaElement>(null);
  const merge = (rows: Data[], mode: "latest" | "changes" | "history" = "latest") => {
    setHistory(history => {
      const old = history.rows;
      const unique = new Map<string, Data>();
      for (const row of old) unique.set(messageKey(row), row);
      for (const row of rows) {
        if (mode === "changes" && row.seq < floor.current) continue;
        const key = messageKey(row);
        const known = unique.get(key);
        if (!known || known.seq < row.seq || (known.seq === row.seq && mode !== "history")) unique.set(key, row);
      }
      const merged = [...unique.values()].sort((a, b) => a.seq - b.seq);
      // Each prepended logical row consumes at least one older sequence number.
      const firstIndex = !old.length ? merged[0]?.seq ?? 1
        : history.firstIndex - (mode === "history" ? merged.findIndex(m => m.seq >= old[0].seq) : 0);
      return { rows: merged, firstIndex };
    });
    reconcileOutbox(rows);
  };
  const visible = useMemo(() => {
    if (!outbox.length) return messages;
    const ids = new Set(messages.map(m => m.id));
    return [...messages, ...outbox.filter(e => !ids.has(e.submission.key)).map(outgoingRow)]
      .sort((a, b) => a.seq - b.seq);
  }, [messages, outbox]);
  const resolved = useCallback(async (id: string) => {
    setHistory(old => ({ ...old, rows: old.rows.map(row => row.id === id ? { ...row, resolvedBy: true } : row) }));
    refresh.current();
  }, []);
  useEffect(() => {
    let alive = true, fetching = false, pending = false, older = false, version: number | undefined;
    let loadedOnce = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!alive || document.hidden) return;
      if (fetching) { pending = true; return; }
      fetching = true;
      clearTimeout(retry);
      try {
        do {
          pending = false;
          if (older && floor.current) {
            const rows = await api("/conversation?before=" + floor.current);
            older = false;
            if (!alive) return;
            merge(rows, "history");
            floor.current = rows.length === 80 ? rows[0].seq : 0;
            setMore(!!floor.current);
          }
          if (version === undefined) {
            let cursor: string | null = null;
            const rows = await api("/conversation", undefined, "GET", headers => {
              cursor = headers.get("X-Conversation-Version");
            });
            if (!alive) return;
            merge(rows);
            if (!loadedOnce) {
              floor.current = rows.length === 80 ? rows[0].seq : 0;
              setMore(!!floor.current);
              loadedOnce = true;
            }
            setLoaded(true);
            if (cursor !== null) version = Number(cursor);
          } else {
            const batch = await api("/conversation/changes?since=" + version);
            if (!alive) return;
            if (batch.version < version) {
              setHistory({ rows: [], firstIndex: 1 });
              loadedOnce = false;
              version = undefined;
              pending = true;
            } else {
              if (batch.rows.length) merge(batch.rows.map((row: Data) =>
                row.approvalGoal ? { ...row, approvalRevision: batch.version } : row
              ), "changes");
              version = batch.version;
              pending ||= batch.more;
            }
          }
        } while (pending && !document.hidden);
        setAppliedVersion(version);
        setOffline(false);
        // An older local service supplies neither a cursor nor change events.
        if (version === undefined) retry = setTimeout(load, 2500);
      } catch {
        if (alive) {
          logPage("load_failed");
          setOffline(true);
          retry = setTimeout(load, 2500);
        }
      } finally {
        fetching = false;
      }
    };
    const changed = (event: Event) => {
      setOffline(false);
      if ((event as CustomEvent<number>).detail !== version) void load();
    };
    const disconnected = () => setOffline(true);
    refresh.current = load;
    earlier.current = () => { older = true; void load(); };
    window.addEventListener("conversation-changed", changed);
    window.addEventListener("conversation-disconnected", disconnected);
    const visibility = () => { logPage(document.hidden ? "hidden" : "visible"); void load(); };
    document.addEventListener("visibilitychange", visibility);
    logPage(document.hidden ? "hidden" : "visible");
    void load();
    return () => {
      alive = false;
      clearTimeout(retry);
      window.removeEventListener("conversation-changed", changed);
      window.removeEventListener("conversation-disconnected", disconnected);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  const receipt = outbox.findLast(entry => entry.status === "sent")?.submission.key;
  useEffect(() => { if (receipt) refresh.current(); }, [receipt]);
  useEffect(() => {
    let alive = true;
    setTarget(null);
    if (focus)
      api("/goals/" + focus)
        .then((g) => {
          if (alive) setTarget(g);
        })
        .catch(() => {
          if (alive) setError(msg("Assignment not found"));
        });
    return () => {
      alive = false;
    };
  }, [focus]);
  useEffect(() => {
    const focusEditor = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        editor.current?.focus();
      }
    };
    window.addEventListener("keydown", focusEditor);
    return () => window.removeEventListener("keydown", focusEditor);
  }, []);
  useEffect(() => {
    if (jumpToSent.current) {
      list.current?.scrollToIndex({ index: "LAST", align: "end" });
      jumpToSent.current = false;
    }
  }, [visible.at(-1)?.id]);
  const projectReply = !!(focus || reply?.kind === "project" || reply?.origin?.startsWith("run:") ||
    (reply?.kind === "question" && reply.origin?.startsWith("event:")));
  const canSend = !!(text.trim() || images.length || (project && projectReply));
  const send = (quick = false) => {
    if (!quick && (pasteInFlight.current || !canSend)) return;
    jumpToSent.current = true;
    setError("");
    let quote: ReplyQuote | undefined;
    if (!quick && reply) quote = messageQuote(reply);
    else if (!quick && focus) {
      quote = { type: "goal", id: focus, text: target?.id === focus ? target.title : msg("this assignment") };
    }
    queueMessage({
      key: quick ? crypto.randomUUID() : draftKey.current, text: quick ? msg("How is everything going?") : text.trim(),
      ...(!quick && project ? {workspaceId:project.id} : {}),
      ...(!quick && images.length ? { images: images.map(i => i.id) } : {}),
      ...(quote?.type === "message" ? { replyTo: quote.id } : quote ? { focus: quote.id } : {}),
    }, quote, quick ? undefined : project?.name);
    if (!quick) {
      changeProject(null);
      changeImages([]);
      setText("");
      conversationStorage().removeItem("main-draft");
      setReply(null);
      if (focus) location.hash = "chat";
      editor.current?.focus();
    }
  };
  const replyTo = useCallback((m: Data) => { setReply(m); editor.current?.focus(); }, []);
  const chatUsage = settings?.usage?.conversation;
  const loadEarlier = useCallback(() => earlier.current(), []);
  return (
    <div className="conversation">
      <React.Suspense fallback={<div className="chat-stream" />}>
        <ChatHistory
          list={list}
          rows={visible}
          firstIndex={firstIndex}
          settings={settings}
          loaded={loaded}
          more={more}
          offline={offline}
          earlier={loadEarlier}
          replyTo={replyTo}
          resolved={resolved}
        />
      </React.Suspense>
      {live && <RunProgressList />}
      <form
        className="main-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="compose-inner">
          {(reply || focus) && (
            <div className="reply-context">
              <CornerUpLeft size={14} />
              <span>{msg("Replying to: ")}{reply ? reply.body.slice(0, 75) : target?.title || msg("this assignment")}
              </span>
              <button
                type="button"
                aria-label={msg("Remove reply")}
                title={msg("Remove reply")}
                onClick={() => {
                  setReply(null);
                  if (focus) location.hash = "chat";
                }}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {!!images.length && <div className="chat-image-list">{images.map((image, index) =>
            <div key={image.id} className="draft-image">
              <img src={chatImageUrl(image.id)} alt={msg("Image {0} to send", index + 1)} />
              <button type="button" disabled={uploading} aria-label={msg("Remove image {0}", index + 1)} onClick={() => changeImages(images.filter(i => i.id !== image.id))}><X size={14}/></button>
            </div>)}</div>}
          {uploading && <small role="status">{msg("Reading images…")}</small>}
          <ProjectEntry bots={reply||focus?[]:settings?.bots??[]} editor={editor} text={text} onPaste={pasteImages} selection={project}
            onSelect={changeProject} projects={settings?.workspaces ?? []} continuing={projectReply}
            disabled={uploading || !canSend} onChange={value => {
              draftKey.current = crypto.randomUUID();
              setText(value);
              conversationStorage().setItem("main-draft",value);
            }} />
          {error && <p role="alert">{error}</p>}
          <div className="compose-tools">
            <button
              type="button"
              disabled={outbox.some(entry => entry.submission.text === msg("How is everything going?") && ["queued","sending"].includes(entry.status))}
              onClick={() => void send(true)}
            >{msg("Check progress")}</button>
            {chatUsage && (
              <a className="compose-usage" data-empty={chatUsage.total === null || undefined}
                href="#settings" aria-label={msg("View main chat token usage")}>{msg("Chat usage: ")}{tokenTotal(chatUsage)}
              </a>
            )}
            <small role="status">{msg("⌘ K to write　⌘ ↵ to send")}</small>
          </div>
        </div>
      </form>
    </div>
  );
}

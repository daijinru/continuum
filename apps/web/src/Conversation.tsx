import { imageRecipients } from "../../../packages/contracts/src/image-recipients.ts";
import {useOfficePreview} from "./OfficePreview.tsx";
import {AddImagesToDraft,AddToDraft,DocumentList,readDocuments,type DeliveredDocument} from "./AssignmentDocuments.tsx";
import {documentTypes,validDocuments,type AssignmentDocument} from "../../../packages/contracts/src/assignment-documents.ts";
import {Paperclip} from "lucide-react";
import { useSendShortcut } from "./SendShortcut.tsx";
import { msg } from "./i18n.ts";
import { chatImageUrl, imageTypes, maxImageBytes, maxImages } from "../../../packages/contracts/src/chat-images.ts";
import { RunProgressList } from "./RunProgressList.tsx";
import { useHistory } from "./useHistory.ts";
import { DraftLink, QuotePreview } from "./QuotePreview.tsx";
import { messageQuote, messageTime, sender, type ReplyQuote } from "./reply-quote.ts";
import type { VirtuosoHandle } from "react-virtuoso";
import { ChatDetails } from "./ChatDetails.tsx";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { parseMessageLink } from "./message-location.ts";
import { api, useApp, useData, type Data } from "./lib.tsx";
import { conversationStorage, outgoingRow, queueMessage, useOutbox } from "./conversation-outbox.ts";
import { tokenTotal } from "./TokenUsage.tsx";
import { ProjectEntry, type ChatProject } from "./ProjectEntry.tsx";
import { CornerUpLeft, X } from "lucide-react";

const ChatHistory = React.lazy(() => import("./ChatHistory.tsx"));

export function Conversation({ route, live, linkVisit }: { route: string; live: boolean; linkVisit: number }) {
  const focus = route.startsWith("chat/message/") ? undefined : route.split("/")[1];
  const { notice } = useApp();
  const { data: settings } = useData<Data>("/settings");
  const shortcut = useSendShortcut("main");
  const outbox = useOutbox();
  const {rows:messages,firstIndex,more,loaded,offline,loadEarlier,refresh,setHistory} = useHistory();
  const [searchHit, reveal] = useState<{ id: string; seq?: number }>();
  useEffect(() => {
    if (!route.startsWith("chat/message/")) return;
    const link = parseMessageLink("#" + route);
    if (link) reveal(link);
    else notice(msg("This message is unavailable."));
  }, [route, linkVisit]);
  const [text, setText] = useState(
      () => conversationStorage().getItem("main-draft") || "",
    ),
    [reply, setReply] = useState<Data | null>(() => {
      try { return JSON.parse(conversationStorage().getItem("main-draft-reply") || "null"); }
      catch { return null; }
    }),
    [target, setTarget] = useState<Data | null>(null),
    [error, setError] = useState("");
  const [images, setImages] = useState<{ id: string; size: number }[]>(() => {
    try { return JSON.parse(conversationStorage().getItem("main-draft-images") || "[]"); }
    catch { return []; }
  });
  const [project, setProject] = useState<ChatProject | null>(() => {
    try { return JSON.parse(conversationStorage().getItem("main-draft-project") || "null"); }
    catch { return null; }
  });
  const office = useOfficePreview();
  const picker = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<AssignmentDocument[]>(() => {
    try {
      const saved = JSON.parse(conversationStorage().getItem("main-draft-documents") || "[]");
      if (Array.isArray(saved) && validDocuments(saved)) return saved;
    } catch { /* Ignore invalid drafts. */ }
    return [];
  });
  const [documentTeam, setDocumentTeam] = useState<string[]>(() => {
    try {
      const saved=JSON.parse(conversationStorage().getItem("main-draft-team") || "[]");
      if(documents.length && Array.isArray(saved) && saved.every(id=>typeof id==="string"))return saved;
    } catch { /* Ignore invalid drafts. */ }
    return [];
  });
  const candidates:Data[]=(settings?.bots??[]).filter((bot:Data)=>bot.automatic);
  const activeTeam=documentTeam.length>0;
  const [sharedTaskFolder, setSharedTaskFolder] = useState(() =>
    !!documents.length && conversationStorage().getItem("main-draft-shared-folder") === "1");
  const manualTeam = text.trimStart().startsWith("@") && /\n(?:\+|->|→)[ \t]+@/u.test(text);
  const [reviewFolder, setReviewFolder] = useState("");
  const [approvedImages, approveImages] = useState("");
  const namedImages = !!images.length && !focus && !reply && manualTeam;
  const recipients = namedImages ? imageRecipients(text, settings?.bots ?? []) : undefined;
  const imageSelection = recipients && JSON.stringify([recipients,images.map(i=>i.id)]);
  const confirmedImages = !!imageSelection && approvedImages === imageSelection;
  const canReviewImages = confirmedImages && !project && !sharedTaskFolder &&
    text.match(/\n(\+|->|→)[ \t]+@/u)?.[1] !== "+" &&
    recipients?.every(r=>settings?.bots?.some((bot:Data)=>bot.id===r.id&&!bot.hasFolders));
  const reviewingImages = canReviewImages && reviewFolder===imageSelection;
  const unbound = candidates.filter(bot=>!bot.hasFolders && documentTeam.includes(bot.id));
  const canShareFolder = documents.length > 0 && !reply && !focus && !images.length && !project &&
    (activeTeam ? unbound.length >= 2 : manualTeam);
  function shareFolder(value: boolean) {
    draftKey.current=crypto.randomUUID();
    setSharedTaskFolder(value);
    if (value) conversationStorage().setItem("main-draft-shared-folder","1");
    else conversationStorage().removeItem("main-draft-shared-folder");
  }
  const canPlanFiles=!!documents.length && !reply && !focus && !images.length && !text.trim().startsWith("@");
  const teamConflict=activeTeam && (!canPlanFiles || documentTeam.some(id=>
    !candidates.some(b=>b.id===id && !(sharedTaskFolder && b.hasFolders))));
  function chooseTeam(ids:string[]) {
    draftKey.current=crypto.randomUUID();
    if (!ids.length) shareFolder(false);
    setDocumentTeam(ids);
    if(ids.length)conversationStorage().setItem("main-draft-team",JSON.stringify(ids));
    else conversationStorage().removeItem("main-draft-team");
  }
  function changeDocuments(next: AssignmentDocument[]) {
    if(!next.length)chooseTeam([]);
    draftKey.current = crypto.randomUUID();
    setDocuments(next);
    setTeamProjectOnly(false);
    if (next.length) conversationStorage().setItem("main-draft-documents", JSON.stringify(next));
    else conversationStorage().removeItem("main-draft-documents");
  }
  async function addDocuments(source: File[] | DeliveredDocument) {
    if (pasteInFlight.current) return;
    if (Array.isArray(source) && !source.length) return;
    setError("");
    setUploading(true);
    pasteInFlight.current = true;
    try {
      const files = Array.isArray(source) ? source : [new File([await source.read()],source.name)];
      // A delivery selected on a previous screen must not replace a newer draft.
      if (!editor.current) return;
      const next = await readDocuments(documents,files,office.choose);
      if (editor.current && next !== documents) {
        changeDocuments(next);
        editor.current.focus();
      }
    } catch (err) { setError((err as Error).message); }
    finally { pasteInFlight.current = false; setUploading(false); }
  }
  const [teamProjectOnly, setTeamProjectOnly] = useState(false);
  const canScopeTeam = project && !reply && !focus && !images.length && !documents.length && !text.trim().startsWith("@") &&
    (settings?.bots?.filter((bot: Data) => bot.automatic).length ?? 0) >= 2;
  function changeProject(value: ChatProject | null) {
    setReviewFolder("");
    setTeamProjectOnly(false);
    draftKey.current = crypto.randomUUID();
    if (value) shareFolder(false);
    setProject(value);
    if (value) conversationStorage().setItem("main-draft-project", JSON.stringify(value));
    else conversationStorage().removeItem("main-draft-project");
  }
  useEffect(() => {
    if (reply) {
      const {id,role,kind,created,origin,body,teamQuestion} = reply;
      conversationStorage().setItem("main-draft-reply",JSON.stringify({id,role,kind,created,origin,body:body.slice(0,240),teamQuestion}));
    } else conversationStorage().removeItem("main-draft-reply");
  }, [reply]);
  const [uploading, setUploading] = useState(false);
  const pasteInFlight = useRef(false);
  function changeImages(next: typeof images) {
    draftKey.current = crypto.randomUUID();
    setReviewFolder("");
    approveImages("");
    setImages(next);
    if (next.length) conversationStorage().setItem("main-draft-images", JSON.stringify(next));
    else conversationStorage().removeItem("main-draft-images");
  }
  async function pasteImages(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files).filter(file => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    if (pasteInFlight.current) return;
    try { await addImages(files); }
    catch (err) { setError((err as Error).message); }
  }
  async function addImages(files: File[]) {
    if (pasteInFlight.current) throw Error(msg("Reading attachments…"));
    setError("");
    if (files.some(file => !imageTypes.includes(file.type))) throw Error(msg("Paste a PNG, JPEG, or WebP image."));
    if (images.length + files.length > maxImages) throw Error(msg("You can send up to four images per message."));
    if ([...files, ...images].reduce((total, file) => total + file.size, 0) > maxImageBytes)
      throw Error(msg("Images in a message can total up to 8 MB."));
    pasteInFlight.current = true;
    setUploading(true);
    try {
      const added = await Promise.all(files.map(async file => {
        const { id } = await api("/conversation/images", file);
        return { id, size: file.size };
      }));
      if (editor.current) changeImages([...images, ...added]);
    } finally { pasteInFlight.current = false; setUploading(false); }
  }
  const draftKey = useRef(crypto.randomUUID()),
    list = useRef<VirtuosoHandle>(null),
    jumpToSent = useRef(false),
    editor = useRef<HTMLTextAreaElement>(null);
  const visible = useMemo(() => {
    if (!outbox.length) return messages;
    const ids = new Set(messages.map(m => m.id));
    const latest = messages.at(-1)?.created;
    return [...messages, ...outbox.filter(e => !ids.has(e.submission.key)).map((e): Data => ({
      ...outgoingRow(e), olderFailure: e.status === "failed" && latest && e.created < latest,
    }))]
      .sort((a, b) => a.seq - b.seq);
  }, [messages, outbox]);
  const resolved = useCallback(async (id: string) => {
    setHistory(old => ({ ...old, rows: old.rows.map(row => row.id === id ? { ...row, resolvedBy: true } : row) }));
    refresh.current();
  }, []);
  const receipt = outbox.findLast(entry => entry.status === "sent")?.submission.key;
  useEffect(() => { if (receipt) refresh.current(); }, [receipt]);
  useEffect(() => {
    let alive = true;
    setTarget(null);
    // An explicit assignment link supersedes a restored reply target.
    if (focus) setReply(null);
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
  const answering = reply?.teamQuestion;
  const canSend = namedImages && !confirmedImages ? false : answering ? !!text.trim() && !documents.length && !images.length && !project : documents.length ? !teamConflict && (!sharedTaskFolder || canShareFolder) && !!text.trim() && !(project && (focus || reply)) : !!(text.trim() || images.length || (project && projectReply));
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
      ...(!quick && canScopeTeam && teamProjectOnly ? {teamProjectOnly:true} : {}),
      ...(!quick && documents.length ? { documents } : {}),
      ...(!quick && activeTeam ? {documentTeam} : {}),
      ...(!quick && sharedTaskFolder ? {sharedTaskFolder:true} : {}),
      ...(!quick && images.length ? { images: images.map(i => i.id) } : {}),
      ...(!quick && confirmedImages ? { imageTeam:recipients } : {}),
      ...(!quick && reviewingImages ? { imageReviewFolder:true } : {}),
      ...(!quick && answering ? { answerRun: answering.run } : {}),
      ...(quote?.type === "message" ? { replyTo: quote.id } : quote ? { focus: quote.id } : {}),
    }, quote, quick ? undefined : project?.name);
    if (!quick) {
      changeProject(null);
      changeImages([]);
      changeDocuments([]);
      setText("");
      conversationStorage().removeItem("main-draft");
      setReply(null);
      if (focus) location.hash = "chat";
      editor.current?.focus();
    }
  };
  const replyTo = useCallback((m: Data) => { setReply(m); editor.current?.focus(); }, []);
  function write(value: string) {
    setReviewFolder("");
    approveImages("");
    draftKey.current = crypto.randomUUID();
    setText(value);
    conversationStorage().setItem("main-draft", value);
  }
  const chatUsage = settings?.usage?.conversation;
  return (
    <>{office.dialog}<div className="conversation">
      <React.Suspense fallback={<div className="chat-stream" />}>
        <AddToDraft.Provider value={addDocuments}>
        <AddImagesToDraft.Provider value={answering ? undefined : addImages}>
        <ChatHistory
          list={list}
          searchHit={searchHit}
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
        </AddImagesToDraft.Provider>
        </AddToDraft.Provider>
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
          {reply ? (
            <QuotePreview
              title={answering ? msg("Answer @{0} and resume", answering.name) : msg("Reply to {0} · {1}", sender(reply.role, reply.kind), messageTime(reply.created))}
              text={messageQuote(reply).text}
              open={() => reveal({ id: reply.id })}
              remove={() => { setReply(null); editor.current?.focus(); }}
              label={msg("Remove reply")}
            />
          ) : focus && (
            <div className="reply-context">
              <CornerUpLeft size={14} />
              <span>{msg("Replying to: ")}{target?.title || msg("this assignment")}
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
          {answering && <small className="meta">{msg("Send text only. The team will continue in the same folder.")}</small>}
          {!!documents.length && <>
            <DocumentList names={documents.map(d=>d.name)} remove={uploading ? undefined : index=>changeDocuments(documents.filter((_,i)=>i!==index))}/>
            <small className="meta">{project && (reply || focus)
              ? msg("Keep the original project or remove the reply to send files.")
              : msg("Describe the task. Send shares the file text with the assigned Bots and starts work immediately.")}</small>
          </>}
          {!!images.length && <div className="chat-image-list">{images.map((image, index) =>
            <div key={image.id} className="draft-image">
              <img src={chatImageUrl(image.id)} alt={msg("Image {0} to send", index + 1)} />
              <button type="button" disabled={uploading} aria-label={msg("Remove image {0}", index + 1)} onClick={() => changeImages(images.filter(i => i.id !== image.id))}><X size={14}/></button>
            </div>)}</div>}
          {namedImages && <div className="file-team">
            {recipients && imageSelection ? <>
              <label><input type="checkbox" checked={confirmedImages}
                onChange={e=>{draftKey.current=crypto.randomUUID();setReviewFolder("");approveImages(e.target.checked?imageSelection:"");}}/>
                {msg("Share these images with each named Bot")}</label>
              <small>{msg("Each receives the original images for this assignment.")}
                {" "}{recipients.map(b=>"@"+b.name+" ("+(b.provider==="claude"?"Claude Code":"Codex")+")").join(" · ")}</small>
              {canReviewImages && <>
                <label><input type="checkbox" checked={!!reviewingImages}
                  onChange={e=>{draftKey.current=crypto.randomUUID();setReviewFolder(e.target.checked?imageSelection:"");}}/>
                  {msg("Share a new folder for the output file")}</label>
                {reviewingImages && <small>{msg("@{0} writes the file. Later members can only read it. Images stay out of the folder.", recipients[0].name)}</small>}
              </>}
              </> : <small role="status">{msg("Choose 2–6 distinct Bots for an image review.")}</small>}
          </div>}
          {uploading && <small role="status">{msg("Reading attachments…")}</small>}
          {(activeTeam || (canPlanFiles && candidates.length>=2)) &&
            <div className="file-team">
              <label><input type="checkbox" checked={activeTeam}
                onChange={e=>chooseTeam(e.target.checked?candidates.map(bot=>bot.id):[])}/>
                {msg("Let Main Bot assemble a team for these files")}</label>
              {activeTeam && <small role="status">{teamConflict
                ? msg("Team settings changed or this task cannot use automatic teams. Clear the selection to continue.")
                : msg("Selected members can read the file text. Eligible Bots: {0}",candidates.filter(b=>documentTeam.includes(b.id)).map(b=>b.name).join(" · "))}</small>}
            </div>}
          {(canShareFolder || sharedTaskFolder) && <div className="file-team">
            <label><input type="checkbox" checked={sharedTaskFolder}
              onChange={e=>{
                if (e.target.checked && activeTeam) chooseTeam(unbound.map(bot=>bot.id));
                shareFolder(e.target.checked);
              }} />
              {msg("Share a new folder for this assignment")}</label>
            {sharedTaskFolder && <small role="status">{msg(canShareFolder
              ? "Only Bots without configured folders can join. They share files for this task and keep their access limits."
              : "Check the team and project or clear folder sharing to continue.")}</small>}
          </div>}
          {canScopeTeam && <label className="meta team-project-only">
            <input type="checkbox" checked={teamProjectOnly} onChange={e => {
              draftKey.current = crypto.randomUUID();
              setTeamProjectOnly(e.target.checked);
            }}/>
            {msg("Use only this project for this team assignment. Bots with write access may edit here.")}
          </label>}
          <DraftLink draft={text} write={write} editor={editor} />
          <ProjectEntry shortcut={shortcut} bots={reply||focus?[]:settings?.bots??[]} editor={editor} text={text} onPaste={pasteImages} selection={project}
            onSelect={changeProject} projects={settings?.workspaces ?? []} continuing={projectReply}
            disabled={uploading || !canSend} onChange={write} />
          {error && <p role="alert">{error}</p>}
          <div className="compose-tools">
            <input hidden ref={picker} type="file" multiple accept={documentTypes.join(",")} aria-label={msg("Choose task files")}
              onChange={e=>{void addDocuments(Array.from(e.target.files ?? []));e.target.value="";}}/>
            <button type="button" className="attach-documents" aria-label={msg("Attach files")} disabled={uploading}
              title={msg("PDF, PPTX, XLSX, DOCX or text · up to 48 KB of selected text")} onClick={()=>picker.current?.click()}><Paperclip size={15}/>{msg("Attach files")}</button>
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
            <small role="status">{shortcut.hint}</small>
          </div>
        </div>
      </form>
    </div>
    <ChatDetails scope="main" rows={visible} list={list} reveal={hit => reveal({id: hit.id})}/></>
  );
}

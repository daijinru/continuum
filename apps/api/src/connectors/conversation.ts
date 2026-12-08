import type { ConnectorDraft } from "../../../../packages/contracts/src/connectors.ts";
import { post } from "../main-messages.ts";
import { say } from "../language.ts";
import { type Row, type Store } from "../db.ts";

// Match the trigger clause so an instruction to create a follow-up issue cannot change a label rule.
function issueCreationRequest(text: string) {
  const clause = text.split(/[，,；;]/, 1)[0];
  if (/(?:加上|打上|添加).{0,80}(?:标签|标记)|\b(?:labelled|labeled)\b|\blabel\b.{0,60}\bis added\b/i.test(clause)) return false;
  return /(?:当|每次|监听|订阅|\bwhen(?:ever)?\b|\bwatch\b|\bsubscribe\b)/i.test(clause) &&
    /(?:新建|新增|创建)(?:了)?\s*(?:一个|一条)?\s*issues?\b|新\s*issues?\b|issues?\s*(?:被|刚)?(?:创建|新建)|\bnew issues?\b|\bissues?\b[^，,；;]{0,100}\b(?:is |are )?(?:opened|created)\b/i.test(clause);
}

type ChatInput = { key: string; workspaceId?: string; replyTo?: string; focus?: string; images?: string[] };
export function connectorMessage(db: Store, b: ChatInput, text: string, reply?: Row) {
  if (b.images?.length) return;
  const pause = /^(?:请)?暂停.{0,60}订阅|^pause\b.{0,60}\bsubscription/i.test(text);
  const setup =
    (/(?:连接器|connector)/i.test(text) || (/issue/i.test(text) && /标签|label|标记(?!为|成)/i.test(text))) &&
    /(?:订阅|监听|每当|每次|当.{0,100}(?:标签|标记(?!为|成))|(?:when|whenever|subscribe|watch)\b.{0,150}(?:label|issue)|设置.{0,20}连接器)/i.test(
      text,
    );
  if (!setup && !pause && !issueCreationRequest(text)) return;
  return db.tx(() => {
    post(db, "user", "message", text, [], "in:" + b.key, b.replyTo ?? null, b.key, b.focus ?? null);
    if (b.workspaceId) db.run("UPDATE main_messages SET project_id=? WHERE id=?", b.workspaceId, b.key);
    let message = say(
      "Review the source, condition, project and instruction before enabling this subscription.",
    );
    if (pause) {
      const query = `SELECT s.id,s.filter,c.source FROM connector_subscriptions s JOIN connector_connections c ON c.id=s.connection_id WHERE s.enabled=1`;
      const linked =
        reply &&
        db.all(
          query +
            ` AND s.id IN (SELECT d.subscription_id FROM connector_decisions d JOIN main_refs r ON d.goal_id=r.goal_id WHERE r.message_id=?)`,
          reply.id,
        );
      const all = db.all(query);
      const named = all.filter(
        (r) => text.includes(r.id) || (r.filter && text.includes(r.filter)) || text.includes(r.source),
      );
      const generic =
        /^(?:请)?暂停(?:这个|这条)?订阅[。！!]?$/u.test(text) ||
        /^pause (?:this |the )?subscription[.!]?$/i.test(text);
      const choices = linked?.length ? linked : named.length ? named : generic && !reply ? all : [];
      if (choices.length === 1) {
        db.run("UPDATE connector_subscriptions SET enabled=0,revision=revision+1 WHERE id=?", choices[0].id);
        message = say("Paused subscription: {0} · {1}.", choices[0].source, choices[0].filter || say("Issue created"));
      } else message = say("Choose the subscription to pause in connector settings.");
    }
    post(
      db,
      "assistant",
      pause ? "connector_settings" : "connector_rule",
      message,
      [],
      "connector-chat:" + b.key,
      b.key,
    );
    return { id: b.key };
  });
}
export function draftFromChat(db: Store, id: string): ConnectorDraft {
  const row = db.must(
    `SELECT u.body,u.project_id FROM main_messages a JOIN main_messages u ON u.id=a.reply_to
    WHERE a.kind='connector_rule' AND a.id=?`,
    id,
  );
  const text: string = row.body;
  const repo = text.match(/\b([a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+)\b/i)?.[1];
  const sources = db.all("SELECT id,source FROM connector_connections WHERE state!='disconnected'");
  const matches = repo ? sources.filter(c => c.source.toLowerCase() === repo.toLowerCase()) : sources;
  const source = matches.length === 1 ? matches[0] : undefined;
  const projects = db
    .projects()
    .filter((p) => p.enabled && text.toLowerCase().includes(String(p.name).toLowerCase()));
  const filter =
    text.match(/(?:加上?|新增|打上|添加)\s*[\x60“"'「]?([\w.-]+)[\x60”"'」]?\s*(?:标签|标记)/i)?.[1] ??
    text.match(/(?:label(?:ed)?|标签|标记)\s*[:为是]?\s*[\x60“"'「]?([\w.-]+)/i)?.[1];
  const instruction = text
    .split(/[，,；;]/)
    .slice(1)
    .join("，")
    .trim();
  return {
    text,
    connection: source?.id ?? "",
    project: row.project_id ?? (projects.length === 1 ? projects[0].id : ""),
    event: issueCreationRequest(text) ? "issue.created" : "issue.labeled",
    filter: filter ?? "",
    instruction,
    source: source?.source ?? repo ?? "",
  };
}

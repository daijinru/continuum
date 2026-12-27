import { BotCreator } from "./bot-creator.ts";
import { CheckRetries } from "./check-retries.ts";
import { permissions, projectSettings } from "./permissions.ts";
import { revokeProjectCheck, setProjectCheck } from "./project-checks.ts";
import { memoryManager } from "./memory-manager.ts";
import { correctProjectMatch, projectMatchDetail } from "./project-memory-uses.ts";
import { requestLanguage, say } from "./language.ts";
import { decideMemory } from "./memory-requests.ts";
import { memories, saveMemory, forgetMemory } from "./chat-memory.ts";
import { editVersion, memoryEdit } from "../../../packages/contracts/src/chat-memory.ts";
import { pageLog } from "../../../packages/contracts/src/conversation-log.ts";
import Fastify, { type FastifyReply } from "fastify";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { Store, Problem, now, uid } from "./db.ts";
import { watchDesktopNotices, type DesktopNotice } from "./desktop-notifications.ts";
import { Service } from "./service.ts";
import { instanceBase } from "./connectors/gitlab/api.ts";
import { Connectors, type ConnectorOptions } from "./connectors/index.ts";
import { decisionsForGoal, eventHistory } from "./connectors/intake.ts";
import { draftFromChat } from "./connectors/conversation.ts";
import { connectInput, gitlabSetup, gitlabInstanceInput, gitlabInstanceEdit, watchSelection, ruleInput, ruleToggle } from "../../../packages/contracts/src/connectors.ts";
import { Worker } from "../../worker/src/index.ts";
import { conversationRunProgress, conversationWorkStatus, monitorTasks, processSampler } from "./monitor.ts";
import { MainConversation, projectDecision, sendInput, timeline } from "./main-conversation.ts";
import { previewMessage, searchMessages } from "./message-search.ts";
import { registerChatImages } from "./chat-images.ts";
import { downloadDelivery, verifyDownloads } from "./delivery-download.ts";
import { supplementTeam } from "./document-supplements.ts";
import { requestRevision } from "./document-revision.ts";
import { requestRepair } from "./delivery-repair.ts";
import { availableMessageFiles, messageFile, openDocument, readFileText, readPreview } from "./message-files.ts";
import { MainAgenda } from "./main-agenda.ts";
import { goalUsage, workspaceUsage, recentCalls } from "./usage.ts";
import {
  goalInput,
  startInput,
  states,
  settingsInput,
  scheduleInput,
  chatInput,
  windowInput,
  line,
} from "../../../packages/contracts/src/index.ts";
import { outputs } from "../../../packages/contracts/src/outputs.ts";
import { redact } from "../../../packages/agent-core/src/index.ts";
import {
  generate,
  acknowledge,
  unpack,
  reports,
} from "../../../packages/briefing/src/index.ts";
import { modelCatalog, selectModel } from "../../../packages/codex-adapter/src/models.ts";
import { teamDetails, pendingPlan, continueTeam } from "./bot-tasks.ts";
import { mainBot, mainBotView, saveMainBot, updateSettings } from "./main-bot.ts";
import { conversations,newConversation,updateConversation } from "./bot-conversations.ts";
import { steerBot, queueRejected } from "./bot-steering.ts";
import { requestReview, answerReview, stopReview } from "./private-reviews.ts";
import { listRoutines, changeRoutine } from "./routines.ts";
import { readBrief, saveBrief } from "./task-briefs.ts";
import { groups,groupDetail,saveGroup,newThread,groupPage,sendGroup } from "./bot-groups.ts";
import { listTools, saveTool, removeTool } from "./tool-library.ts";
import { skillHistory } from "./bot-capabilities.ts";
import { sharedSkills, writeSkill, deleteSkill } from "./shared-skills.ts";
import { saveWatch } from "./bot-updates.ts";
import { changeStudy } from "./bot-study.ts";
import { changeLearning } from "./bot-learning.ts";
import { listBots, teamCandidates, saveBot, botDetail, botSchedules, messageBot, withdrawMessage } from "./bots.ts";
import { markRepliesRead, markReplyUnread, withUnread } from "./unread-replies.ts";
import { checkClaude } from "../../../packages/claude-adapter/src/index.ts";
import { checkCodex } from "../../../packages/codex-adapter/src/index.ts";
export async function createServer(
  options: {
    home?: string;
    webDist?: string;
    seed?: boolean;
    delay?: number;
    worker?: boolean;
    connectors?: ConnectorOptions;
    restart?: () => void;
    desktopNotice?: (notice: DesktopNotice) => void;
    openDocument?: (path: string) => Promise<void>;
  } = {},
) {
  const db = new Store(options.home),
    s = new Service(db, options.delay),
    retries = new CheckRetries(db),
    worker = new Worker(s),
    conversation = new MainConversation(s),
    creator = new BotCreator(db),
    agenda = new MainAgenda(s),
    connectors = new Connectors(s, options.connectors);
  const stopNotices = options.desktopNotice && watchDesktopNotices(db, options.desktopNotice);
  await s.recover();
  if (options.seed !== false) s.seed();
  const app = Fastify({
    bodyLimit: 32768, logger: false,
    // Chromium can preconnect without sending a request. Release those sockets
    // too when the development client hands the port to its next instance.
    forceCloseConnections: options.webDist ? true : "idle",
  });
  const token = randomBytes(32).toString("hex"),
    instance = uid(),
    prefix = "/api/v1";
  let restarting = false, dispatched = false;
  app.addHook("onRequest", (req, _reply, done) => {
    requestLanguage.run(/^en\b/i.test(req.headers["accept-language"] || "") ? "en" : "zh-CN", done);
  });
  app.addHook("onRequest", async (req, reply) => {
    const host = req.headers.host || "";
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
      throw new Problem(say("Use a local address to access Continuum."), 403);
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
    if (req.url.startsWith(prefix)) reply.header("Cache-Control", "no-store");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      (req.headers["x-continuum-token"] !== token ||
        (req.headers.origin && req.headers.origin !== "http://" + host))
    )
      throw new Problem(say("Invalid local session. Refresh the page."), 403);
    if (restarting && !["GET", "HEAD"].includes(req.method) && req.url !== prefix + "/system/restart")
      throw new Problem(say("The workspace is restarting. Try again shortly."), 503);
  });
  app.setErrorHandler((err, _req, reply) => {
    const validation = err instanceof z.ZodError;
    const code = validation ? 422 : (err as Problem).statusCode || 500;
    reply.status(code).send({
      data: null,
      error: validation
        ? say("Check the input fields.")
        : code >= 500 && !(err instanceof Problem)
          ? say("The service could not process this request.")
          : redact((err as Error).message),
    });
  });
  registerChatImages(app, db);
  type Req = { id: string; body: any; q: Record<string, string> };
  const route = (
    method: "GET" | "POST" | "PATCH",
    path: string,
    handler: (req: Req, reply: FastifyReply) => any,
  ) =>
    app.route({
      method,
      url: prefix + path,
      // Allow the 48 KiB document payload plus JSON escaping and caption.
      ...(method === "POST" && path === "/conversation/messages" ? { bodyLimit: 128 * 1024 } : {}),
      handler: async (req, reply) => {
        const data = await handler({
          id: (req.params as any).id,
          body: req.body,
          q: req.query as any,
        }, reply);
        const parsed = outputs[method + " " + path].safeParse(data);
        if (!parsed.success) throw new Problem(say("The service returned an invalid record."), 500);
        return { data: parsed.data };
      },
    });
  const get = (p: string, f: (r: Req, reply: FastifyReply) => any) => route("GET", p, f),
    post = (p: string, f: (r: Req) => any) => route("POST", p, f);
  const page = (q: Req["q"]) =>
    z.coerce.number().int().min(1).max(500).default(100).parse(q.limit);
  const offset = (q: Req["q"]) =>
    z.coerce.number().int().nonnegative().default(0).parse(q.offset);
  get("/bot-tools",()=>listTools(db));
  post("/bot-tools",({body})=>saveTool(db,body));
  route("PATCH","/bot-tools/:id",({id,body})=>saveTool(db,body,id));
  post("/bot-tools/:id/remove",({id,body})=>removeTool(db,id,body,false));
  post("/bot-tools/:id/revoke",({id,body})=>removeTool(db,id,body,true));
  get("/shared-skills",()=>sharedSkills(db));
  post("/shared-skills",({body})=>writeSkill(db,body));
  route("PATCH","/shared-skills/:id",({id,body})=>writeSkill(db,body,id));
  post("/shared-skills/:id/remove",({id,body})=>deleteSkill(db,id,body));
  get("/main-bot",()=>mainBotView(s));
  get("/main-bot/schedules", () => botSchedules(db, mainBot(db).id));
  route("PATCH","/main-bot",({body})=>saveMainBot(s,body));
  get("/groups", () => withUnread(db, "group", groups(db)));
  post("/chat-replies/unread", ({ body }) => markReplyUnread(db, body));
  post("/chat-replies/read", ({ body }) => markRepliesRead(db, body));
  get("/groups/:id",({id})=>groupDetail(db,id));
  post("/groups",({body})=>db.tx(()=>saveGroup(db,body)));
  route("PATCH","/groups/:id",({id,body})=>db.tx(()=>saveGroup(db,body,id)));
  post("/groups/:id/threads",({id})=>db.tx(()=>newThread(db,id)));
  get("/group-briefs/:id", ({id}) => readBrief(db,"group",id));
  post("/group-briefs/:id", ({id,body}) => saveBrief(db,"group",id,body));
  get("/bot-routines/:id", ({id}) => listRoutines(db,id));
  post("/bot-routines/:id", ({id,body}) => changeRoutine(s,id,body));
  get("/bot-briefs/:id", ({id}) => readBrief(db,"bot",id));
  post("/bot-briefs/:id", ({id,body}) => saveBrief(db,"bot",id,body));
  get("/group-threads/:id/messages",({id,q})=>groupPage(db,id,q));
  post("/group-threads/:id/messages",({id,body})=>sendGroup(s,conversation.route,id,body,conversation.assessGroup));
  get("/bot-creator/templates/:id", ({id})=>creator.template(id));
  post("/bot-creator/draft", ({body})=>creator.draft(body));
  get("/bots", () => withUnread(db, "bot", listBots(db)));
  get("/bots/:id/skill-history", ({ id }) => skillHistory(db, id));
  get("/bots/:id/schedules", ({ id }) => {
    db.must("SELECT id FROM custom_bots WHERE id=?", id);
    return botSchedules(db, id);
  });
  post("/bots", ({body}) => db.tx(()=>saveBot(db,body)));
  get("/bots/:id/conversations",({id})=>conversations(db,id));
  post("/bots/:id/conversations",({id})=>db.tx(()=>newConversation(db,id)));
  route("PATCH","/bots/:id/conversations",({id,body})=>db.tx(()=>updateConversation(db,id,body)));
  get("/bots/:id", ({id,q}) => botDetail(db,id,{
    conversationId: z.string().uuid().optional().parse(q.conversationId),
    before: q.before === undefined ? undefined : offset({offset:q.before}),
    since: q.since === undefined ? undefined : offset({offset:q.since}),
  }));
  route("PATCH","/bots/:id", ({id,body}) => db.tx(()=>saveBot(db,body,id)));
  post("/bots/:id/reviews", ({id,body}) => requestReview(s,id,body));
  post("/bots/:id/reviews/stop", ({id,body}) => stopReview(db,id,body));
  post("/bots/:id/reviews/answer", ({id,body}) => answerReview(db,id,body));
  post("/bots/:id/updates", ({id,body}) => saveWatch(db,id,body));
  post("/bots/:id/study", ({id,body}) => changeStudy(db,id,body));
  post("/bots/:id/learning", ({id,body}) => changeLearning(db,id,body));
  post("/bots/:id/messages/steer", ({id,body}) => steerBot(s,id,body));
  post("/bots/:id/messages/queue", ({id,body}) => queueRejected(db,id,body));
  post("/bots/:id/messages/withdraw", ({id,body}) => withdrawMessage(db,id,body));
  post("/bots/:id/messages", ({id,body}) => messageBot(s,id,body));
  get("/session", () => ({ token }));
  get("/connectors", () => connectors.view());
  post("/connectors/gitlab/setup", ({ body }) => {
    const base = instanceBase(gitlabSetup.parse(body).base);
    return { base, redirect: connectors.gitlab.pkce.redirect(base) };
  });
  post("/connectors/gitlab/instances", ({ body }) => connectors.gitlab.saveConfiguration(gitlabInstanceInput.parse(body)));
  post("/connectors/gitlab/instances/:id", async ({ id, body }) => {
    const input = gitlabInstanceEdit.parse(body);
    connectors.gitlab.saveConfiguration(input, { id, revision: input.revision });
    const retired = db.all("SELECT id FROM gitlab_accounts WHERE instance=? AND state='removing'", id);
    // The durable removal marker lets the scheduler retry interrupted Keychain cleanup.
    await Promise.allSettled(retired.map(a => connectors.removeGitLab(a.id)));
    return id;
  });
  post("/connectors/gitlab/instances/:id/authorize", ({ id, body }) => {
    const options = z
      .union([
        z.object({ manual: z.literal(true), redirect_uri: z.string().trim().max(2048).optional() }).strict(),
        z.object({ manual: z.literal(false).optional() }).strict(),
      ])
      .parse(body ?? {});
    return connectors.gitlab.start(id, options.manual, options.manual ? options.redirect_uri : undefined);
  });
  post("/connectors/gitlab/authorization/:id/callback", ({ id, body }) => {
    const { callback } = z.object({ callback: z.string().trim().min(1).max(8192) }).strict().parse(body);
    return connectors.gitlab.pkce.submitManual(id, callback);
  });
  post("/connectors/gitlab/authorization/:id/status", ({ id }) => connectors.gitlab.pkce.status(id));
  post("/connectors/gitlab/authorization/:id/cancel", ({ id }) => connectors.gitlab.pkce.cancel(id));
  post("/connectors/gitlab/accounts/:id/repositories", async ({ id }) =>
    (await connectors.gitlab.catalog(id)).projects.map(p => ({ name: p.path_with_namespace })));
  post("/connectors/gitlab/accounts/:id/watch", ({ id, body }) =>
    connectors.watchGitLab(id, watchSelection.parse(body).sources));
  post("/connectors/gitlab/accounts/:id/disconnect", ({ id }) => connectors.removeGitLab(id));
  post("/connectors/github/device", () => connectors.device.start());
  post("/connectors/github/device/:id/poll", ({ id }) => connectors.device.poll(id));
  post("/connectors/github/device/:id/repositories", ({ id }) => connectors.device.list(id));
  post("/connectors/github/device/:id/cancel", ({ id }) => connectors.device.cancel(id));
  post("/connectors/github/device/:id/account", ({ id }) =>
    connectors.device.saveAccount(id, grant => connectors.accounts.remember(grant)));
  post("/connectors/github/manager", () => connectors.managementAccount());
  post("/connectors/github/accounts/:id/repositories", async ({ id }) =>
    (await connectors.accounts.catalog(id)).repositories);
  post("/connectors/github/accounts/:id/watch", ({ id, body }) => {
    const { sources } = z.object({ sources: z.array(z.string().trim().min(1).max(200)).min(1) }).strict().parse(body);
    return connectors.watchRepositories(id, sources);
  });
  post("/connectors/github/device/:id/connect", ({ id, body }) => {
    const { source } = z.object({ source: z.string().trim().min(1).max(200) }).strict().parse(body);
    return connectors.device.finish(id, source, (repo, access, secret) =>
      connectors.connect("github", repo.name, { access, secret, repository: repo.id }),
    );
  });
  get("/connectors/:id/history", ({ id, q }) => eventHistory(db, id, z.string().trim().max(240).parse(q.search ?? "")));
  get("/connectors/drafts/:id", ({ id }) => draftFromChat(db, id));
  post("/connectors", ({ body }) => {
    const input = connectInput.parse(body);
    return connectors.connect(input.provider, input.source);
  });
  post("/connectors/:id/sync", ({ id, body }) => {
    const input = z.object({ resetGap: z.boolean().optional() }).strict().parse(body);
    return connectors.sync(id, input.resetGap);
  });
  post("/connectors/:id/disconnect", ({ id, body }) => {
    z.object({}).strict().parse(body);
    return connectors.disconnect(id);
  });
  post("/connector-subscriptions", ({ body }) => connectors.rule(ruleInput.parse(body)));
  post("/connector-subscriptions/:id", ({ id, body }) => {
    const input = ruleToggle.parse(body);
    return connectors.toggle(id, input.revision, input.enabled);
  });
  get("/health", () => ({ ready: !restarting, instance }));
  post("/system/restart", ({ body }) => {
    if (!options.restart) throw new Problem(say("This launch method does not support restarting from the page."), 409);
    const target = z.object({ instance: z.string().uuid() }).strict().parse(body);
    if (target.instance !== instance) throw new Problem(say("Service instance changed. Refresh the page."), 409);
    restarting = true;
    return { instance, accepted: true };
  });
  // Release the response before ending this instance. Repeated requests for
  // this generation coalesce; a stale request cannot restart its successor.
  app.addHook("onResponse", async (req, reply) => {
    if (restarting && !dispatched && req.routeOptions.url === prefix + "/system/restart" &&
        req.method === "POST" && reply.statusCode === 200) {
      dispatched = true;
      setImmediate(() => options.restart?.());
    }
  });
  const chatVersion = () => Number(db.must("SELECT coalesce(max(version),0) v FROM conversation_changes").v);
  post("/conversation/preview", ({ body }) => previewMessage(db, body));
  post("/conversation/search", ({ body }) => searchMessages(db, body));
  // Resolve only the supplied thread IDs. Draft text stays in the tab.
  get("/conversation/draft-targets", ({ q }) => {
    const ids = z.array(z.string().uuid()).min(1).max(80).parse(z.string().parse(q.ids).split(","));
    return db.all(
      `WITH requested AS (SELECT value FROM json_each(?))
       SELECT 'bot' kind, c.id thread, c.bot_id owner, b.name, c.title
       FROM bot_conversations c JOIN custom_bots b ON b.id=c.bot_id
       WHERE c.state='active' AND c.id IN requested
       UNION ALL
       SELECT 'group', t.id, t.group_id, g.name, t.title
       FROM bot_group_threads t JOIN bot_groups g ON g.id=t.group_id
       WHERE t.id IN requested`,
      JSON.stringify(ids),
    );
  });
  // List recorded artifacts only. A path here does not grant permission to open a file.
  get("/conversation/library",({q})=>{
    const scope=z.enum(["bot","group","main"]).parse(q.scope);
    const id=scope==="main"?null:z.string().uuid().parse(q.id);
    const filter=scope==="bot"?
      `JOIN bot_conversation_goals b ON b.goal_id=a.goal_id
       JOIN bot_conversations c ON c.id=b.conversation_id WHERE c.id=? AND c.state!='deleted'`:
      scope==="group"?
      `JOIN bot_tasks t ON t.goal_id=a.goal_id JOIN bot_group_turns m ON m.root=t.root WHERE m.thread_id=?`:
      `LEFT JOIN bot_tasks t ON t.goal_id=a.goal_id
       WHERE EXISTS(SELECT 1 FROM main_refs m WHERE m.goal_id=coalesce(t.root,a.goal_id))
       AND NOT EXISTS(SELECT 1 FROM bot_group_turns g WHERE g.root=coalesce(t.root,a.goal_id))
       AND NOT EXISTS(SELECT 1 FROM bot_conversation_goals b WHERE b.goal_id=a.goal_id)`;
    return db.all("SELECT a.* FROM artifacts a "+filter+" ORDER BY a.rowid DESC LIMIT 100",...id?[id]:[]);
  });
  get("/conversation", ({ q }, reply) => {
    reply.header("X-Conversation-Version", chatVersion());
    return timeline(db, q.before ? offset({ offset: q.before }) : undefined);
  });
  get("/conversation/turns", ({ q }) => {
    const before = q.before === undefined ? Number.MAX_SAFE_INTEGER : offset({ offset: q.before });
    const rows = db.all(
      `SELECT u.id,u.seq,substr(coalesce(nullif(u.body,''),'@'||w.name,''),1,160) prompt,
         (SELECT substr(a.body,1,240) FROM main_messages a
          WHERE a.reply_to=u.id AND a.role='assistant' AND a.body<>'' ORDER BY a.seq LIMIT 1) reply
       FROM main_messages u LEFT JOIN workspaces w ON w.id=u.project_id
       WHERE u.role='user' AND u.seq<? ORDER BY u.seq DESC LIMIT 51`, before,
    );
    return { turns: rows.slice(0, 50).reverse(), more: rows.length > 50 };
  });
  get("/conversation/changes", ({ q }) => {
    const since = offset({ offset: q.since });
    const changed = db.all("SELECT version,message_id FROM conversation_changes WHERE version>? ORDER BY version LIMIT 81", since);
    const batch = changed.slice(0, 80);
    return {
      rows: batch.length ? timeline(db, undefined, batch.map(r => r.message_id)) : [],
      version: batch.at(-1)?.version ?? chatVersion(),
      more: changed.length > batch.length,
    };
  });
  get("/conversation/approvals/:id", ({ id, q }) => db.all(
    `SELECT i.id,i.status,i.title,i.created,m.seq FROM inbox_items i
     JOIN main_messages m ON m.origin='inbox:'||i.id
     WHERE i.goal_id=? AND i.kind='approval' AND m.seq<? ORDER BY m.seq DESC LIMIT 30`,
    id, q.before ? offset({offset: q.before}) : Number.MAX_SAFE_INTEGER,
  ));
  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    prefix + "/conversation/messages/:id/image", async (req, reply) => {
      const path = z.string().min(1).max(4000).parse(req.query.path);
      const { stream, mime } = await readPreview(db, req.params.id, path);
      return reply.header("Cross-Origin-Resource-Policy", "same-origin")
        .header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'")
        .type(mime).send(stream);
    });
  post("/conversation/file-text", ({ body }) => readFileText(db, body));
  get("/conversation/messages/:id/files", ({ id }) => availableMessageFiles(db, id));
  app.post<{ Params: { id: string } }>(prefix + "/conversation/messages/:id/download-file", async (req, reply) => {
    const { index } = z.object({index:z.number().int().min(0).max(7)}).strict().parse(req.body);
    const {data,name} = await downloadDelivery(db, req.params.id, index);
    const filename = encodeURIComponent(name).replace(/['()*]/g, c=>"%"+c.charCodeAt(0).toString(16));
    return reply.header("Cross-Origin-Resource-Policy","same-origin")
      .header("Content-Disposition","attachment; filename*=UTF-8''"+filename)
      .type("application/octet-stream").send(data);
  });
  post("/conversation/messages/:id/verify-downloads", ({ id, body }) => {
    const { indices } = z.object({
      indices: z.array(z.number().int().min(0).max(7)).min(2).max(8).refine(items => new Set(items).size === items.length),
    }).strict().parse(body);
    return verifyDownloads(db, id, indices);
  });
  post("/conversation/teams/:id/supplement", ({id,body}) => supplementTeam(s,id,body));
  post("/conversation/messages/:id/revise-document", ({ id, body }) => requestRevision(s, id, body));
  post("/conversation/messages/:id/repair-files", ({ id, body }) => {
    const { revise } = z.object({ revise: z.string().min(1).max(4000).optional() }).strict().parse(body);
    return requestRepair(db, id, revise);
  });
  post("/conversation/messages/:id/open-file", async ({ id, body }) => {
    const { path } = z.object({ path: z.string().min(1).max(4000) }).strict().parse(body);
    await (options.openDocument ?? openDocument)(messageFile(db, id, path));
    return true;
  });
  get("/conversation/log", () => db.all(
    `SELECT seq, at, stage, page_id, message_id, version, client_at
     FROM conversation_log ORDER BY seq DESC LIMIT 100`,
  ));
  post("/conversation/log/open-folder", async ({ body }) => {
    z.object({}).strict().parse(body);
    if (process.platform !== "darwin" && process.platform !== "linux")
      throw new Problem(say("This system cannot open folders automatically."), 501);
    try {
      if (process.platform === "darwin") {
        await promisify(execFile)("/usr/bin/open", ["-a", "Finder", db.home], { timeout: 10000 });
      } else {
        await promisify(execFile)("xdg-open", [db.home], { timeout: 10000 });
      }
    } catch {
      throw new Problem(say("Could not open the log folder."), 503);
    }
    return true;
  });
  post("/conversation/log", ({ body }) => {
    const batch = pageLog.parse(body);
    db.tx(() => {
      for (const e of batch.events)
        db.run("INSERT INTO conversation_log(stage,page_id,message_id,version,client_at) VALUES(?,?,?,?,?)",
          e.stage, batch.page, e.message ?? null, e.version ?? null, e.at);
    });
    return true;
  });
  post("/conversation/messages", async ({ body }) => {
    const { id } = await conversation.send(sendInput.parse(body));
    return db.must("SELECT id,seq,created,body FROM main_messages WHERE id=?", id);
  });
  post("/conversation/projects/:id", ({ id, body }) =>
    conversation.decideProjectCard(id, projectDecision.parse(body)),
  );
  post("/conversation/directories/:id", ({ id, body }) => {
    const { path } = z
      .object({ path: z.string().trim().min(1).max(4000).optional() })
      .strict()
      .parse(body);
    return conversation.resolveDirectory(id, path);
  });
  const processes = processSampler(() => new Map(Object.values(s.adapters).flatMap(adapter => [...(adapter.processRoots?.() ?? [])])));
  get("/conversation/run-progress", () => conversationRunProgress(db));
  get("/conversation/work-status", () => conversationWorkStatus(db, agenda.active));
  get("/system/monitor", async () => ({
    ...await processes(),
    tasks: monitorTasks(db, agenda.active),
  }));
  get("/system/status", () => ({
    worker: { lastTick: worker.lastTick, error: worker.error },
    connections: db.all("SELECT * FROM agent_connections"),
    db: db.home,
  }));
  get("/agent-connections", () =>
    db.all("SELECT * FROM agent_connections").map((c) => ({
      ...c,
      capabilities: {
        start: true,
        observe: true,
        continueThread: true,
        interrupt: true,
        liveApproval: c.id !== "claude",
        artifactDiscovery: c.id === "codex",
      },
    })),
  );
  post("/agent-connections/check", async ({ body }) => {
    const { provider } = z.object({ provider: z.enum(["codex", "claude"]).default("codex") }).strict().parse(body ?? {});
    const check = await (provider === "claude" ? checkClaude() : checkCodex());
    db.run(
      "UPDATE agent_connections SET state=?,detail=? WHERE id=?",
      check.ready ? "ready" : "unavailable",
      [check.version, check.detail].filter(Boolean).join(" · "),
      provider,
    );
    return check;
  });
  get("/models", async () => {
    const config = s.config();
    const models = config.provider === "claude" ? [] : await modelCatalog();
    return {
      models: models.map(m => ({ id: m.model, name: m.displayName || m.model, efforts: m.supportedReasoningEfforts.map(e => e.reasoningEffort) })),
      choices: Object.fromEntries((["light", "standard", "deep"] as const).map(t => [t, selectModel(models, t)])),
      recent: recentCalls(db),
    };
  });
  post("/conversation/memory/:id", ({id,body}) => db.tx(() => {
    const receipt = decideMemory(db,id,z.object({apply:z.boolean()}).strict().parse(body).apply,s.config().memoryMode);
    return {...receipt, text:db.must("SELECT body FROM main_messages WHERE id=?",receipt.id).body};
  }));
  get("/conversation/project-memory/:id", ({id}) => projectMatchDetail(db, id));
  post("/conversation/project-memory/:id", ({id,body}) => {
    const decision = z.union([z.object({workspaceId:z.string().uuid()}).strict(), z.object({forget:z.literal(true)}).strict()]).parse(body);
    return db.tx(() => correctProjectMatch(db, id, decision));
  });
  get("/memory/manager", () => memoryManager(db));
  get("/memory", () => memories(db));
  post("/memory/:id", ({id,body}) => db.tx(() => saveMemory(db,z.string().uuid().parse(id),memoryEdit.parse(body))));
  post("/memory/:id/forget", ({id,body}) => db.tx(() => forgetMemory(db,z.string().uuid().parse(id),editVersion.parse(body).version)));
  get("/permissions", () => permissions(db,s));
  post("/runs/:id/revoke-approval",({id,body})=>{
    const {grant}=z.object({grant:z.string().uuid()}).strict().parse(body);
    return s.revokeRunGrant(id,grant);
  });
  get("/settings", () => ({
    ...s.config(),
    service: { instance, canRestart: !!options.restart, canChooseFolder: process.platform === "darwin" },
    bots: teamCandidates(db),
    usage: workspaceUsage(db),
    workspaces: projectSettings(db),
    connections: db.all("SELECT * FROM agent_connections"),
    worker: worker.lastTick,
    db: db.home,
  }));
  route("PATCH", "/settings", ({ body }) => {
    return db.tx(()=>updateSettings(s,settingsInput.parse(body)));
  });
  post("/workspaces/choose-folder", async () => {
    if (process.platform !== "darwin") throw new Problem(say("Enter the absolute project path."));
    // Selecting a path only fills the form. The user grants access on submit.
    try {
      const script = 'try\nreturn POSIX path of (choose folder with prompt "选择 Continuum 项目目录")\non error number -128\nreturn ""\nend try';
      const { stdout } = await promisify(execFile)("/usr/bin/osascript", ["-e", script], { timeout: 120000 });
      return { path: stdout.replace(/\r?\n$/, "") };
    } catch {
      throw new Problem(say("Could not open the folder picker. Enter the absolute project path."));
    }
  });
  post("/workspaces", ({ body }) => {
    const { path, name } = z.object({ path: line, name: line.max(160).optional() }).strict().parse(body);
    return db.tx(() => db.workspace(path, name));
  });
  post("/workspaces/:id/check", ({id,body})=>db.tx(()=>setProjectCheck(db,id,body)));
  route("PATCH", "/workspaces/:id", ({ id, body }) => {
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(body);
    db.must("SELECT * FROM workspaces WHERE id=?", id);
    db.run("UPDATE workspaces SET enabled=? WHERE id=?", Number(enabled), id);
    if(!enabled){revokeProjectCheck(db,id);s.clearProjectRunGrants(id);}
    return { id, enabled };
  });
  post("/goals/:id/retry-check",({id,body})=>{
    const request=z.object({source:z.number().int().positive(),grant:z.string().uuid(),last:z.string().uuid().nullable()}).strict().parse(body);
    return retries.start(id,request.source,request.grant,request.last);
  });
  post("/check-retries/:id/cancel",({id})=>{retries.cancel(id);return true;});
  get("/goals", ({ q }) =>
    db.all(
      `SELECT g.*, EXISTS(SELECT 1 FROM bot_tasks t WHERE t.root=g.id AND NOT EXISTS(SELECT 1 FROM team_receipts WHERE origin='plan:'||g.id)) coordinating, (SELECT name FROM bot_profiles WHERE goal_id=g.id) botName, w.name workspace,
        CASE WHEN g.state='blocked' OR (g.state='active' AND EXISTS(SELECT 1 FROM directory_holds h WHERE h.goal_id=g.id AND h.resolved_at IS NULL)) THEN 'blocked'
             WHEN EXISTS(SELECT 1 FROM stories st WHERE st.goal_id=g.id AND st.category='risk' AND st.verification='disputed') THEN 'at_risk'
             WHEN EXISTS(SELECT 1 FROM stories st WHERE st.goal_id=g.id AND st.verification='verified') THEN 'on_track'
             ELSE 'unknown' END health,
        (SELECT count(*) FROM inbox_items i WHERE i.goal_id=g.id AND i.status IN('pending','deferred')) pending,
        r.status latest, c.model latestModel, c.effort latestEffort, c.total latestTokens,
        r.created latestCreated, r.finished latestFinished
       FROM public_goals g JOIN workspaces w ON w.id=g.workspace_id
       LEFT JOIN agent_runs r ON r.rowid=(
         SELECT ar.rowid FROM agent_runs ar WHERE ar.goal_id=g.id ORDER BY ar.created DESC, ar.rowid DESC LIMIT 1
       )
       LEFT JOIN model_calls c ON c.source=r.id
       ORDER BY g.updated DESC LIMIT ? OFFSET ?`,
      page(q),
      offset(q),
    ),
  );
  post("/goals", ({ body }) => s.createGoal(goalInput.parse(body)));
  post("/commissions", ({ body }) => {
    const b = z
      .object({
        request: line,
        key: z.string().uuid(),
        workspaceId: z.string().uuid().optional(),
      })
      .strict()
      .parse(body);
    return s.commission(b.request, b.key, b.workspaceId);
  });
  get("/goals/:id/reports", ({ id }) => {
    s.goal(id);
    return reports(db, 0, Number.MAX_SAFE_INTEGER, id);
  });
  post("/goals/:id/preferences", ({ id, body }) => {
    const { text } = z
      .object({ text: line.max(1000) })
      .strict()
      .parse(body);
    const g = s.goal(id),
      constraints: string[] = JSON.parse(g.constraints_json),
      value = redact(text);
    if (!constraints.includes(value)) {
      if (constraints.length >= 30)
        throw new Problem(say("Too many instructions. Edit them in the goal settings first."));
      db.run(
        "UPDATE goals SET constraints_json=?,updated=? WHERE id=?",
        JSON.stringify([...constraints, value]),
        now(),
        id,
      );
    }
    return s.goal(id);
  });
  post("/goals/:id/continue-team", ({ id, body }) => {
    const { run } = z.object({ run: z.string().uuid() }).strict().parse(body);
    return continueTeam(db, id, run);
  });
  get("/goals/:id", ({ id }) => ({
    ...s.goal(id),
    ...teamDetails(db, id),
    coordinating:!!pendingPlan(db,id),
    connectorSource: decisionsForGoal(db, id),
    approvalGrant: s.goalGrant(id),
    maskedCommandGrant: s.maskedCommandGrant(id),
    usage: goalUsage(db, id),
    arrangement:
      db.one(
        "SELECT mode,cadence,notify,next_at,last_note,succeeded,attempted FROM main_tasks WHERE goal_id=?",
        id,
      ) || null,
    nativeResults: db.all(
      `SELECT m.id,m.body,m.created FROM main_refs r JOIN main_messages m ON m.id=r.message_id WHERE r.goal_id=? AND (m.origin LIKE 'watch:%' OR m.origin LIKE 'remind:%' OR m.origin LIKE 'watch-failed:%') ORDER BY seq DESC LIMIT 40`,
      id,
    ),
    checks: db.all("SELECT * FROM criterion_checks WHERE goal_id=?", id),
    workspace: db.must(
      "SELECT w.* FROM workspaces w JOIN goals g ON g.workspace_id=w.id WHERE g.id=?",
      id,
    ),
    jobs: db.all(
      "SELECT * FROM schedule_jobs WHERE goal_id=? ORDER BY next_at",
      id,
    ),
    limits: worker.limits(id),
    artifacts: db.all("SELECT * FROM artifacts WHERE goal_id=?", id),
    messages: db.all(
      "SELECT * FROM user_messages WHERE goal_id=? ORDER BY created DESC LIMIT 100",
      id,
    ),
  }));
  post("/goals/:id/revoke-approval", ({ id, body }) => {
    const { grant } = z.object({ grant: z.string().uuid() }).strict().parse(body);
    return s.revokeGoalGrant(id, grant);
  });
  route("PATCH", "/goals/:id", ({ id, body }) => {
    const b = goalInput
        .omit({ workspaceId: true, provider: true })
        .partial()
        .extend({ state: states.optional() })
        .strict()
        .parse(body),
      g = s.goal(id);
    db.run(
      "UPDATE goals SET title=?,description=?,criteria=?,constraints_json=?,priority=?,state=?,updated=? WHERE id=?",
      redact(b.title ?? g.title),
      redact(b.description ?? g.description),
      b.criteria ? JSON.stringify(b.criteria.map(redact)) : g.criteria,
      b.constraints
        ? JSON.stringify(b.constraints.map(redact))
        : g.constraints_json,
      b.priority ?? g.priority,
      b.state ?? g.state,
      now(),
      id,
    );
    return s.goal(id);
  });
  post("/goals/:id/check", ({ id, body }) => {
    const g = s.goal(id),
      input = z
        .object({ criterion: line, checked: z.boolean() })
        .strict()
        .parse(body);
    if (!JSON.parse(g.criteria).includes(input.criterion))
      throw new Problem(say("Acceptance criterion not found"));
    db.tx(() => {
      if (input.checked)
        db.run(
          "INSERT OR REPLACE INTO criterion_checks VALUES(?,?,?)",
          id,
          input.criterion,
          now(),
        );
      else
        db.run(
          "DELETE FROM criterion_checks WHERE goal_id=? AND criterion=?",
          id,
          input.criterion,
        );
      db.run(
        "INSERT INTO audit_log(actor,action,target,detail,created) VALUES(?,?,?,?,?)",
        "user",
        "criterion.check",
        id,
        JSON.stringify(input),
        now(),
      );
    });
    return input;
  });
  post("/goals/:id/start", ({ id, body }) => {
    const b = startInput.parse(body);
    return s.start(id, b.key, b.instruction, b.continue);
  });
  for (const [action, state] of [
    ["pause", "paused"],
    ["resume", "active"],
  ])
    post("/goals/:id/" + action, ({ id }) => {
      s.goal(id);
      db.run("UPDATE goals SET state=?,updated=? WHERE id=?", state, now(), id);
      return s.goal(id);
    });
  post("/goals/:id/interrupt", async ({ id }) => {
    const r = db.must(
      "SELECT * FROM agent_runs WHERE goal_id=? AND status IN('running','waiting_approval')",
      id,
    );
    if (pendingPlan(db,id)) s.event(r.id,{key:"manual-stop",type:"team.stop",title:"用户请求停止"});
    await s.adapters[r.provider].interrupt(r.id);
    return s.run(r.id);
  });
  post("/runs/:id/reconcile", ({ id }) => s.reconcile(id));
  get("/goals/:id/runs", ({ id, q }) =>
    db.all(
      "SELECT * FROM agent_runs WHERE goal_id=? ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?",
      id,
      page(q),
      offset(q),
    ),
  );
  get("/runs/:id", ({ id }) => ({
    ...s.run(id),
    selection: db.one("SELECT workload,model,effort,fallback,total FROM model_calls WHERE source=?", id) ?? null,
  }));
  get("/runs/:id/events", ({ id, q }) =>
    db.all(
      "SELECT * FROM raw_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?",
      id,
      offset({ offset: q.cursor }),
      page(q),
    ),
  );
  get("/runs/:id/artifacts", ({ id }) =>
    db.all("SELECT * FROM artifacts WHERE run_id=?", id),
  );
  get("/stories", ({ q }) =>
    db.all(
      "SELECT s.*,g.title goal,g.provider FROM stories s JOIN goals g ON g.id=s.goal_id WHERE (? IS NULL OR goal_id=?) AND s.updated>=? ORDER BY materiality DESC,s.updated DESC LIMIT ? OFFSET ?",
      q.goalId || null,
      q.goalId || null,
      q.since || "",
      page(q),
      offset(q),
    ),
  );
  get("/stories/:id", ({ id }) =>
    db.must("SELECT * FROM stories WHERE id=?", id),
  );
  get("/stories/:id/events", ({ id, q }) =>
    db.all(
      "SELECT e.* FROM raw_events e JOIN story_events se ON se.event_id=e.id WHERE se.story_id=? AND e.seq<=? ORDER BY e.seq DESC LIMIT ? OFFSET ?",
      id,
      q.until ? offset({ offset: q.until }) : Number.MAX_SAFE_INTEGER,
      page(q),
      offset(q),
    ),
  );
  get("/briefings", ({ q }) =>
    db
      .all(
        "SELECT * FROM briefings ORDER BY rowid DESC LIMIT ? OFFSET ?",
        page(q),
        offset(q),
      )
      .map(unpack),
  );
  get("/briefings/:id", ({ id }) =>
    unpack(db.must("SELECT * FROM briefings WHERE id=?", id)),
  );
  post("/briefings/generate", ({ body }) =>
    generate(db, windowInput.parse(body?.window ?? "since")),
  );
  post("/briefings/:id/acknowledge", ({ id }) => acknowledge(db, id));
  get("/inbox", ({ q }) =>
    db.all(
      "SELECT i.*,g.title goal,r.provider FROM inbox_items i JOIN goals g ON g.id=i.goal_id JOIN agent_runs r ON r.id=i.run_id WHERE (? IS NULL OR i.status=?) ORDER BY i.status IN('pending','deferred') DESC,i.created DESC LIMIT ? OFFSET ?",
      q.status || null,
      q.status || null,
      page(q),
      offset(q),
    ),
  );
  get("/inbox/:id", ({ id }) => {
    const item = db.must("SELECT i.*,g.title goal,r.provider FROM inbox_items i JOIN goals g ON g.id=i.goal_id JOIN agent_runs r ON r.id=i.run_id WHERE i.id=?", id);
    return {
      ...item,
      allow_for_session: !!item.single_use && ["pending", "deferred"].includes(item.status) &&
        !!s.adapters[item.provider].canApproveForSession?.(item.run_id, item.request_id),
      audit: db.all("SELECT * FROM audit_log WHERE target=? ORDER BY id DESC", id),
    };
  });
  post("/inbox/:id/decision", ({ id, body }) => s.decide(id, body));
  post("/inbox/:id/review", ({ id, body }) =>
    s.reviewCommand(id, z.object({ version: z.number().int().positive() }).strict().parse(body).version));
  get("/activity", ({ q }) => {
    const clauses = ["e.seq>?"],
      args: (string | number)[] = [offset({ offset: q.cursor })];
    for (const [key, col] of Object.entries({
      goalId: "e.goal_id",
      type: "e.type",
      runId: "e.run_id",
      severity: "e.severity",
      provider: "r.provider",
    }))
      if (q[key]) {
        clauses.push(col + "=?");
        args.push(q[key]);
      }
    if (q.search) {
      clauses.push("(e.title LIKE ? OR e.method LIKE ?)");
      args.push("%" + q.search + "%", "%" + q.search + "%");
    }
    return db.all(
      "SELECT e.*,g.title goal,r.provider FROM raw_events e JOIN goals g ON g.id=e.goal_id JOIN agent_runs r ON r.id=e.run_id WHERE " +
        clauses.join(" AND ") +
        " ORDER BY e.seq " +
        (q.cursor ? "ASC" : "DESC") +
        " LIMIT ? OFFSET ?",
      ...args,
      page(q),
      offset(q),
    );
  });
  get("/events/:id", ({ id }) =>
    db.must("SELECT * FROM raw_events WHERE id=?", id),
  );
  post("/goals/:id/schedules", ({ id, body }) => {
    const g = s.goal(id);
    if (db.one("SELECT 1 FROM main_tasks WHERE goal_id=?", id))
      throw new Problem(say("Change this assignment’s schedule in main chat to avoid duplicate runs."));
    db.allowed(g.workspace_id);
    if (g.state !== "active") throw new Problem(say("Resume the goal first."));
    const b = scheduleInput.parse(body),
      jobId = uid();
    db.run(
      "INSERT INTO schedule_jobs(id,goal_id,kind,instruction,minutes,next_at,state) VALUES(?,?,?,?,?,?,'enabled')",
      jobId,
      id,
      b.kind,
      redact(b.instruction),
      b.minutes,
      new Date(b.nextAt).toISOString(),
    );
    return db.must("SELECT * FROM schedule_jobs WHERE id=?", jobId);
  });
  route("PATCH", "/goals/:id/limits", ({ id, body }) => {
    s.goal(id);
    const cfg = settingsInput.omit({ dailyTime: true, memoryMode: true, provider: true }).parse(body);
    db.run(
      "INSERT INTO goal_limits VALUES(?,?) ON CONFLICT(goal_id) DO UPDATE SET config=excluded.config",
      id,
      JSON.stringify({ ...worker.limits(id), ...cfg }),
    );
    return worker.limits(id);
  });
  post("/schedules/:id/stop", ({ id }) => {
    db.must("SELECT * FROM schedule_jobs WHERE id=?", id);
    db.run(
      "UPDATE schedule_jobs SET state='disabled',lease=NULL,lease_until=NULL WHERE id=?",
      id,
    );
    return { id };
  });
  post("/chat/messages", ({ body }) => {
    const b = chatInput.parse(body);
    s.goal(b.goalId);
    let context = "";
    if (b.scope === "story" || b.scope === "approval") {
      const row =
        b.scope === "story"
          ? db.must("SELECT * FROM stories WHERE id=?", b.ref)
          : s.inbox(b.ref);
      if (row.goal_id !== b.goalId) throw new Problem(say("This context belongs to a different goal."));
      context = row.title + "\n";
    } else if (
      (b.scope === "goal" && b.ref !== b.goalId) ||
      (b.scope === "all" && b.ref !== "all")
    )
      throw new Problem(say("Context mismatch"));
    const source =
      b.scope === "story"
        ? db.one(
            "SELECT e.run_id id FROM stories s JOIN raw_events e ON e.seq=s.last_seq WHERE s.id=?",
            b.ref,
          )
        : b.scope === "approval"
          ? { id: s.inbox(b.ref).run_id }
          : b.scope === "goal"
            ? db.one(
                "SELECT id FROM agent_runs WHERE goal_id=? ORDER BY created DESC LIMIT 1",
                b.goalId,
              )
            : null;
    const id = uid();
    db.run(
      "INSERT INTO user_messages(id,goal_id,scope,ref,content,created,status,source_run) VALUES(?,?,?,?,?,?,'queued',?)",
      id,
      b.goalId,
      b.scope,
      b.ref,
      redact(context + b.content),
      now(),
      source?.id || null,
    );
    return db.must("SELECT * FROM user_messages WHERE id=?", id);
  });
  const streams = new Set<ServerResponse>();
  // SQLite invokes the hook inside the transaction. Read its committed cursor
  // on the next event-loop turn, coalescing writes and ignoring rollbacks.
  let chatWake: ReturnType<typeof setImmediate> | undefined;
  db.db.function("wake_conversation", () => {
    chatWake ??= setImmediate(() => {
      chatWake = undefined;
      s.bus.emit("conversation", chatVersion());
    });
    return null;
  });
  db.db.exec(`CREATE TEMP TRIGGER wake_chat AFTER INSERT ON conversation_changes
    BEGIN SELECT wake_conversation(); END`);
  // Inline group replies and reads in another window have no raw run event.
  let unreadVersion = 0;
  let unreadWake: ReturnType<typeof setImmediate> | undefined;
  db.db.function("wake_unread", () => {
    unreadWake ??= setImmediate(() => {
      unreadWake = undefined;
      unreadVersion++;
      s.bus.emit("unread");
    });
    return null;
  });
  db.db.exec(`CREATE TEMP TRIGGER unread_added AFTER INSERT ON unread_replies
    BEGIN SELECT wake_unread(); END;
    CREATE TEMP TRIGGER study_changed AFTER UPDATE OF version,failed ON bot_study
    BEGIN SELECT wake_unread(); END;
    CREATE TEMP TRIGGER unread_removed AFTER DELETE ON unread_replies
    BEGIN SELECT wake_unread(); END`);
  // Invalidate just the parent card on public progress, not on raw tool traffic.
  const eventKey = "(SELECT key FROM agent_runs WHERE id=NEW.run_id)";
  for (const [name, event, key] of [
    ["queued", "INSERT ON user_messages", "NEW.id"],
    ["turn", "UPDATE OF turn_id ON agent_runs WHEN NEW.turn_id IS NOT OLD.turn_id", "NEW.key"],
    ["supplement", "INSERT ON document_supplements", "(SELECT key FROM agent_runs WHERE id=NEW.run)"],
    ["supplement_state", "UPDATE OF state ON document_supplements", "(SELECT key FROM agent_runs WHERE id=NEW.run)"],
    ["started", "INSERT ON agent_runs", "NEW.key"],
    ["changed", "UPDATE OF status ON agent_runs WHEN OLD.status IS NOT NEW.status", "NEW.key"],
    ["usage", "UPDATE OF total ON model_calls WHEN NEW.total IS NOT OLD.total",
      "(SELECT t.task_key FROM agent_runs r JOIN bot_tasks t ON t.goal_id=r.goal_id WHERE r.id=NEW.source)"],
    ["edit", `INSERT ON raw_events WHEN NEW.type='file.changed'
      AND json_extract(NEW.payload,'$.status')='completed' AND json_type(NEW.payload,'$.path')='text'`,
      `(SELECT d.task_key FROM team_dispatch d JOIN agent_runs a ON a.key=d.dispatch_key AND a.goal_id=d.goal_id
        WHERE a.id=NEW.run_id AND NOT EXISTS(SELECT 1 FROM bot_task_reads ro WHERE ro.task_key=d.task_key)
        AND NOT EXISTS(SELECT 1 FROM bot_task_reports rp WHERE rp.task_key=d.task_key))`],
    ["progress", `INSERT ON raw_events WHEN NEW.type IN ('context.compacted','team.activity') OR
      (NEW.type='agent.message' AND json_extract(NEW.payload,'$.phase')='commentary'
        AND coalesce(json_extract(NEW.payload,'$.delivery'),'')!='async'
        AND json_extract(NEW.payload,'$.followup') IS NULL)`, eventKey],
  ]) db.db.exec(`CREATE TEMP TRIGGER chat_team_${name} AFTER ${event}
    BEGIN
      INSERT OR REPLACE INTO conversation_changes(message_id)
        SELECT m.id FROM bot_tasks t JOIN main_refs ref ON ref.goal_id=t.root
        JOIN main_messages m ON m.id=ref.message_id
        WHERE t.task_key=${key} AND m.kind='ack' ORDER BY m.seq LIMIT 1;
    END`);
  app.addHook("preClose", async () => {
    restarting = true;
    for (const res of streams) res.end();
  });
  app.get(prefix + "/stream", (req, reply) => {
    if (restarting) throw new Problem(say("Workspace is restarting"), 503);
    let cursor = offset({
      offset: String(
        req.headers["last-event-id"] || (req.query as any).cursor || 0,
      ),
    });
    const latest = db.must(
      "SELECT coalesce(max(seq),0) seq FROM raw_events",
    ).seq;
    if (cursor > latest) cursor = 0;
    reply.hijack();
    const res = reply.raw;
    streams.add(res);
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    const client = z.string().uuid().safeParse((req.query as Record<string,string>).page);
    const trace = (stage: string, version?: number) =>
      db.run("INSERT INTO conversation_log(stage,page_id,version) VALUES(?,?,?)", stage, client.success ? client.data : null, version ?? null);
    trace("stream_open");
    let blocked = false, chatCursor = -1, latestChat = chatVersion(), unreadCursor = unreadVersion;
    const drain = () => {
      blocked = true;
      trace("backpressure", chatCursor);
      res.once("drain", () => { trace("drain", chatCursor); blocked = false; flush(); });
    };
    const flush = () => {
      if (blocked || res.destroyed || res.writableEnded) return;
      if (unreadCursor !== unreadVersion) {
        unreadCursor = unreadVersion;
        if (!res.write("event: unread\ndata: " + unreadCursor + "\n\n")) return drain();
      }
      if (chatCursor !== latestChat) {
        chatCursor = latestChat;
        trace("stream_write", chatCursor);
        if (!res.write("event: conversation\ndata: " + chatCursor + "\n\n")) return drain();
      }
      for (;;) {
        const rows = db.all(
          "SELECT seq,id,goal_id,type FROM raw_events WHERE seq>? ORDER BY seq LIMIT 100",
          cursor,
        );
        for (const e of rows) {
          cursor = e.seq;
          if (
            !res.write(
              "id: " +
                e.seq +
                "\nevent: change\ndata: " +
                JSON.stringify(e) +
                "\n\n",
            )
          ) {
            return drain();
          }
        }
        if (rows.length < 100) return;
      }
    };
    const chatChanged = (version: number) => { latestChat = version; flush(); };
    s.bus.on("conversation", chatChanged);
    s.bus.on("event", flush);
    s.bus.on("unread", flush);
    flush();
    const timer = setInterval(() => {
      if (!blocked && !res.writableEnded) res.write(": heartbeat\n\n");
    }, 15000);
    res.on("close", () => {
      if (db.db.isOpen) trace("stream_close", chatCursor);
      streams.delete(res);
      clearInterval(timer);
      s.bus.off("conversation", chatChanged);
      s.bus.off("event", flush);
      s.bus.off("unread", flush);
    });
  });
  const dist = resolve(options.webDist ?? "apps/web/dist");
  app.get("/favicon.png", (_req, reply) =>
    reply.type("image/png").send(readFileSync(join(dist, "favicon.png"))),
  );
  app.get("/*", (req, reply) => {
    const path = (req.params as any)["*"];
    if (path.startsWith("api/") || path.includes(".."))
      throw new Problem(say("Path not found"), 404);
    const asset = /^assets\/[\w.-]+\.(css|m?js)$/.exec(path);
    if (path.includes(".") && !asset) throw new Problem(say("Resource not found"), 404);
    try {
      return reply
        .type(
          asset
            ? asset[1] === "css"
              ? "text/css"
              : "application/javascript"
            : "text/html",
        )
        .send(readFileSync(join(dist, asset ? path : "index.html")));
    } catch {
      throw new Problem(say("Build the web assets first."), 404);
    }
  });
  if (options.worker !== false) {
    worker.start();
    agenda.start();
    connectors.start();
  }
  app.addHook("onClose", async () => {
    await Promise.all([worker.stop(), agenda.stop(), connectors.stop(), conversation.drain()]);
    if (chatWake) clearImmediate(chatWake);
    stopNotices?.();
    await retries.close();
    s.close();
  });
  return { app, s, db, retries, worker, token, conversation, creator, agenda, connectors };
}

import { creatorResponse, creatorTemplate } from "./bot-creator.ts";
import { routine } from "./routines.ts";
import { toolRecord } from "./tool-library.ts";
import { groupSummary,groupDetail,groupPage } from "./groups.ts";
import { taskBrief, skillSnapshot, librarySkill,botConversation,botDetail,botSummary,mainBotView } from "./bots.ts";
import { replyQuote } from "./reply-quote.ts";
import { connectorDraft, connectorHistory, connectorView } from "./connectors.ts";
import { conversationLogEntry } from "./conversation-log.ts";
import { z, type ZodTypeAny } from "zod";
import { monitor, runProgress, workStatus } from "./monitor.ts";
const id = z.string().uuid(),
  str = z.string(),
  row = (shape: Record<string, ZodTypeAny>) => z.object(shape).passthrough();
const provider = z.enum(["demo", "codex", "claude"]),
  status = z.enum([
    "queued",
    "starting",
    "running",
    "waiting_approval",
    "succeeded",
    "failed",
    "interrupted",
    "unknown",
  ]);
const botSchedule = z.object({
  id,
  title: str,
  state: z.enum(["active", "paused", "blocked"]),
  runStatus: status.nullable(),
  nextAt: str.nullable(),
});
export type BotSchedule = z.infer<typeof botSchedule>;
const draftTarget = z.object({
  kind: z.enum(["bot", "group"]),
  thread: id,
  owner: id,
  name: str,
  title: str,
});
export type DraftTarget = z.infer<typeof draftTarget>;
const messagePreview = z.object({
  created: str,
  question: z.boolean(),
  conversation: str.optional(),
  text: str,
}).nullable();
export type MessagePreview = z.infer<typeof messagePreview>;
const messageMatches = z.object({
  matches: z.array(z.object({
    id: str,
    seq: z.number().int(),
    created: str,
    question: str.optional(),
    reply: str.optional(),
  })),
  more: z.boolean(),
});
export type MessageMatches = z.infer<typeof messageMatches>;
const goal = row({
    id,
    title: str,
    description: str,
    workspace_id: id,
    provider,
    state: str,
    criteria: str,
    constraints_json: str,
  }),
  run = row({
    id,
    goal_id: id,
    provider,
    status,
    thread_id: str.nullable(),
    turn_id: str.nullable(),
    created: str,
  }),
  event = row({
    id,
    goal_id: id,
    run_id: id,
    seq: z.number().int(),
    type: str,
    received: str,
    method: str,
    payload: str,
  });
const story = row({
  id,
  goal_id: id,
  title: str,
  version: z.number(),
  verification: z.enum(["reported", "verified", "unverified", "disputed"]),
  materiality: z.number().min(0).max(1),
});
const item = row({
  id,
  run_id: id,
  goal_id: id,
  request_id: str,
  action: str,
  kind: z.enum(["approval", "input", "decision"]),
  allow_for_run: z.union([z.literal(0), z.literal(1)]),
  single_use: z.union([z.literal(0), z.literal(1)]),
  masked_command: z.union([z.literal(0), z.literal(1)]),
  status: str,
  version: z.number().int(),
});
const schedule = row({ id, goal_id: id, next_at: str, state: str }),
  file = row({
    id,
    goal_id: id,
    run_id: id,
    path: str,
    verified: str.nullable(),
  });
const report = row({
  id,
  goal_id: id,
  run_id: id,
  title: str,
  summary: str,
  updated: str,
});
const briefing = row({
  id,
  generated: str,
  count: z.number(),
  quiet: z.boolean(),
  reports: z.array(report).optional(),
  sections: z.object({
    needs: z.array(row({ id })),
    outcomes: z.array(story),
    changes: z.array(story),
    insights: z.array(story),
    next: z.array(row({ id })),
  }),
});
const workspace = row({ id, path: str, enabled: z.number() }),
  connection = row({ id: provider, state: str, detail: str }),
  cfg = row({
    dailyTime: str,
    budget: z.number(),
    cooldown: z.number(),
    maxMinutes: z.number(),
  });
const count = z.number().int().nonnegative().nullable();
const usage = z.object({ input: count, output: count, total: count });
const conversationTurn = z.object({ id, seq: z.number().int(), prompt: str, reply: str.nullable() });
export type ConversationTurn = z.infer<typeof conversationTurn>;
const replyFile = z.object({ reference: str, canOpen: z.boolean(), canPreview: z.boolean() });
export type ReplyFile = z.infer<typeof replyFile>;
const projectMemoryUse = z.object({
  id: z.number().int(), subject: str, cue: str, projectName: str, workspaceId:id, goal: str.nullable(),
});
export type ProjectMemoryUse = z.infer<typeof projectMemoryUse>;
const memoryOrigin = z.enum(["learned", "chat", "settings", "correction"]);
const memorySources = z.array(z.object({id, text:str, created:str}));
const projectMemoryDetail = z.object({
  origin: memoryOrigin,
  current: z.boolean(),
  currentRule: z.object({subject:str, cue:str, projectName:str}).nullable(),
  sources: memorySources,
});
export type ProjectMemoryDetail = z.infer<typeof projectMemoryDetail>;
const deliveryFile = z.object({
  path: str,
  protectedInputs: z.object({
    count: z.number().int().positive().safe(),
    state: z.enum(["unchanged", "changed", "unavailable"]),
  }).optional(),
  downloadable: z.boolean().optional(),
  discovered: z.boolean().optional(),
  calendar: z.boolean().optional(),
  state: z.enum(["updated", "unchanged", "empty", "unavailable", "invalid", "limit", "broken", "replaced"]),
  format: z.enum(["metadata", "text", "json", "table", "bad-json", "bad-table", "bad-text", "blank", "extra-blank", "wrong-header", "wrong-heading", "wrong-array", "wrong-total", "wrong-adjustment", "wrong-selection", "wrong-pack", "wrong-coverage", "wrong-fields", "wrong-order", "wrong-mask", "wrong-clauses", "wrong-position"]).optional(),
  bytes: z.number().nonnegative().optional(),
});
export type DeliveryCheck = z.infer<typeof deliveryFile>;
const fileRevision = z.object({
  imageConsent: z.object({images:z.array(id).min(1).max(4),recipients:z.array(z.object({id,name:str,provider:z.enum(["claude","codex"]),revision:z.number().int()})).length(2)}).optional(),
  writer: str,
  reviewer: str,
  sources: z.array(str),
  requested: z.boolean(),
});
export type FileRevision = z.infer<typeof fileRevision>;
const supplements = z.object({
  run: id.optional(),
  remaining: z.number().int().positive().optional(),
  notes: z.array(z.object({
    content: str,
    state: z.enum(["sending","queued","received","accepted","included","continued","rejected","unconfirmed","unlinked"]),
  })),
});
export type TeamSupplements = z.infer<typeof supplements>;
const conversationRows = z.array(
  row({
    id,
    seq: z.number().int(),
    role: z.enum(["user", "assistant"]),
    kind: str,
    body: str,
    created: str,
    refs: z.array(row({ id, title: str })),
    images: z.array(id),
    documents: z.array(str).optional(),
    fileChecks: z.array(deliveryFile).optional(),
    fileRepair: z.enum(["available", "requested"]).optional(),
    repairTeam: z.object({ writer: str, reviewer: str, revise: str.optional() }).optional(),
    fileRevision: fileRevision.optional(),
    supplements: supplements.optional(),
    projectMemories: z.array(projectMemoryUse),
    quote: replyQuote.nullable(),
    approvalGoal: id.nullable(),
    approvalTotal: z.number().int().nullable(),
    approvalPending: z.number().int().nullable(),
    nextApproval: id.nullable(),
  }),
);
import { memoryContent, memoryRow } from "./chat-memory.ts";

const memoryManagerView = z.object({
  saved: z.array(memoryRow.extend({
    origin: memoryOrigin, sources: memorySources,
    lastUse: z.object({kind:z.enum(["suggestion","automatic"]), created:str, text:str}).nullable(),
  })),
  pending: z.array(memoryContent.extend({
    id, version:z.number().int().nonnegative(), created:str, operation:z.enum(["save","forget"]), origin:z.enum(["learned","chat"]), sources:memorySources,
  })),
  learning: z.array(z.object({subject:str,cue:str,projectName:str,selections:z.number().int()})),
});
export type MemoryManagerView = z.infer<typeof memoryManagerView>;

const watchResults = z.array(z.union([
    z.object({ source: str, id }), z.object({ source: str, error: str }),
  ]));

export const outputs: Record<string, ZodTypeAny> = {
  "GET /bot-tools": z.array(toolRecord),
  "POST /bot-tools": id,
  "PATCH /bot-tools/:id": id,
  "POST /bot-tools/:id/remove": id,
  "POST /bot-tools/:id/revoke": id,
  "GET /shared-skills": z.array(librarySkill),
  "POST /shared-skills": id,
  "PATCH /shared-skills/:id": id,
  "POST /shared-skills/:id/remove": id,
  "GET /main-bot": mainBotView,
  "GET /main-bot/schedules": z.array(botSchedule),
  "PATCH /main-bot": mainBotView,
  "GET /groups": z.array(groupSummary),
  "POST /chat-replies/unread": z.number().int().positive(),
  "POST /chat-replies/read": z.number().int().nonnegative(),
  "POST /groups": id,
  "GET /groups/:id": groupDetail,
  "PATCH /groups/:id": id,
  "POST /groups/:id/threads": id,
  "GET /group-briefs/:id": taskBrief,
  "POST /group-briefs/:id": taskBrief,
  "GET /bot-routines/:id": z.array(routine),
  "POST /bot-routines/:id": id,
  "GET /bot-briefs/:id": taskBrief,
  "POST /bot-briefs/:id": taskBrief,
  "GET /group-threads/:id/messages": groupPage,
  "POST /group-threads/:id/messages": id,
  "GET /bots": z.array(botSummary),
  "GET /bots/:id/schedules": z.array(botSchedule),
  "GET /bot-creator/templates/:id": creatorTemplate,
  "POST /bot-creator/draft": creatorResponse,
  "POST /bots": id,
  "GET /bots/:id": botDetail,
  "GET /bots/:id/skill-history": z.array(skillSnapshot).max(20),
  "GET /bots/:id/conversations": z.array(botConversation),
  "POST /bots/:id/conversations": id,
  "PATCH /bots/:id/conversations": id,
  "PATCH /bots/:id": id,
  "POST /bots/:id/reviews": id,
  "POST /bots/:id/reviews/answer": id,
  "POST /bots/:id/reviews/stop": id,
  "POST /bots/:id/messages": id,
  "POST /bots/:id/messages/withdraw": id,
  "POST /bots/:id/messages/steer": id,
  "POST /bots/:id/messages/queue": id,
  "POST /bots/:id/learning": id,
  "POST /bots/:id/study": id,
  "POST /bots/:id/updates": id,
  "GET /connectors": connectorView,
  "POST /connectors/gitlab/setup": z.object({ base: str, redirect: str }),
  "POST /connectors/gitlab/instances": id,
  "POST /connectors/gitlab/instances/:id": id,
  "POST /connectors/gitlab/instances/:id/authorize": z.object({ id, url: str }),
  "POST /connectors/gitlab/authorization/:id/callback": z.boolean(),
  "POST /connectors/gitlab/authorization/:id/status": z.object({
    status: z.enum(["pending", "exchanging", "authorized", "denied", "failed", "expired"]), account: id.optional(),
    manual: z.object({ instance: id, url: str }).optional(),
  }),
  "POST /connectors/gitlab/authorization/:id/cancel": z.boolean(),
  "POST /connectors/gitlab/accounts/:id/repositories": z.array(z.object({ name: str })),
  "POST /connectors/gitlab/accounts/:id/watch": watchResults,
  "POST /connectors/gitlab/accounts/:id/disconnect": z.boolean(),
  "POST /connectors/github/device": z.object({ id, userCode: str, expiresAt: z.number(), interval: z.number() }),
  "POST /connectors/github/device/:id/poll": z.object({
    phase: z.enum(["pending", "choose", "denied", "expired"]),
    interval: z.number(),
  }),
  "POST /connectors/github/device/:id/repositories": z.array(z.object({ name: str })),
  "POST /connectors/github/device/:id/cancel": z.boolean(),
  "POST /connectors/github/device/:id/connect": id,
  "POST /connectors/github/device/:id/account": id,
  "POST /connectors/github/manager": id.nullable(),
  "POST /connectors/github/accounts/:id/repositories": z.array(z.object({ name: str })),
  "POST /connectors/github/accounts/:id/watch": watchResults,
  "GET /connectors/:id/history": connectorHistory,
  "GET /connectors/drafts/:id": connectorDraft,
  "POST /connectors": id,
  "POST /connectors/:id/sync": z.boolean(),
  "POST /connectors/:id/disconnect": z.boolean(),
  "POST /connector-subscriptions": id,
  "POST /connector-subscriptions/:id": z.boolean(),
  "POST /conversation/memory/:id": row({id, text:str}),
  "GET /conversation/project-memory/:id": projectMemoryDetail,
  "POST /conversation/project-memory/:id": row({id}),
  "GET /memory/manager": memoryManagerView,
  "GET /memory": z.array(memoryRow),
  "POST /memory/:id": row({ id }),
  "POST /memory/:id/forget": row({ id }),
  "GET /conversation/library": z.array(file),
  "GET /conversation/draft-targets": z.array(draftTarget),
  "POST /conversation/preview": messagePreview,
  "POST /conversation/search": messageMatches,
  "GET /conversation": conversationRows,
  "GET /conversation/turns": z.object({ turns: z.array(conversationTurn), more: z.boolean() }),
  "GET /conversation/changes": row({ rows: conversationRows, version: z.number().int(), more: z.boolean() }),
  "GET /conversation/approvals/:id": z.array(row({ id, seq: z.number().int(), status: str, title: str, created: str })),
  "POST /conversation/file-text": z.string(),
  "GET /conversation/messages/:id/files": z.array(replyFile),
  "POST /conversation/messages/:id/verify-downloads": z.literal(true),
  "POST /conversation/teams/:id/supplement": z.literal(true),
  "POST /conversation/messages/:id/revise-document": z.literal(true),
  "POST /conversation/messages/:id/repair-files": z.literal(true),
  "POST /conversation/messages/:id/open-file": z.literal(true),
  "POST /conversation/messages": row({ id, seq: z.number().int(), created: str, body: str }),
  "POST /conversation/projects/:id": row({ id }),
  "POST /conversation/directories/:id": row({ id }),
  "GET /session": row({ token: str }),
  "GET /health": row({ ready: z.boolean(), instance: id }),
  "POST /system/restart": z.object({ instance: id, accepted: z.literal(true) }),
  "GET /system/status": row({
    db: str,
    worker: z.object({ lastTick: str.nullable(), error: str.nullable() }),
    connections: z.array(connection),
  }),
  "GET /system/monitor": monitor,
  "GET /conversation/run-progress": runProgress,
  "GET /conversation/work-status": workStatus,
  "POST /conversation/log": z.boolean(),
  "POST /conversation/log/open-folder": z.literal(true),
  "GET /conversation/log": z.array(conversationLogEntry),
  "GET /agent-connections": z.array(connection),
  "POST /agent-connections/check": row({
    installed: z.boolean(),
    ready: z.boolean(),
    version: str,
    detail: str,
  }),
  "GET /models": z.object({
    models: z.array(z.object({ id: str, name: str, efforts: z.array(str) })),
    choices: z.record(z.object({ model: str.optional(), effort: str.optional() })),
    recent: z.array(z.object({ kind: str, workload: str, model: str.nullable(), effort: str.nullable(),
      fallback: z.number(), started: str, finished: str.nullable(), total: z.number().nullable(), outcome: str })),
  }),
  "GET /permissions": row({
    pending:z.array(row({id,title:str,project:str,status:str})),
    grants:z.array(row({target:id,source:id,title:str,project:str,scope:z.enum(["run","assignment"])})),
    blocked:z.array(row({root:id,title:str,recovery:row({project:str})})),
    folders:z.array(row({id,name:str,path:str,writable:z.number()})),
    projects:z.array(workspace),home:str,
  }),
  "POST /runs/:id/revoke-approval":row({id}),
  "GET /settings": cfg.extend({
    provider: mainBotView.shape.provider,
    usage: z.object({ conversation: usage, goals: usage, all: usage }),
    service: z.object({ instance: id, canRestart: z.boolean(), canChooseFolder: z.boolean() }),
  }),
  "PATCH /settings": cfg.extend({ provider: mainBotView.shape.provider }),
  "POST /workspaces": workspace,
  "POST /workspaces/:id/check": z.union([row({id}),row({revoked:z.literal(true)})]),
  "POST /workspaces/choose-folder": row({ path: str }),
  "PATCH /workspaces/:id": row({ id, enabled: z.boolean() }),
  "GET /goals": z.array(goal.extend({
    latest: status.nullable(), latestModel: str.nullable(), latestEffort: str.nullable(),
    latestTokens: z.number().int().nonnegative().nullable(), latestCreated: str.nullable(), latestFinished: str.nullable(),
  })),
  "GET /goals/:id": goal.extend({ usage, approvalGrant: id.nullable(), maskedCommandGrant: id.nullable() }),
  "POST /goals/:id/revoke-approval": row({ id }),
  "PATCH /goals/:id": goal,
  "POST /goals": goal,
  "POST /commissions": goal,
  "POST /goals/:id/preferences": goal,
  "GET /goals/:id/reports": z.array(report),
  "POST /goals/:id/pause": goal,
  "POST /goals/:id/resume": goal,
  "POST /goals/:id/retry-check": row({id}),
  "POST /check-retries/:id/cancel": z.literal(true),
  "POST /goals/:id/continue-team": z.literal(true),
  "POST /goals/:id/check": row({ criterion: str, checked: z.boolean() }),
  "POST /goals/:id/start": run,
  "POST /goals/:id/interrupt": run,
  "POST /runs/:id/reconcile": run,
  "GET /goals/:id/runs": z.array(run),
  "GET /runs/:id": run.extend({ selection: z.object({
    workload: str, model: str.nullable(), effort: str.nullable(), fallback: z.number(), total: z.number().nullable(),
  }).nullable() }),
  "GET /runs/:id/events": z.array(event),
  "GET /runs/:id/artifacts": z.array(file),
  "GET /stories": z.array(story),
  "GET /stories/:id": story,
  "GET /stories/:id/events": z.array(event),
  "GET /briefings": z.array(briefing),
  "GET /briefings/:id": briefing,
  "POST /briefings/generate": briefing,
  "POST /briefings/:id/acknowledge": row({
    seq: z.number(),
    reviewed: str.nullable(),
  }),
  "GET /inbox": z.array(item),
  "GET /inbox/:id": item.extend({ allow_for_session: z.boolean() }),
  "POST /inbox/:id/review": z.object({ command: str, cwd: str, reviewKey: id }),
  "POST /inbox/:id/decision": item,
  "GET /activity": z.array(event),
  "GET /events/:id": event,
  "POST /goals/:id/schedules": schedule,
  "PATCH /goals/:id/limits": cfg,
  "POST /schedules/:id/stop": row({ id }),
  "POST /chat/messages": row({
    id,
    goal_id: id,
    scope: str,
    ref: str,
    content: str,
    status: str,
  }),
};

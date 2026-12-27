import { z } from "zod";

import { avatars } from "./bot-avatars.ts";

const note = z.string().trim().max(600).default("");
export const taskBrief = z.object({
  version: z.number().int().nonnegative(),
  goal: note, requirements: note, progress: note, questions: note, artifacts: note, next: note,
}).strict();
export type TaskBrief = z.infer<typeof taskBrief>;

export const libraryRef = z.object({id:z.string().uuid(),revision:z.number().int().positive()}).strict();
export const skillContent = z.object({
  name: z.string().trim().min(1).max(48),
  instructions: z.string().trim().min(1).max(1200),
}).strict();
export const librarySkill = skillContent.extend({...libraryRef.shape, bots:z.array(z.string())});
export type LibrarySkill = z.infer<typeof librarySkill>;
export const skills = z.array(skillContent.extend({
  shared: libraryRef.optional(),
  enabled: z.boolean(),
}).strict()).max(8).refine(items =>
  new Set(items.map(s=>s.name.toLowerCase())).size===items.length &&
  items.filter(s=>s.enabled).reduce((n,s)=>n+s.instructions.length,0)<=4000);
export type Skill = z.infer<typeof skills>[number];

export const skillSnapshot = z.object({
  revision: z.number().int().positive(),
  savedAt: z.string().datetime(),
  skills,
}).strict();
export type SkillSnapshot = z.infer<typeof skillSnapshot>;

export const botAccess = z.object({
  readOnly: z.boolean().default(false),
  batchRead: z.boolean().default(true),
  checks: z.boolean().default(true),
  desktop: z.boolean().default(true),
  claudeFiles: z.boolean().default(true),
  claudeSearch: z.boolean().default(true),
}).strict();
export type BotAccess = z.infer<typeof botAccess>;
export const defaultAccess = botAccess.parse({});
const botConnections=z.array(z.object({
  id:z.string().uuid(), recent:z.boolean(),
}).strict()).max(128).refine(a=>new Set(a.map(c=>c.id)).size===a.length);
export type BotConnection=z.infer<typeof botConnections>[number];
export const capabilities = z.object({
  extensions:z.array(libraryRef).max(8).refine(a=>new Set(a.map(t=>t.id)).size===a.length).optional(),
  connectors:botConnections.nullish(),
  capabilityRevision:z.number().int().nonnegative().optional(),
  access: botAccess.optional(),
  skills: skills.optional(),
}).strict();
export type Capabilities = z.infer<typeof capabilities>;

const folder = z
  .object({ path: z.string().min(1).max(4096), writable: z.boolean() })
  .strict();
export type BotFolder = z.infer<typeof folder>;
export const botProfile = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^[\p{L}\p{N}_-]{1,32}$/u),
    ...capabilities.shape,
    avatar: z.enum(avatars).default(avatars[0]),
    folders: z.array(folder).max(32).default([]),
    dailyRuns: z.number().int().min(0).max(1000000).default(0),
    dailyTokens: z.number().int().min(0).max(1000000000000).default(0),
    automatic: z.boolean().default(false),
    topics: z.array(z.string().trim().min(2).max(48)).max(12).optional(),
    follow: z.boolean().optional(),
    contextual: z.boolean().optional(),
    role: z.string().trim().min(1).max(1000),
    memory: z.string().trim().max(4000).default(""),
    privateNote: z.string().trim().max(4000).optional(),
    privateStarter: z.string().trim().max(1000).optional(),
    noteVersion: z.number().int().nonnegative().optional(),
    provider: z.enum(["codex", "claude"]),
  })
  .strict();

export const unreadReply = z.object({
  mark: z.number().int().positive().optional(),
  thread: z.string().uuid(),
  title: z.string(),
  seq: z.number().int().positive(),
});

export const botSummary = botProfile
  .omit({ topics:true, memory: true, privateNote:true, privateStarter:true, noteVersion:true, folders: true, skills:true, extensions:true, access:true, connectors:true, capabilityRevision:true })
  .extend({
    id: z.string().uuid(),
    revision: z.number().int(),
    volunteers: z.boolean().optional(),
    recentAt: z.string().nullish(),
    recentTitle: z.string().nullish(),
    unread: unreadReply.optional(),
  });
export const botConversation = z.object({
  id: z.string().uuid(),
  title: z.string(),
  updated: z.string(),
  tokens: z.number().int().nullable(),
  archived: z.boolean(),
});
export type BotConversation = z.infer<typeof botConversation>;
export const preferences = [
  "zh",
  "en",
  "concise",
  "detailed",
  "conclusion",
  "evidence",
  "table",
  "bullets",
] as const;
export type Preference = (typeof preferences)[number];
export const preferenceLabels = {
  zh: "Reply in Chinese",
  en: "Reply in English",
  concise: "Give concise replies",
  detailed: "Give detailed replies",
  conclusion: "Lead with the conclusion",
  evidence: "Lead with the evidence",
  table: "Present results in tables",
  bullets: "Present results as bullet points",
} as const;
const preferenceKinds: Record<Preference, string> = {
  zh: "language",
  en: "language",
  concise: "length",
  detailed: "length",
  conclusion: "order",
  evidence: "order",
  table: "format",
  bullets: "format",
};
export function preferenceKind(key: Preference) {
  return preferenceKinds[key];
}
export const botLearning = z.object({
  enabled: z.boolean(),
  version: z.number().int(),
  facts: z.array(
    z.object({
      preference: z.enum(preferences),
      learned: z.string(),
      edited: z.boolean(),
      thread: z.string().uuid().nullable(),
      seq: z.number().int(),
      message: z.string().uuid(),
    }),
  ),
});
export const watchSettings = z
  .object({
    connection: z.string().uuid().nullable(),
    workspace: z.string().uuid().nullable(),
    file: z
      .string()
      .trim()
      .max(180)
      .regex(/^[^\\\r\n\0]*$/u),
    daily: z.number().int().min(1).max(10),
    quietStart: z.number().int().min(0).max(23),
    quietEnd: z.number().int().min(0).max(23),
  })
  .strict();
export const watchInfo = z.object({
  projects: z.array(z.object({ id: z.string().uuid(), path: z.string() })),
  connections: z.array(z.object({ id: z.string().uuid(), source: z.string() })),
  current: z
    .object({
      thread: z.string().uuid(),
      version: z.string().uuid(),
      unavailable: z.boolean(),
      settings: watchSettings,
    })
    .nullable(),
});
export const botDetail = botSummary.extend({
  updates: watchInfo.optional(),
  learning: botLearning.optional(),
  study: z.object({
    enabled:z.boolean(),version:z.string().uuid().nullable(),failed:z.boolean(),shared:z.boolean(),
    items:z.array(z.object({
      id:z.string().uuid(),topic:z.string(),summary:z.string(),kind:z.enum(["project","habit"]),
      learned:z.string(),edited:z.boolean(),
      sources:z.array(z.object({message:z.string().uuid(),thread:z.string().uuid(),seq:z.number().int()})),
    })),
  }).optional(),
  ...capabilities.shape,
  conversation: botConversation,
  activeTurn: z.string().uuid().nullish(),
  topics: botProfile.shape.topics,
  memory: z.string(),
  privateNote: z.string().optional(),
  privateStarter: botProfile.shape.privateStarter,
  noteVersion: z.number().int().optional(),
  folders: z.array(folder),
  todayRuns: z.number().int(),
  todayTokens: z.number().int().nullable(),
  version: z.number().int(),
  more: z.boolean(),
  messages: z.array(
    z.object({
      id: z.string(),
      seq: z.number().int(),
      routine: z.string().nullish(),
      notice: z.boolean().optional(),
      review: z.array(z.object({
        name:z.string(),status:z.string(),owner:z.boolean(),run:z.string().nullable(),
        question:z.string().nullable(),
      })).optional(),
      content: z.string(),
      created: z.string(),
      provider: z.string(),
      status: z.string(),
      run: z.string().nullable(),
      reply: z.string().nullable(),
      manualUnread: z.boolean().optional(),
      unreadId: z.number().int().nullish(),
    }),
  ),
});
export type Bot = z.infer<typeof botSummary>;
export type BotDetail = z.infer<typeof botDetail>;

export const mainBotInput = z
  .object({
    ...capabilities.shape,
    role: z.string().trim().max(1000),
    memory: botProfile.shape.memory,
    folders: botProfile.shape.folders.optional(),
    dailyRuns: botProfile.shape.dailyRuns.optional(),
    dailyTokens: botProfile.shape.dailyTokens.optional(),
    provider: botProfile.shape.provider,
  })
  .strict();
export const mainBotView = mainBotInput.extend({
  id: z.string().uuid(),
  folders: botProfile.shape.folders,
  dailyRuns: botProfile.shape.dailyRuns,
  dailyTokens: botProfile.shape.dailyTokens,
  todayRuns: z.number().int(),
  todayChat: z.number().int(),
  todayTokens: z.number().int().nullable(),
});
export type MainBot = z.infer<typeof mainBotView>;

import { z } from "zod";

import { avatars } from "./bot-avatars.ts";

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
    avatar: z.enum(avatars).default(avatars[0]),
    folders: z.array(folder).max(32).default([]),
    dailyRuns: z.number().int().min(0).max(1000000).default(0),
    dailyTokens: z.number().int().min(0).max(1000000000000).default(0),
    automatic: z.boolean().default(false),
    role: z.string().trim().min(1).max(1000),
    memory: z.string().trim().max(4000).default(""),
    provider: z.enum(["codex", "claude"]),
  })
  .strict();

export const botSummary = botProfile
  .omit({ memory: true, folders: true })
  .extend({
    id: z.string().uuid(),
    revision: z.number().int(),
    recentAt: z.string().nullish(),
    recentTitle: z.string().nullish(),
  });
export const botConversation = z.object({
  id: z.string().uuid(),
  title: z.string(),
  updated: z.string(),
  tokens: z.number().int().nullable(),
  archived: z.boolean(),
});
export type BotConversation = z.infer<typeof botConversation>;
export const botDetail = botSummary.extend({
  conversation: botConversation,
  memory: z.string(),
  folders: z.array(folder),
  todayRuns: z.number().int(),
  todayTokens: z.number().int().nullable(),
  version: z.number().int(),
  more: z.boolean(),
  messages: z.array(
    z.object({
      id: z.string(),
      seq: z.number().int(),
      content: z.string(),
      created: z.string(),
      provider: z.string(),
      status: z.string(),
      run: z.string().nullable(),
      reply: z.string().nullable(),
    }),
  ),
});
export type Bot = z.infer<typeof botSummary>;
export type BotDetail = z.infer<typeof botDetail>;

export const mainBotInput = z
  .object({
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

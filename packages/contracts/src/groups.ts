import { z } from "zod";
import { unreadReply } from "./bots.ts";
const id = z.string().uuid();
export const groupInput = z
  .object({
    name: z.string().trim().min(1).max(64),
    members: z
      .array(id)
      .min(1)
      .max(32)
      .refine((a) => new Set(a).size === a.length),
  })
  .strict();
export const groupSummary = groupInput.extend({
  id,
  revision: z.number().int(),
  recentTitle: z.string().nullable(),
  unread: unreadReply.optional(),
  recentAt: z.string(),
});
export const groupDetail = groupSummary.extend({
  threads: z.array(z.object({ id, title: z.string() })),
});
export const groupTurn = z.object({
  id,
  seq: z.number(),
  content: z.string(),
  created: z.string(),
  root: id.nullable(),
  reason: z.enum(["mention","automatic","topic","follow","ambiguous","quiet","limit","busy","context","ask","unavailable","pass"]).nullish(),
  reply: z.string().nullable(),
  manualUnread: z.boolean().optional(),
  unreadId: z.number().int().nullish(),
  status: z.string(),
  steps: z.array(
    z.object({ name: z.string(), status: z.string(), run: id.nullable() }),
  ),
});
export const groupPage = z.object({
  messages: z.array(groupTurn),
  more: z.boolean(),
  version: z.number(),
});
export type Group = z.infer<typeof groupSummary>;
export type GroupDetail = z.infer<typeof groupDetail>;
export type GroupTurn = z.infer<typeof groupTurn>;

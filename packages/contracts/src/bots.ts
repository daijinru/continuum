import { z } from "zod";

export const botProfile = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^[\p{L}\p{N}_-]{1,32}$/u),
    automatic: z.boolean().default(false),
    role: z.string().trim().min(1).max(1000),
    memory: z.string().trim().max(4000).default(""),
    provider: z.enum(["codex", "claude"]),
  })
  .strict();

export const botSummary = botProfile.omit({ memory: true }).extend({
  id: z.string().uuid(),
  revision: z.number().int(),
});
export const botDetail = botSummary.extend({
  memory: z.string(),
  messages: z.array(
    z.object({
      id: z.string(),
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

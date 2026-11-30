import { z } from "zod";

const label = z.string().trim().max(80);
export const memoryContent = z
  .object({
    kind: z.enum(["project", "fact", "preference"]),
    scope: z.enum(["subject", "profile"]).default("subject"),
    subject: label,
    cue: z.string().trim().max(80).default(""),
    value: z.string().trim().min(1).max(400),
  })
  .strict();
export const editVersion = z
  .object({ version: z.number().int().nonnegative() })
  .strict();
export const memoryEdit = memoryContent
  .merge(editVersion)
  .strict()
  .refine((e) =>
    e.scope === "subject"
      ? !!e.subject
      : e.kind === "preference" && !e.subject && !e.cue,
  );
export const memoryRow = memoryContent.extend({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  updated: z.string(),
  source_message: z.string().uuid().nullable(),
});
export type MemoryEdit = z.infer<typeof memoryEdit>;

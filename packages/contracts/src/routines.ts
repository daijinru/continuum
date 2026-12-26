import { z } from "zod";
const id = z.string().uuid();
const version = z.number().int().positive();
export const routineFields = z.object({
  instruction: z.string().trim().min(1).max(2400),
  clock: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  zone: z.string().trim().min(1).max(80),
  weekday: z.number().int().min(-1).max(6),
  destination: z.enum(["topic", "history"]),
  changesOnly: z.boolean(),
});
const item = z.object({ id, revision: version });
export const routineInput = z.discriminatedUnion("action", [
  routineFields
    .extend({
      action: z.literal("save"),
      id,
      revision: z.number().int().nonnegative(),
    })
    .strict(),
  item.extend({ action: z.literal("pause") }).strict(),
  item.extend({ action: z.literal("resume") }).strict(),
  item.extend({ action: z.literal("test"), key: id }).strict(),
]);
export const routine = routineFields.extend({
  ...item.shape,
  paused: z.boolean(),
  nextAt: z.string(),
  history: z.array(
    z.object({
      message: id,
      created: z.string(),
      source: z.enum(["test", "schedule"]),
      zone: z.string(),
      destination: routineFields.shape.destination,
      changesOnly: z.boolean(),
      outcome: z.enum([
        "pending",
        "cancelled",
        "failed",
        "quiet",
        "delivered",
        "recorded",
      ]),
      summary: z.string().nullable(),
      run: id.nullable(),
    }),
  ),
});
export type Routine = z.infer<typeof routine>;

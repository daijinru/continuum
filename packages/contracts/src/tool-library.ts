import { z } from "zod";
import { libraryRef } from "./bots.ts";

const path = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (p) =>
      !/[\\:\0\r\n]/.test(p) &&
      p.split("/").every((part) => !!part && !part.startsWith(".")),
  );
const check = z
  .array(
    z
      .string()
      .min(1)
      .max(250)
      .regex(/^[\p{L}\p{N}_=:/@+.,%-]+$/u),
  )
  .min(1)
  .max(32)
  .refine((a) => /^[a-zA-Z][\w.-]*$/.test(a[0] ?? ""));
const base = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,39}$/),
    description: z.string().trim().min(1).max(240),
  })
  .strict();
export const toolDefinition = z.discriminatedUnion("kind", [
  base.extend({
    kind: z.literal("read"),
    spec: z
      .array(path)
      .min(1)
      .max(8)
      .refine((a) => new Set(a).size === a.length),
  }),
  base.extend({ kind: z.literal("check"), spec: check }),
]);
const extra = {
  ...libraryRef.shape,
  bots: z.array(z.object({ id: z.string(), name: z.string() })),
};
export const toolRecord = z.union([
  toolDefinition.options[0].extend(extra),
  toolDefinition.options[1].extend(extra),
]);
export type ToolDefinition = z.infer<typeof toolDefinition>;
export type ToolRecord = z.infer<typeof toolRecord>;

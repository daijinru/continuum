import { useLayoutEffect, useState } from "react";
import { z } from "zod";
import { botProfile } from "../../../packages/contracts/src/bots.ts";
import {
  botProposal,
  creatorResponse,
} from "../../../packages/contracts/src/bot-creator.ts";

const key = "continuum.bot-creator.v1";
const options = z
  .object({
    provider: botProfile.shape.provider,
    automatic: z.boolean(),
    writable: z.boolean(),
    keepStarter: z.boolean().optional(),
    keepName: z.boolean().optional(),
  })
  .strict();
export type Options = z.infer<typeof options>;

// Save exact edits, including empty fields and trailing whitespace. Creation
// and revision still require a valid botProposal.
const editing = botProposal.extend({
  name: z.string().max(64),
  role: z.string().max(1000),
  skill: z
    .object({ name: z.string().max(48), instructions: z.string().max(1200) })
    .strict(),
  firstTask: z.string().max(1000),
});
const clarification = z
  .object({
    request: z.string().min(1).max(2000),
    question: creatorResponse.options[0],
    answer: z.string().min(1).max(2000),
  })
  .strict();
const version = z
  .object({
    message: z.string().min(1).max(2000),
    draft: editing,
    clarification: clarification.optional(),
  })
  .strict();
export type Version = z.infer<typeof version>;
const keep = 5;

export function remember(current: Version, previous: Version[] = []) {
  return [current, ...previous].slice(0, keep);
}

const design = z
  .object({
    text: z.string().max(2000),
    reanswer: z.string().max(2000).optional(),
    turn: z
      .object({
        message: z.string().min(1).max(2000),
        clarification: clarification.optional(),
        answer: z.union([
          creatorResponse.options[0],
          creatorResponse.options[1].extend({ draft: editing }),
        ]),
      })
      .strict()
      .optional(),
    history: z.array(version).max(keep).optional(),
    options,
  })
  .strict();
type Design = z.infer<typeof design>;
export const emptyDesign: Design = {
  text: "",
  options: { provider: "codex", automatic: false, writable: false },
};

function restore(): Design {
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return design.parse(JSON.parse(saved));
  } catch {
    // A stale snapshot or unavailable storage must not block manual editing.
  }
  return emptyDesign;
}

export function useCreatorDraft() {
  const [value, set] = useState(restore);
  const [unsaved, warn] = useState(false);
  useLayoutEffect(() => {
    try {
      if (value.text || value.turn)
        sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
      warn(false);
    } catch {
      // Avoid restoring an older version when a larger update exceeds the quota.
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* Storage is unavailable. */
      }
      warn(true);
    }
  }, [value]);
  return { value, set, unsaved };
}

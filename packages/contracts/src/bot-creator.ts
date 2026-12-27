import { z } from "zod";
import { botProfile, skillContent } from "./bots.ts";

// A suggestion can supply text for one local skill. It cannot specify a
// provider, tool grants, project, automation or shared skill reference.
export const botProposal = botProfile
  .pick({ name: true, role: true })
  .extend({
    avatar: botProfile.shape.avatar.removeDefault(),
    skill: skillContent,
    firstTask: z.string().trim().min(1).max(1000),
    output: z.enum(["reply", "files"]),
  })
  .strict();
export type BotProposal = z.infer<typeof botProposal>;

export const creatorTemplate = botProfile
  .pick({ name: true, avatar: true, role: true })
  .extend({
    skills: z.array(skillContent).max(8),
  })
  .strict();
export type CreatorTemplate = z.infer<typeof creatorTemplate>;

const message = z.string().trim().min(1).max(2000);
const reply = z.string().trim().min(1).max(500);
export const creatorRequest = z
  .object({
    provider: botProfile.shape.provider,
    message,
    context: z
      .union([
        z.object({ request: message, question: reply }).strict(),
        z.object({ draft: botProposal }).strict(),
      ])
      .optional(),
  })
  .strict();

// Older tab snapshots store only the button text.
const choice = z.union([
  z.string().trim().min(1).max(160),
  z
    .object({
      label: z.string().trim().min(1).max(48),
      description: z.string().trim().min(1).max(160),
    })
    .strict(),
]);

export const creatorResponse = z.union([
  z
    .object({
      reply,
      choices: z.array(choice).max(3),
      draft: z.null(),
    })
    .strict(),
  z
    .object({ reply, choices: z.array(z.string()).max(0), draft: botProposal })
    .strict(),
]);
export type CreatorResponse = z.infer<typeof creatorResponse>;

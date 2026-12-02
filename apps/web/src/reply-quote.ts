import { locale, msg } from "./i18n.ts";
import type { Data } from "./lib.tsx";

import type { ReplyQuote } from "../../../packages/contracts/src/reply-quote.ts";
export type { ReplyQuote } from "../../../packages/contracts/src/reply-quote.ts";

export function messageQuote(m: Data): ReplyQuote {
  return {
    type: "message", id: m.id, text: (m.body || (m.projectName ? "@"+m.projectName : "")).slice(0, 240),
    role: m.role, kind: m.kind, created: m.created, origin: m.origin,
  };
}

export function sender(role: string, kind: string) {
  if (role === "user") return msg("You");
  if (kind === "reminder") return msg("Reminder");
  if (kind === "history") return msg("Earlier delivery");
  return "Continuum";
}

export function messageTime(created: string) {
  return new Date(created).toLocaleTimeString(locale(), {
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

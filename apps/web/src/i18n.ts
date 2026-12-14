import { useSyncExternalStore } from "react";
import { chinese } from "./messages.ts";

export type Message = keyof typeof chinese;
type Language = "en" | "zh-CN";
declare global {
  interface Window {
    continuumLanguage?: { initial: Language; save(language: Language): void };
  }
}

const storageKey = "continuum-language";
function preferredLanguage(): Language {
  const saved = window.localStorage.getItem(storageKey);
  if (saved === "en" || saved === "zh-CN") return saved;
  return (
    window.continuumLanguage?.initial ??
    (navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en")
  );
}

let language = typeof window === "undefined" ? "en" : preferredLanguage();
export const locale = () => language;
const listeners = new Set<() => void>();
function publish(next: Language) {
  language = next;
  document.documentElement.lang = next;
  document.title = "Continuum · " + msg("Local workspace");
  for (const listener of listeners) listener();
}
if (typeof window !== "undefined") {
  publish(language);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null)
      publish(preferredLanguage());
  });
}
export function setLanguage(next: Language) {
  window.localStorage.setItem(storageKey, next);
  window.continuumLanguage?.save(next);
  publish(next);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const useLanguage = () => useSyncExternalStore(subscribe, locale);

export function msg(key: Message, ...values: (string | number)[]): string {
  const template = language === "zh-CN" ? chinese[key] : key;
  return values.length
    ? template.replace(/\{(\d+)\}/g, (_, index) =>
        String(values[Number(index)]),
      )
    : template;
}

// Older databases store these service descriptions as Chinese text.
const serviceLabels = new Map<string, Message>(
  (
    [
      "Offline demo",
      "Sign-in and protocol handshake verified",
      "Codex CLI executable not found",
      "Claude Code CLI executable not found",
      "Update Claude Code CLI",
      "Claude Code signed in",
      "Check Claude Code sign-in",
      "Account not reported by App Server",
      "Command preview partially hidden",
      "Review required",
      "Cannot verify the full scope. Deny only.",
      "Additional information needed",
      "Low",
      "Local demo preview \u00b7 No system commands",
      "The map passed its checks. Confirm publishing the preview.",
      "Publish the demo game prototype to the preview area",
      "Unchecked",
    ] as const
  ).map((key) => [chinese[key], key]),
);
export function serviceLabel(value: string) {
  const key = serviceLabels.get(value);
  return key ? msg(key) : value;
}
export function connectionDetail(detail: string) {
  return detail.split(" · ").map(serviceLabel).join(" · ");
}

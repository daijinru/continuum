import { AsyncLocalStorage } from "node:async_hooks";
import { chinese } from "./messages.ts";

export type Language = "en" | "zh-CN";
export const requestLanguage = new AsyncLocalStorage<Language>();
// Existing API clients and previously scheduled assignments use Chinese.
export const language = () => requestLanguage.getStore() ?? "zh-CN";
export function say(key: keyof typeof chinese, ...values: (string | number)[]) {
  const template = language() === "en" ? key : chinese[key];
  return values.length
    ? template.replace(/\{(\d+)\}/g, (_, index) =>
        String(values[Number(index)]),
      )
    : template;
}

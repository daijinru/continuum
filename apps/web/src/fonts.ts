import { useEffect, useLayoutEffect, useState } from "react";
import type { Message } from "./i18n.ts";

export const fontRoles = ["interface", "chat", "code"] as const;
export type FontRole = (typeof fontRoles)[number];
type FontChoices = Record<FontRole, string>;

type FontOption = { value: string; label: Message; family: string };
const textFonts: FontOption[] = [
  { value: "sans", label: "System sans", family: "var(--system-sans)" },
  { value: "serif", label: "Serif", family: 'Georgia, "Songti SC", "Noto Serif CJK SC", SimSun, serif' },
  { value: "kai", label: "Calligraphic", family: 'Palatino, "Kaiti SC", STKaiti, KaiTi, "Songti SC", serif' },
];
const codeFonts: FontOption[] = [
  { value: "mono", label: "System mono", family: "var(--system-mono)" },
  { value: "monaco", label: "Monaco", family: 'Monaco, Consolas, monospace' },
  { value: "courier", label: "Courier", family: '"Courier New", Courier, monospace' },
];
export const fontOptions = (role: FontRole) => role === "code" ? codeFonts : textFonts;
const keyPrefix = "continuum-font-";
export const customPrefix = "custom:";

function readFonts(): FontChoices {
  const fonts = { interface: "", chat: "", code: "" };
  for (const role of fontRoles) {
    const saved = localStorage.getItem(keyPrefix + role);
    const options = fontOptions(role);
    fonts[role] = saved && (saved.startsWith(customPrefix) || options.some(option => option.value === saved))
      ? saved : options[0].value;
  }
  return fonts;
}

function fontFamily(role: FontRole, value: string) {
  const options = fontOptions(role);
  if (value.startsWith(customPrefix)) {
    const name = value.slice(customPrefix.length).trim();
    return name ? `"${CSS.escape(name)}", ${options[0].family}` : options[0].family;
  }
  return options.find(option => option.value === value)?.family ?? options[0].family;
}

export function useFonts() {
  const [fonts, setFonts] = useState(readFonts);
  useLayoutEffect(() => {
    for (const role of fontRoles)
      document.documentElement.style.setProperty("--font-" + role, fontFamily(role, fonts[role]));
  }, [fonts]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(keyPrefix)) setFonts(readFonts());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function chooseFont(role: FontRole, value: string) {
    if (value === fontOptions(role)[0].value) localStorage.removeItem(keyPrefix + role);
    else localStorage.setItem(keyPrefix + role, value);
    setFonts(readFonts());
  }
  return { fonts, chooseFont };
}

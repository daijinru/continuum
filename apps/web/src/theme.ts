import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";

const storageKey = "continuum-theme";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function savedPreference(): ThemePreference {
  const saved = localStorage.getItem(storageKey);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function subscribeToSystem(change: () => void) {
  systemDark.addEventListener("change", change);
  return () => systemDark.removeEventListener("change", change);
}

export function useTheme() {
  const [preference, setPreference] = useState(savedPreference);
  const prefersDark = useSyncExternalStore(subscribeToSystem, () => systemDark.matches);
  const dark = preference === "system" ? prefersDark : preference === "dark";

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setPreference(savedPreference());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function chooseTheme(next: ThemePreference) {
    if (next === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, next);
    setPreference(next);
  }

  return { preference, dark, chooseTheme };
}

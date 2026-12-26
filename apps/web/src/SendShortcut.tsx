import React, { useEffect, useState } from "react";
import { msg } from "./i18n.ts";

type Preference = "default" | "enter" | "modified";
const key = "continuum.send-shortcut";
const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const modified = modifier + " + Enter";

function read(): Preference {
  const value = localStorage.getItem(key);
  return value === "enter" || value === "modified" ? value : "default";
}

function usePreference() {
  const [value, set] = useState(read);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) set(read());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return { value, set };
}

export function SendShortcutSettings() {
  const { value, set } = usePreference();
  const [failure, fail] = useState(false);
  const options = [
    [
      "default",
      msg("Use chat defaults"),
      msg("{0} in Main chat. Enter in Bot and group chats.", modified),
    ],
    ["enter", msg("Enter to send"), msg("Shift + Enter for a new line")],
    ["modified", msg("{0} to send", modified), msg("Enter for a new line")],
  ] as const;
  function choose(next: Preference) {
    try {
      if (next === "default") localStorage.removeItem(key);
      else localStorage.setItem(key, next);
      set(next);
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <div
      role="radiogroup"
      aria-label={msg("Send shortcut")}
      className="send-shortcuts"
    >
      {options.map(([id, label, hint]) => (
        <label key={id}>
          <input
            type="radio"
            name="send-shortcut"
            value={id}
            checked={value === id}
            onChange={() => choose(id)}
            aria-label={label}
            aria-describedby={"send-hint-" + id}
          />
          <span>
            <strong>{label}</strong>
            <small id={"send-hint-" + id}>{hint}</small>
          </span>
        </label>
      ))}
      {failure && (
        <small role="alert">{msg("Could not save the send shortcut.")}</small>
      )}
    </div>
  );
}

export function useSendShortcut(scope: "main" | "bot" | "group") {
  const { value } = usePreference();
  const plain = value === "enter" || (value === "default" && scope !== "main");
  const shortcut = plain ? "Enter" : modified;
  return {
    isDefault: value === "default",
    title: msg("Send ({0})", shortcut),
    hint:
      scope === "main"
        ? msg("{0} K to write　{1} to send", modifier, shortcut)
        : plain
          ? msg("Shift + Enter for a new line")
          : msg("{0} to send", shortcut),
    onKeyDown(
      event: React.KeyboardEvent<HTMLTextAreaElement>,
      disabled = false,
    ) {
      if (
        event.defaultPrevented ||
        event.key !== "Enter" ||
        event.shiftKey ||
        event.altKey ||
        event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229
      )
        return;
      if (!plain && !event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      if (!disabled && !event.repeat) event.currentTarget.form?.requestSubmit();
    },
  };
}

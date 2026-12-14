import React from "react";
import { msg } from "./i18n.ts";

export function MainExecutor({
  provider,
  onChange,
}: {
  provider: string;
  onChange?: (value: string) => void;
}) {
  return (
    <>
      <label>
        {msg("Default executor")}
        <select
          name="provider"
          defaultValue={provider}
          onChange={(e) => onChange?.(e.target.value)}
        >
          <option value="codex">Codex</option>
          <option value="claude">{msg("Claude Code · File tools only")}</option>
        </select>
      </label>
      <small>
        {msg(
          "Main Bot uses this executor for chat, Trending filtering and new assignments. Existing assignments keep their executor.",
        )}
      </small>
    </>
  );
}

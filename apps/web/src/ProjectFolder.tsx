import { msg } from "./i18n.ts";
import React, { useState } from "react";
import { useRowState } from "./chat-row-state.ts";
import { api } from "./lib.tsx";

export function ProjectFolder({ canChoose }: { canChoose: boolean }) {
  const [path, setPath] = useRowState("folder-path", "");
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <label>{msg("Absolute project folder path")}<input
          name="path"
          required
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="/Users/…/project"
        />
      </label>
      {canChoose && (
        <button
          type="button"
          disabled={choosing}
          onClick={async () => {
            setChoosing(true);
            setError("");
            try {
              const chosen = await api("/workspaces/choose-folder", {});
              if (chosen.path) setPath(chosen.path);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setChoosing(false);
            }
          }}
        >{msg("Choose folder…")}</button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

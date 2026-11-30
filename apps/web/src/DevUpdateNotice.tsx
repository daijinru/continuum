import { msg } from "./i18n.ts";
import React, { useEffect, useState } from "react";
import { useApp } from "./lib.tsx";

type UpdateState = "pending" | "restarting" | "updated";
declare global {
  interface Window {
    continuumDevUpdate?: {
      subscribe(listener: (state: UpdateState) => void): () => void;
      requestRestart(): Promise<void>;
    };
  }
}

export function DevUpdateNotice() {
  const [state, setState] = useState<UpdateState>();
  const { notice } = useApp();
  useEffect(() => window.continuumDevUpdate?.subscribe(setState), []);
  useEffect(() => {
    if (state !== "updated") return;
    const timer = setTimeout(() => setState(undefined), 4500);
    return () => clearTimeout(timer);
  }, [state]);
  if (!state) return null;
  return (
    <div className="dev-update">
      <span role="status">
        {state === "pending"
          ? msg("Development update available. Continuum will restart when active assignments finish.")
          : state === "restarting"
            ? msg("Restarting to update…")
            : msg("Development build updated.")}
      </span>
      {state === "pending" && (
        <button
          onClick={() =>
            void window.continuumDevUpdate
              ?.requestRestart()
              .catch(() => notice(msg("Could not request a restart. Try again.")))
          }
        >{msg("Restart to update")}</button>
      )}
    </div>
  );
}

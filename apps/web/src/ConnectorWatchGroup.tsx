import React, { useEffect, useId, useState } from "react";
import { ChevronRight, Github, Plug } from "lucide-react";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { SettingsStatus } from "./SettingsStatus.tsx";
import { msg } from "./i18n.ts";

export function ConnectorWatchGroup({
  provider,
  title,
  context,
  connections,
  connected,
  status,
  defaultOpen,
  target,
  actions,
  settings,
  children,
}: {
  provider: string;
  title: string;
  context?: string;
  connections: ConnectorView["connections"];
  connected: boolean;
  status?: React.ReactNode;
  defaultOpen: boolean;
  target?: string;
  actions: React.ReactNode;
  settings?: React.ReactNode;
  children: React.ReactNode;
}) {
  const contentId = useId();
  const titleId = useId();
  const storageKey = "continuum.watch-group." + provider;
  const [preference, setPreference] = useState(() => localStorage.getItem(storageKey));
  const [showTarget, setShowTarget] = useState(!!target);
  useEffect(() => setShowTarget(!!target), [target]);
  const open = showTarget || (preference === null ? defaultOpen : preference === "open");
  const count = connections.filter((c) => !["disconnected", "disconnecting"].includes(c.state)).length;
  const issues = connections.filter((c) => ["retry", "gap", "access"].includes(c.state)).length;
  const isGitLab = provider.startsWith("gitlab:");
  const Icon = provider === "github" ? Github : Plug;
  const expandable = connections.length > 0 || (isGitLab && (connected || !!status));
  let summary = msg("No repositories watched yet");
  if (connected && count === 0) summary = msg("Authorized · no watches yet");
  else if (connections.length || status)
    summary = msg(isGitLab ? "Projects watched · {0}" : "Repositories watched · {0}", count);
  const label = (
    <>
      {!isGitLab && (
        <span className="tile">
          <Icon size={20} aria-hidden="true" />
        </span>
      )}
      <span className="watch-group-caption">
        <strong id={titleId}>
          {title} {context && <span className="watch-group-context">{context}</span>}
        </strong>
        <span className="watch-group-meta">
          {summary}
          {status}
          {issues > 0 && <SettingsStatus tone="attention">{msg("Needs attention · {0}", issues)}</SettingsStatus>}
        </span>
      </span>
    </>
  );
  return (
    <section className="watch-group" aria-labelledby={titleId}>
      <div className="watch-group-header">
        {expandable ? (
          <button
            type="button"
            className="watch-group-toggle"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => {
              setShowTarget(false);
              const next = open ? "closed" : "open";
              setPreference(next);
              localStorage.setItem(storageKey, next);
            }}
          >
            {label}
            <ChevronRight className="watch-chevron" size={17} aria-hidden="true" />
          </button>
        ) : (
          <div className="watch-group-identity">{label}</div>
        )}
        <div className="watch-group-actions">{actions}</div>
      </div>
      {settings}
      {expandable && (
        <div id={contentId} className="watch-group-body" hidden={!open}>
          {children}
        </div>
      )}
    </section>
  );
}

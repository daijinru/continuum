import React, { useState } from "react";
import { Cable, ChevronDown, ArrowUpRight } from "lucide-react";
import type { BotConnection } from "../../../packages/contracts/src/bots.ts";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

type Props = {
  id?: string;
  main?: boolean;
  value: BotConnection[] | null;
  change: (sources: BotConnection[] | null) => void;
};
export function sourceSummary(value?: BotConnection[] | null) {
  return value == null
    ? msg("Assigned subscriptions only")
    : value.length
      ? msg("{0} selected sources", value.length)
      : msg("All sources off");
}
export function BotConnectors(props: Props) {
  const [open, set] = useState(false);
  return (
    <details
      className="bot-options"
      onToggle={(e) => {
        set(e.currentTarget.open);
        if (e.currentTarget.open)
          e.currentTarget.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary>
        <Cable size={17} />
        <span>{msg("Connectors")}</span>
        <small>{sourceSummary(props.value)}</small>
        <ChevronDown size={16} />
      </summary>
      {open && <Sources {...props} />}
    </details>
  );
}
function Sources({ value, change, id, main }: Props) {
  const { data, error } = useData<ConnectorView>("/connectors");
  const selected = value != null;
  const rules =
    data?.subscriptions.filter((r) =>
      main ? !r.bot_id : id && r.bot_id === id,
    ) ?? [];
  const available =
    data?.connections.filter(
      (c) => !["disconnected", "disconnecting"].includes(c.state),
    ) ?? [];
  const assigned = available.filter((c) =>
    rules.some((r) => r.connection_id === c.id),
  );
  const saved =
    value?.filter((s) => available.some((c) => c.id === s.id)) ?? [];
  return (
    <div className="cap-fields">
      <label>
        {msg("Source access")}
        <select
          value={selected ? "selected" : "assigned"}
          onChange={(e) =>
            change(
              e.target.value === "assigned"
                ? null
                : assigned.map((c) => ({ id: c.id, recent: false })),
            )
          }
        >
          <option value="assigned">{msg("Assigned subscriptions only")}</option>
          <option value="selected">{msg("Only selected repositories")}</option>
        </select>
      </label>
      <small>
        {selected
          ? msg(
              "An empty selection blocks all subscriptions. Enable recent events separately to reference them by repository name in direct chat.",
            )
          : msg(
              "Only subscriptions assigned to this Bot can start work. No event history is shared.",
            )}
      </small>
      {!data ? (
        <Status error={error} />
      ) : (
        <>
          {!available.length && <p>{msg("No connected repositories yet.")}</p>}
          {(selected ? available : assigned).map((c) => {
            const source = value?.find((s) => s.id === c.id);
            const account = data.gitlab.accounts.find(
              (a) => c.provider === "gitlab:" + a.id,
            );
            const provider = account
              ? "GitLab · " + account.base + " · " + account.username
              : (data.providers.find((p) => p.id === c.provider)?.name ??
                c.provider);
            const count = rules.filter(
              (r) => r.connection_id === c.id && r.enabled,
            ).length;
            return (
              <div key={c.id} className="source-card">
                <label className="bot-auto">
                  <span>
                    {c.source}
                    <small>
                      {provider} · {msg("{0} active subscriptions", count)}
                    </small>
                  </span>
                  {selected && (
                    <input
                      type="checkbox"
                      aria-label={msg("Allow source {0}", c.source)}
                      checked={!!source}
                      onChange={(e) =>
                        change(
                          e.target.checked
                            ? [...saved, { id: c.id, recent: false }]
                            : saved.filter((s) => s.id !== c.id),
                        )
                      }
                    />
                  )}
                </label>
                {c.state !== "ready" && (
                  <small>{msg("Sync unavailable")}</small>
                )}
                {source && (
                  <label className="bot-auto">
                    <span>
                      {msg("Recent events")}
                      <small>
                        {msg(
                          "Mention {0} for up to three synced events.",
                          c.source,
                        )}
                      </small>
                    </span>
                    <input
                      type="checkbox"
                      aria-label={msg("Recent events for {0}", c.source)}
                      checked={source.recent}
                      onChange={(e) =>
                        change(
                          saved.map((s) =>
                            s.id === c.id
                              ? { ...s, recent: e.target.checked }
                              : s,
                          ),
                        )
                      }
                    />
                  </label>
                )}
              </div>
            );
          })}
          {value && value.length > saved.length && (
            <button type="button" onClick={() => change(saved)}>
              {msg("Remove disconnected sources")}
            </button>
          )}
        </>
      )}
      <a className="source-settings" href="#settings/connectors">
        {msg("Manage connectors and subscriptions")} <ArrowUpRight size={14} />
      </a>
    </div>
  );
}

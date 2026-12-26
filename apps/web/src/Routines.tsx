import React, { useState } from "react";
import type { Routine } from "../../../packages/contracts/src/routines.ts";
import type { BotDetail } from "../../../packages/contracts/src/bots.ts";
import type { ConnectorView } from "../../../packages/contracts/src/connectors.ts";
import { Action, api, dt, field, Form, Status, useData } from "./lib.tsx";
import { msg } from "./i18n.ts";

const days = [
  "Every day",
  "Every Sunday",
  "Every Monday",
  "Every Tuesday",
  "Every Wednesday",
  "Every Thursday",
  "Every Friday",
  "Every Saturday",
] as const;

export function Routines({ bot }: { bot: BotDetail }) {
  const [open, show] = useState(false);
  return (
    <details className="routines" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>{msg("Routines and subscriptions")}</summary>
      {open && <RoutineList bot={bot} />}
    </details>
  );
}

function RoutineList({ bot }: { bot: BotDetail }) {
  const path = "/bot-routines/" + bot.conversation.id;
  const { data, error } = useData<Routine[]>(path);
  const [edit, set] = useState("");
  const { data: sources } = useData<ConnectorView>("/connectors");
  if (!data) return <Status error={error} />;
  const current = data.find((r) => r.id === edit);
  return (
    <>
      <p>
        {msg("Executor and topic")} · {bot.name} ·{" "}
        {bot.conversation.title || msg("New conversation")}
      </p>
      {edit ? (
        <Editor path={path} value={current} close={() => set("")} />
      ) : (
        <>
          <button type="button" onClick={() => set("new")}>
            {msg("New routine")}
          </button>
          {data.map((r) => (
            <RoutineCard
              key={r.id}
              value={r}
              path={path}
              edit={() => set(r.id)}
            />
          ))}
          {sources?.subscriptions
            .filter((r) => r.bot_id === bot.id)
            .map((r) => (
              <article key={r.id}>
                <strong>
                  {
                    sources.connections.find((c) => c.id === r.connection_id)
                      ?.source
                  }
                </strong>
                <p>
                  {r.event_type} · {r.filter} · {msg("Main chat")}
                </p>
                <a href={"#settings/subscription:" + r.id}>
                  {msg("Edit subscription")}
                </a>
                <Action
                  run={() =>
                    api("/connector-subscriptions/" + r.id, {
                      revision: r.revision,
                      enabled: !r.enabled,
                    })
                  }
                >
                  {r.enabled
                    ? msg("Pause subscription")
                    : msg("Resume subscription")}
                </Action>
              </article>
            ))}
        </>
      )}
    </>
  );
}

function RoutineCard({
  value: r,
  path,
  edit,
}: {
  value: Routine;
  path: string;
  edit: () => void;
}) {
  const action = (action: string, key?: string) =>
    api(path, { action, id: r.id, revision: r.revision, key });
  const [testKey, renew] = useState(() => crypto.randomUUID());
  return (
    <article>
      <strong>{r.instruction}</strong>
      <p>
        {msg(days[r.weekday + 1])} · {r.clock} · {r.zone}
      </p>
      <small>
        {r.destination === "topic"
          ? msg("This private topic")
          : msg("History only")}{" "}
        · {r.changesOnly ? msg("Changes only") : msg("All results")}
      </small>
      <p>
        {r.paused
          ? msg("Paused")
          : msg("Next run time") +
            " · " +
            new Date(r.nextAt).toLocaleString(undefined, { timeZone: r.zone })}
      </p>
      <div className="routine-tools">
        <button type="button" onClick={edit}>
          {msg("Edit routine")}
        </button>
        <Action run={() => action(r.paused ? "resume" : "pause")}>
          {r.paused ? msg("Resume routine") : msg("Pause routine")}
        </Action>
        <Action
          disabled={r.paused || r.history[0]?.outcome === "pending"}
          run={async () => {
            await action("test", testKey);
            renew(crypto.randomUUID());
          }}
        >
          {msg("Test run")}
        </Action>
      </div>
      <details>
        <summary>
          {msg("Run history")} · {r.history.length}
        </summary>
        {r.history.map((h) => (
          <div key={h.message}>
            <strong>
              {h.source === "test" ? msg("Test run") : msg("Scheduled run")} ·{" "}
              {msg(
                (
                  {
                    pending: "Routine pending",
                    cancelled: "Routine cancelled",
                    quiet: "No relevant changes",
                    failed: "Routine failed",
                    delivered: "Delivered to topic",
                    recorded: "Recorded only",
                  } as const
                )[h.outcome],
              )}
            </strong>
            <small>
              {dt(h.created)} · {h.zone} ·{" "}
              {h.destination === "topic"
                ? msg("This private topic")
                : msg("History only")}
            </small>
            <small>
              {h.changesOnly ? msg("Changes only") : msg("All results")}
            </small>
            {h.outcome !== "quiet" && h.summary && <p>{h.summary}</p>}
            {h.run && <a href={"#run/" + h.run}>{msg("Run details")}</a>}
          </div>
        ))}
      </details>
    </article>
  );
}

function Editor({
  path,
  value: r,
  close,
}: {
  path: string;
  value?: Routine;
  close: () => void;
}) {
  const [id] = useState(() => r?.id ?? crypto.randomUUID());
  return (
    <Form
      onSubmit={async (f) => {
        await api(path, {
          ...Object.fromEntries(f),
          action: "save",
          id,
          revision: r?.revision ?? 0,
          weekday: Number(field(f, "weekday")),
          changesOnly: f.has("changesOnly"),
        });
        close();
      }}
    >
      <label>
        {msg("Routine instructions")}
        <textarea
          required
          name="instruction"
          rows={3}
          maxLength={2400}
          defaultValue={r?.instruction}
        />
      </label>
      <label>
        {msg("Routine frequency")}
        <select name="weekday" defaultValue={r?.weekday ?? -1}>
          {days.map((d, i) => (
            <option key={d} value={i - 1}>
              {msg(d)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {msg("Run at")}
        <input
          name="clock"
          type="time"
          required
          defaultValue={r?.clock ?? "09:00"}
        />
      </label>
      <label>
        {msg("Time zone")}
        <input
          required
          name="zone"
          maxLength={80}
          defaultValue={
            r?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
          }
        />
      </label>
      <label>
        {msg("Delivery destination")}
        <select name="destination" defaultValue={r?.destination}>
          <option value="topic">{msg("This private topic")}</option>
          <option value="history">{msg("History only")}</option>
        </select>
      </label>
      <label>
        <input
          name="changesOnly"
          type="checkbox"
          defaultChecked={r?.changesOnly}
        />{" "}
        {msg("Changes only")}
      </label>
      <p>
        {msg(
          "Uses the Bot’s current access and quota, including test runs. Failures are recorded. Keep the service running.",
        )}
      </p>
      <button type="submit">{msg("Save routine")}</button>
      <button type="button" onClick={close}>
        {msg("Cancel")}
      </button>
    </Form>
  );
}

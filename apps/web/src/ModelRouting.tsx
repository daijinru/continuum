import { locale, msg, type Message } from "./i18n.ts";
import React, { useState } from "react";
import { Badge, dt, Status, useData, type Data } from "./lib.tsx";

const labels: Record<string, Message> = {
  light: "Light",
  standard: "Standard",
  deep: "Deep",
};
export function Selection({ choice }: { choice: Data }) {
  return (
    <>
      {msg(labels[choice.workload])} ·{" "}
      {choice.model || msg("Codex default model")} {choice.effort}
      {choice.fallback && choice.model ? msg(" (using defaults)") : ""}
    </>
  );
}
type Providers = { chat: string; work: string };
function Catalog({ chat, work }: Providers) {
  const { data, error } = useData<Data>("/models");
  if (!data) return <Status error={error} />;
  return (
    <>
      {[chat, work].includes("claude") && (
        <p>{msg("Claude Code uses its default model.")}</p>
      )}
      {(chat !== "claude" || work !== "claude") && (
        <>
          <h3>{msg("Codex model selection")}</h3>
          {data.models.length ? (
            <>
              <dl>
                {Object.entries(labels).map(([tier, label]) => {
                  const { model, effort } = data.choices[tier];
                  return (
                    <React.Fragment key={tier}>
                      <dt>{msg(label)}</dt>
                      <dd>
                        {model} {effort}
                      </dd>
                    </React.Fragment>
                  );
                })}
              </dl>
              <details>
                <summary>
                  {msg("Available text models ({0})", data.models.length)}
                </summary>
                <ul>
                  {data.models.map((m: Data) => (
                    <li key={m.id}>
                      {m.id} ·{" "}
                      {m.efforts.join(" / ") || msg("Default reasoning effort")}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : (
            <p>
              {msg("Model catalog unavailable. Runs use the Codex defaults.")}
            </p>
          )}
        </>
      )}
      <h3>{msg("Recent calls")}</h3>
      {data.recent.length === 0 && <p>{msg("No model calls recorded yet.")}</p>}
      {data.recent.map((r: Data, i: number) => (
        <div className="listrow" key={i}>
          <div className="grow">
            <strong>{r.kind}</strong>
            <div>
              <Selection choice={r} />
            </div>
            <small>
              {dt(r.started)} ·{" "}
              {r.finished
                ? (
                    (Date.parse(r.finished) - Date.parse(r.started)) /
                    1000
                  ).toFixed(1) + msg(" s")
                : msg("Duration unknown")}{" "}
              ·{" "}
              {r.total == null
                ? msg("Usage not reported")
                : r.total.toLocaleString(locale()) + " tokens"}
            </small>
          </div>
          <Badge value={r.outcome} />
        </div>
      ))}
    </>
  );
}
export function ModelRouting(props: Providers) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{msg("Model selection and usage")}</summary>
      {open && <Catalog {...props} />}
    </details>
  );
}

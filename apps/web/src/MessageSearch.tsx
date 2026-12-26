import React, { useEffect, useState } from "react";
import type { MessageMatches } from "../../../packages/contracts/src/outputs.ts";
import { api, dt, Status } from "./lib.tsx";
import { msg } from "./i18n.ts";
import { matchPreview } from "./DetailsSearch.tsx";

export type MessageHit = MessageMatches["matches"][number];

// The parent keys results by query and thread. A late response must never
// replace the next search, including when the reader switches conversations.
export function MessageSearch({
  scope,
  id,
  query,
  select,
}: {
  scope: "main" | "bot" | "group";
  id?: string;
  query: string;
  select: (hit: MessageHit) => void;
}) {
  const [results, setResults] = useState<MessageMatches>();
  const [before, setBefore] = useState<number>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      async () => {
        try {
          const page: MessageMatches = await api("/conversation/search", {
            scope,
            id,
            query,
            before,
          });
          if (current)
            setResults((old) => ({
              ...page,
              matches: [...(old?.matches ?? []), ...page.matches],
            }));
        } catch (e) {
          if (current) setError((e as Error).message);
        }
      },
      before ? 0 : 250,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [scope, id, query, before]);
  if (!results)
    return error ? (
      <Status error={error} />
    ) : (
      <p role="status">{msg("Searching messages…")}</p>
    );
  if (!results.matches.length)
    return <p role="status">{msg("No matching messages")}</p>;
  const cursor = results.matches.at(-1)!.seq;
  return (
    <>
      <h3 role="status">
        {msg("Matching messages")} · {results.matches.length}
        {results.more && "+"}
      </h3>
      {results.matches.map((hit) => (
        <div className="details-entry message-match" key={hit.id}>
          <small>{dt(hit.created)}</small>
          <button onClick={() => select(hit)}>
            {hit.question && (
              <span>
                <strong>{msg("You")} · </strong>
                {matchPreview(hit.question, query)}
              </span>
            )}
            {hit.reply && (
              <span>
                <strong>{msg("Bot reply")} · </strong>
                {matchPreview(hit.reply, query)}
              </span>
            )}
          </button>
        </div>
      ))}
      {error ? (
        <Status error={error} />
      ) : (
        results.more && (
          <button
            disabled={cursor === before}
            onClick={() => setBefore(cursor)}
          >
            {msg("Earlier matches")}
          </button>
        )
      )}
    </>
  );
}

import { useCallback, useRef, useEffect, useState } from "react";
import { messageKey } from "./chat-row-state.ts";
import { api, type Data } from "./lib.tsx";
import { logPage } from "./conversation-log.ts";
import { reconcileOutbox } from "./conversation-outbox.ts";
import type { BotDetail } from "../../../packages/contracts/src/bots.ts";

async function readPage(
  path: string | undefined,
  mode: "latest" | "before" | "since",
  cursor?: number,
) {
  const query = mode === "latest" ? "" : "?" + mode + "=" + cursor;
  if (path?.startsWith("/group-threads/")) {
    const { messages, more, version } = await api(path + query);
    return { rows: messages, more, version };
  }
  if (path) {
    const bot: BotDetail = await api(
      path + (path.includes("?") ? query.replace("?", "&") : query),
    );
    return { rows: bot.messages, more: bot.more, version: bot.version, bot };
  }
  if (mode === "since") {
    const { rows, version, more } = await api("/conversation/changes" + query);
    return { rows, version, more };
  }
  let version: number | undefined;
  const rows = await api(
    "/conversation" + query,
    undefined,
    "GET",
    (headers) => {
      const value = headers.get("X-Conversation-Version");
      if (value !== null) version = Number(value);
    },
  );
  return { rows, version, more: rows.length === 80 };
}

// Mount once per conversation. Serialize paging, reconnects and live updates
// so an older response cannot replace a reply that has already arrived.
export function useHistory<T extends Data = Data>(botPath?: string) {
  const [bot, setBot] = useState<BotDetail>();
  const [offline, setOffline] = useState(false),
    [error, setError] = useState("");
  const refresh = useRef<() => void>(() => {}),
    earlier = useRef<() => void>(() => {}),
    floor = useRef(0);
  const [{ rows: messages, firstIndex }, setHistory] = useState({
      rows: [] as T[],
      firstIndex: 1,
    }),
    [more, setMore] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [appliedVersion, setAppliedVersion] = useState<number>();
  useEffect(() => {
    if (!botPath && appliedVersion !== undefined)
      logPage("applied", { version: appliedVersion });
  }, [appliedVersion, botPath]);
  const merge = (
    rows: T[],
    mode: "latest" | "changes" | "history" = "latest",
  ) => {
    const minimum = floor.current;
    setHistory((history) => {
      const old = history.rows;
      const unique = new Map<string, T>();
      for (const row of old) unique.set(messageKey(row), row);
      for (const row of rows) {
        if (mode === "changes" && row.seq < minimum) continue;
        const key = messageKey(row);
        const known = unique.get(key);
        if (
          !known ||
          known.seq < row.seq ||
          (known.seq === row.seq && mode !== "history")
        )
          unique.set(key, row);
      }
      const merged = [...unique.values()].sort((a, b) => a.seq - b.seq);
      // Each prepended logical row consumes at least one older sequence number.
      const firstIndex = !old.length
        ? (merged[0]?.seq ?? 1)
        : history.firstIndex -
          (mode === "history"
            ? merged.findIndex((m) => m.seq >= old[0].seq)
            : 0);
      return { rows: merged, firstIndex };
    });
    if (!botPath) reconcileOutbox(rows);
  };
  useEffect(() => {
    let alive = true,
      fetching = false,
      pending = false,
      older = false,
      version: number | undefined;
    let loadedOnce = false;
    // Pin the initial selection even if a different tab starts a newer chat.
    let selectedPath = botPath;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!alive || document.hidden) return;
      if (fetching) {
        pending = true;
        return;
      }
      fetching = true;
      clearTimeout(retry);
      try {
        do {
          pending = false;
          if (older && floor.current) {
            const batch = await readPage(selectedPath, "before", floor.current);
            older = false;
            if (!alive) return;
            merge(batch.rows, "history");
            floor.current = batch.more ? batch.rows[0].seq : 0;
            setMore(!!floor.current);
          }
          const batch = await readPage(
            selectedPath,
            version === undefined ? "latest" : "since",
            version,
          );
          if (!alive) return;
          if (version === undefined) {
            merge(batch.rows);
            if (!loadedOnce) {
              floor.current = batch.more ? batch.rows[0].seq : 0;
              setMore(!!floor.current);
              loadedOnce = true;
            }
            setLoaded(true);
            version = batch.version;
          } else {
            if (batch.version < version) {
              setHistory({ rows: [], firstIndex: 1 });
              loadedOnce = false;
              version = undefined;
              pending = true;
            } else {
              if (batch.rows.length)
                merge(
                  batch.rows.map((row: Data) =>
                    row.approvalGoal
                      ? { ...row, approvalRevision: batch.version }
                      : row,
                  ),
                  "changes",
                );
              version = batch.version;
              pending ||= batch.more;
            }
          }
          if (batch.bot) {
            if (batch.bot.conversation)
              selectedPath =
                botPath!.split("?")[0] +
                "?conversationId=" +
                batch.bot.conversation.id;
            setBot(batch.bot);
          }
          setError("");
        } while (pending && !document.hidden);
        setAppliedVersion(version);
        setOffline(false);
        // An older local service supplies neither a cursor nor change events.
        if (version === undefined) retry = setTimeout(load, 2500);
      } catch (error) {
        if (alive) {
          if (!botPath) logPage("load_failed");
          setError((error as Error).message);
          if (botPath && (error as { status?: number }).status === 404) {
            setBot(undefined);
            return;
          }
          setOffline(true);
          retry = setTimeout(load, 2500);
        }
      } finally {
        fetching = false;
      }
    };
    const changed = (event: Event) => {
      setOffline(false);
      if ((event as CustomEvent<number>).detail !== version) void load();
    };
    const disconnected = () => setOffline(true);
    refresh.current = load;
    earlier.current = () => {
      older = true;
      void load();
    };
    if (!botPath) window.addEventListener("conversation-changed", changed);
    window.addEventListener("conversation-disconnected", disconnected);
    const visibility = () => {
      if (!botPath) logPage(document.hidden ? "hidden" : "visible");
      void load();
    };
    document.addEventListener("visibilitychange", visibility);
    if (!botPath) logPage(document.hidden ? "hidden" : "visible");
    void load();
    return () => {
      alive = false;
      clearTimeout(retry);
      window.removeEventListener("conversation-changed", changed);
      window.removeEventListener("conversation-disconnected", disconnected);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [botPath]);
  const loadEarlier = useCallback(() => earlier.current(), []);
  return {
    rows: messages,
    firstIndex,
    more,
    loaded,
    offline,
    loadEarlier,
    refresh,
    setHistory,
    bot,
    error,
  };
}

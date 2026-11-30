import { locale, msg, type Message } from "./i18n.ts";
import { useState } from "react";
import type { ConversationLogEntry } from "../../../packages/contracts/src/conversation-log.ts";
import { api, Status } from "./lib.tsx";

const stageNames: Record<string, Message> = {
  queued: "Message queued",
  sending: "Sending message",
  send_failed: "Send failed",
  accepted: "Page received confirmation",
  received: "Service received message",
  handling: "Processing message",
  handling_failed: "Processing failed",
  committed: "Message saved",
  stream_open: "Service opened connection",
  stream_close: "Service closed connection",
  stream_write: "Service pushed update",
  backpressure: "Waiting for send buffer",
  drain: "Send buffer ready",
  connected: "Page connected",
  disconnected: "Page disconnected",
  notice: "Page received update",
  visible: "Page in foreground",
  hidden: "Page in background",
  applied: "Message list updated",
  on_screen: "Message on screen",
  load_failed: "Could not load messages",
};
export function ConversationLogViewer({ directory }: { directory: string }) {
  const localTime = new Intl.DateTimeFormat(locale(), {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    fractionalSecondDigits: 3, hourCycle: "h23",
  });
  const [rows, setRows] = useState<ConversationLogEntry[]>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [opening, setOpening] = useState(false),
    [folderError, setFolderError] = useState(false);
  async function openFolder() {
    setOpening(true);
    setFolderError(false);
    try {
      await api("/conversation/log/open-folder", {});
    } catch {
      setFolderError(true);
    } finally {
      setOpening(false);
    }
  }
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      setRows(await api("/conversation/log"));
    } catch {
      setError(msg("Could not read logs. Refresh to try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel pad" aria-labelledby="conversation-log-title">
      <div className="section-head log-heading">
        <h2 id="conversation-log-title">{msg("Main chat log")}</h2>
        <div className="actions">
          <button type="button" onClick={refresh} disabled={busy}>
            {busy ? msg("Loading…") : rows || error ? msg("Refresh log") : msg("View log")}
          </button>
          <button type="button" onClick={openFolder} disabled={opening}>
            {opening ? msg("Opening…") : msg("Open log folder")}
          </button>
        </div>
      </div>
      {folderError && <p role="alert">{msg("Could not open the log folder. Open it manually at ")}<code>{directory}</code>{msg(".")}</p>}
      <p className="muted">{msg("The latest 100 message and connection events, newest first, in local time.")}</p>
      {error && <Status error={error} />}
      {rows?.length === 0 && !error && <p role="status">{msg("No main chat events yet.")}</p>}
      {!!rows?.length && (
        <div className="conversation-log-list record-list">
          {rows.map(row => (
            <details key={row.seq} className="read-more">
              <summary>
                <time dateTime={row.at}>{localTime.format(new Date(row.at))}</time>
                {" "}{stageNames[row.stage] ? msg(stageNames[row.stage]) : row.stage}
              </summary>
              <dl>
                <dt>{msg("Stage")}</dt><dd><code>{row.stage}</code></dd>
                {row.message_id && <><dt>{msg("Message ID")}</dt><dd><code>{row.message_id}</code></dd></>}
                {row.page_id && <><dt>{msg("Page ID")}</dt><dd><code>{row.page_id}</code></dd></>}
                {row.version !== null && <><dt>{msg("Change version")}</dt><dd>{row.version}</dd></>}
                {row.client_at && <><dt>{msg("Client timestamp")}</dt><dd>{localTime.format(new Date(row.client_at))}</dd></>}
              </dl>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

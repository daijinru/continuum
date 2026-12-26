import React, { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { CalendarDays } from "lucide-react";
import { msg } from "./i18n.ts";
import { Action } from "./lib.tsx";
import { saveCopy } from "./save-copy.ts";
import {
  parseSchedule,
  calendarFile,
  scheduleOverlaps,
} from "./calendar-output.ts";
import "./office-preview.css";
import "./office-export.css";

type Source = { name: string; read: () => Promise<Blob> };
type Preview = ReturnType<typeof parseSchedule>;
export function CalendarExport({ name, read }: Source) {
  const [preview, setPreview] = useState<Preview>();
  return (
    <>
      <Action
        className="delivery-download"
        label={msg("Save {0} as a calendar", name)}
        run={async () =>
          setPreview(
            parseSchedule(await (await read()).text(), /\.tsv$/i.test(name)),
          )
        }
      >
        <CalendarDays size={14} aria-hidden="true" />
        {msg("Calendar")}
      </Action>
      {preview &&
        createPortal(
          <Options
            {...{ name, read, preview }}
            close={() => setPreview(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

const displayTime = (time: string) =>
  time
    .replace("T", " ")
    .replace(/(Z|[+-]\d\d:\d\d)$/, (offset) =>
      offset === "Z" ? " UTC" : " UTC" + offset,
    );

function Options({
  name,
  read,
  preview,
  close,
}: Source & { preview: Preview; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [overlapOnly, filter] = useState(false);
  const [saving, busy] = useState(false);
  const [error, fail] = useState("");
  const target = name.replace(/\.(tsv|csv)$/i, ".ics");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const events = "events" in preview ? preview.events : undefined;
  const related = scheduleOverlaps(events ?? []);
  const affected = related.filter((list) => list.length).length;
  async function save() {
    if (!events) return;
    fail("");
    busy(true);
    try {
      const blob = await calendarFile(events);
      await read();
      if (!dialog.current?.open) return;
      saveCopy(blob, target);
      close();
    } catch (e) {
      busy(false);
      fail((e as Error).message);
    }
  }
  return (
    <dialog
      className="office-preview calendar-export"
      aria-label={msg("Calendar preview")}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <header>
        <CalendarDays size={19} aria-hidden="true" />
        <strong>{target}</strong>
      </header>
      {"invalid" in preview ? (
        <p role="alert">
          {preview.invalid
            ? msg(
                "Check row {0}. Use a title and two times with Z or an offset such as +08:00. The end must be later than the start.",
                preview.invalid,
              )
            : msg("Use a table with 1 to 200 events.")}
        </p>
      ) : (
        <>
          <p>
            {msg(
              "{0} events. Times use the offsets in your table. Downloading will not add events or send invitations.",
              preview.events.length,
            )}
          </p>
          {affected > 0 && (
            <div className="overlap-notice">
              <label>
                <input
                  type="checkbox"
                  checked={overlapOnly}
                  onChange={(e) => filter(e.target.checked)}
                />
                {msg("Show only overlapping events ({0})", affected)}
              </label>
              <span>{msg("The download includes every event.")}</span>
            </div>
          )}
          <ol key={String(overlapOnly)}>
            {preview.events.map((e, i) =>
              !overlapOnly || related[i].length ? (
                <li key={i} value={i + 1}>
                  <strong>{e.title}</strong>
                  <div>
                    <time>{displayTime(e.start)}</time> →{" "}
                    <time>{displayTime(e.end)}</time>
                  </div>
                  {related[i].length > 0 && (
                    <div className="overlap-ref">
                      {msg(
                        "Overlaps with {0}",
                        related[i].map((n) => "#" + n).join(", "),
                      )}
                    </div>
                  )}
                  {e.location && <div>{msg("Location · {0}", e.location)}</div>}
                  {e.description && <div>{e.description}</div>}
                </li>
              ) : null,
            )}
          </ol>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={saving} onClick={close}>
          {msg("Cancel")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!events || saving}
          onClick={save}
        >
          {msg("Download .ics")}
        </button>
      </footer>
    </dialog>
  );
}

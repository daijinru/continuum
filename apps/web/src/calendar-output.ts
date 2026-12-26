import { scheduleColumns } from "../../../packages/contracts/src/schedule-table.ts";
import { readTable } from "../../../packages/contracts/src/table-data.ts";

export type Appointment = {
  title: string;
  start: string;
  end: string;
  location: string;
  description: string;
  from: number;
  until: number;
};

function instant(value: string) {
  const match =
    /^([1-9]\d{3})-(\d\d)-(\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.exec(
      value,
    );
  if (!match || match[7] === "-00:00") return;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  if (date.toISOString().slice(0, 10) !== value.slice(0, 10)) return;
  const millis = Date.parse(value.replace(" ", "T"));
  if (Number.isFinite(millis) && new Date(millis).getUTCFullYear() <= 9999)
    return millis;
}

export function parseSchedule(
  text: string,
  tsv: boolean,
): { events: Appointment[] } | { invalid: number } {
  const rows = readTable(text, tsv ? "\t" : ",");
  const cols = rows && scheduleColumns(rows[0]);
  if (!rows || !cols || rows.length < 2 || rows.length > 201)
    return { invalid: 0 };
  const events: Appointment[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i].map((v) => v.trim());
    const title = row[cols.title],
      start = row[cols.start],
      end = row[cols.end];
    const from = instant(start),
      until = instant(end);
    if (
      !title ||
      /[\r\n]/.test(title) ||
      from === undefined ||
      until === undefined ||
      from >= until ||
      row.some((v) =>
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v),
      )
    )
      return { invalid: i + 1 };
    events.push({
      title,
      start,
      end,
      from,
      until,
      location: row[cols.location] ?? "",
      description: row[cols.description] ?? "",
    });
  }
  return { events };
}

// At most 200 events. The file order is meaningful, so use the original
// one-based preview numbers even for unsorted rows or simultaneous tracks.
export function scheduleOverlaps(events: readonly Appointment[]) {
  const related = events.map(() => [] as number[]);
  for (const [i, a] of events.entries()) {
    for (let j = i + 1; j < events.length; j++) {
      const b = events[j];
      if (a.from < b.until && b.from < a.until) {
        related[i].push(j + 1);
        related[j].push(i + 1);
      }
    }
  }
  return related;
}

// RFC 5545 folds by octets, including the continuation space. Split only
// between Unicode code points to keep multi-byte characters intact.
const encoder = new TextEncoder();
function fold(line: string) {
  let result = "",
    bytes = 0;
  for (const char of line) {
    const n = encoder.encode(char).length;
    if (bytes + n > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += n;
  }
  return result;
}
const utc = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
const literal = (s: string) =>
  s.replace(/[\\,;]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");

export async function calendarFile(events: Appointment[], now = Date.now()) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Continuum//Schedule//EN",
  ];
  for (const [index, event] of events.entries()) {
    // Stable across repeat downloads, without exposing a local ID or path.
    const hash = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(JSON.stringify([index, event])),
    );
    const uid = Array.from(new Uint8Array(hash), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + uid + "@continuum.local",
      "DTSTAMP:" + utc(now),
      "DTSTART:" + utc(event.from),
      "DTEND:" + utc(event.until),
      "SUMMARY:" + literal(event.title),
    );
    if (event.location) lines.push("LOCATION:" + literal(event.location));
    if (event.description)
      lines.push("DESCRIPTION:" + literal(event.description));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return new Blob([lines.map(fold).join("\r\n") + "\r\n"], {
    type: "text/calendar;charset=utf-8",
  });
}

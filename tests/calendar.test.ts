import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarFile,
  parseSchedule,
} from "../apps/web/src/calendar-output.ts";
import { scheduleColumns } from "../packages/contracts/src/schedule-table.ts";
test("calendar export preserves explicit offsets, escaped text and Unicode byte boundaries", async () => {
  const title = "夜间🗓️交接".repeat(17);
  const row = [
    title,
    "2028-02-29T23:45:20+08:00",
    "2028-03-01T00:15:20+08:00",
    "Room,A;1\\2",
    '"ok\r\nATTENDEE:someone\r\nEND:VEVENT"',
  ];
  const parsed = parseSchedule(
    ["标题\t开始时间\t结束时间\t地点\t备注", row.join("\t")].join("\r\n"),
    true,
  );
  assert.ok("events" in parsed);
  const raw = await (
    await calendarFile(parsed.events, Date.UTC(2027, 0, 1))
  ).text();
  assert.ok(raw.endsWith("END:VCALENDAR\r\n"));
  assert.ok(raw.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  const data = raw.replaceAll("\r\n ", "");
  assert.ok(data.includes("SUMMARY:" + title + "\r\n"));
  assert.ok(data.includes("LOCATION:Room\\,A\\;1\\\\2\r\n"));
  assert.ok(
    data.includes("DESCRIPTION:ok\\nATTENDEE:someone\\nEND:VEVENT\r\n"),
  );
  assert.equal(data.split("\r\nEND:VEVENT").length, 2);
  assert.doesNotMatch(data, /^(ATTENDEE|METHOD|ORGANIZER|URL|TRIGGER):/m);
  assert.ok(
    data.includes("DTSTART:20280229T154520Z\r\nDTEND:20280229T161520Z"),
  );
  const later = await (
    await calendarFile(parsed.events, Date.UTC(2027, 1, 1))
  ).text();
  assert.equal(raw.match(/^UID:.+/m)?.[0], later.match(/^UID:.+/m)?.[0]);
});
test("schedule validation stops at the first ambiguous event or unsupported column", () => {
  const header = "title,start,end";
  assert.equal(
    scheduleColumns(["title", "start", "end", "attendee"]),
    undefined,
  );
  assert.equal(scheduleColumns(["title", "start", "end", "标题"]), undefined);
  assert.deepEqual(parseSchedule(header, false), { invalid: 0 });
  const valid = "one,2027-01-02T00:00+08:00,2027-01-01T17:00Z";
  for (const start of [
    "2027-02-29T17:00Z",
    "2027-01-02T00:00",
    "2027-01-02T00:00-00:00",
    "2027-01-01T08:00+14:01",
    "2027-01-01T24:00Z",
    "2027-01-01T17:00Z",
    "2027-01-01T05:00-13:00",
  ]) {
    assert.deepEqual(
      parseSchedule(
        [header, valid, "bad," + start + ",2027-01-01T17:00Z"].join("\n"),
        false,
      ),
      { invalid: 3 },
    );
  }
  assert.deepEqual(
    parseSchedule([header, ...Array(201).fill(valid)].join("\n"), false),
    { invalid: 0 },
  );
});

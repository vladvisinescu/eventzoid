const assert = require("node:assert/strict");
const test = require("node:test");
const {
  civilDate, readRepeat, readShadowFields, shadowRecord, visibleShadows, normalizeGoogleEvent,
  dateKey, clock, placeAllDay, addDays, googleEventResource, readSchedule, visibleTimeRange, spanForDay,
} = require("../src/calendar");

const shadow = {
  id: "series", title: "Focus", start: "2026-03-23T09:00", end: "2026-03-23T10:00",
  repeat: { type: "weekly", weekdays: [1, 3], until: "" }, exceptions: {},
};

function week(record, first) {
  const start = civilDate(first);
  return visibleShadows([shadowRecord(record)], start, addDays(start, 7));
}

test("the week defaults to a full day and can follow work hours or an independent custom range", () => {
  const saved = { days: [0, 3], start: "09:30", end: "17:15" };
  const parse = (visible) => readSchedule({ ...saved, visible });
  assert.deepEqual(visibleTimeRange(parse()), { from: 0, to: 1440 });
  assert.deepEqual(visibleTimeRange(parse({ mode: "work", start: "08:00", end: "20:00" })), { from: 570, to: 1035 });
  const custom = parse({ mode: "custom", start: "06:45", end: "24:00" });
  assert.equal(custom.start, saved.start);
  assert.equal(custom.end, saved.end);
  assert.deepEqual(visibleTimeRange(custom), { from: 405, to: 1440 });
  assert.deepEqual(visibleTimeRange(parse({ mode: "custom", start: "19:00", end: "18:00" })), { from: 480, to: 1200 });
});

test("timed cards are clipped to visible hours while out-of-range events disappear from the grid", () => {
  const date = civilDate("2026-03-23");
  const span = (start, end) => spanForDay(readShadowFields({ ...shadow, start, end }), date, { from: 570, to: 960 });
  const overlapping = span("2026-03-22T23:00", "2026-03-23T12:00");
  assert.deepEqual([overlapping.start, overlapping.end], [570, 720]);
  const late = span("2026-03-23T15:00", "2026-03-24T08:00");
  assert.deepEqual([late.start, late.end], [900, 960]);
  assert.equal(span("2026-03-23T08:00", "2026-03-23T09:30"), null);
  assert.equal(span("2026-03-23T16:00", "2026-03-23T17:00"), null);
});

test("weekly shadow events keep their local time across a clock change", () => {
  const first = week(shadow, "2026-03-23");
  const next = week(shadow, "2026-03-30");
  assert.deepEqual(first.map((e) => e.occurrence), ["2026-03-23", "2026-03-25"]);
  assert.deepEqual(next.map((e) => e.occurrence), ["2026-03-30", "2026-04-01"]);
  assert.ok([...first, ...next].every((e) => clock(e.startMs) === "09:00"));
});

test("a moved occurrence appears only on its new date, including across weeks", () => {
  const record = {
    ...shadow,
    exceptions: {
      "2026-03-25": { ...shadow, title: "Moved focus", start: "2026-03-31T12:00", end: "2026-03-31T13:00" },
      "2026-03-30": null,
    },
  };
  assert.deepEqual(week(record, "2026-03-23").map((e) => e.occurrence), ["2026-03-23"]);
  const next = week(record, "2026-03-30");
  assert.equal(next.length, 2);
  assert.equal(next.find((e) => e.title === "Moved focus").occurrence, "2026-03-25");
  assert.equal(next.find((e) => e.title === "Moved focus").start.slice(0, 10), "2026-03-31");
  const original = week(shadow, "2026-03-23").find((e) => e.occurrence === "2026-03-25");
  const moved = next.find((e) => e.title === "Moved focus");
  assert.equal(moved.noteKey, original.noteKey);
  assert.equal(moved.seriesNoteKey, next.find((e) => e !== moved).seriesNoteKey);
});

test("daily repeats use an inclusive end date and retain all-day overlaps", () => {
  const record = {
    ...shadow, start: "2026-03-29", end: "2026-03-30", allDay: true,
    repeat: { type: "daily", until: "2026-04-01" },
  };
  const events = week(record, "2026-03-30");
  assert.deepEqual(events.map((e) => e.occurrence), ["2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01"]);
  const lanes = placeAllDay(events, ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02"]);
  assert.deepEqual(lanes.map(({ event, lane }) => [event.occurrence, lane]), [
    ["2026-03-30", 0], ["2026-03-29", 1], ["2026-03-31", 1], ["2026-04-01", 0],
  ]);
  assert.equal(readRepeat({ type: "weekly", weekdays: [] }, readShadowFields(record)), null);
});

test("Google all-day dates remain wall-calendar dates and keep calendar colour", () => {
  const event = normalizeGoogleEvent({
    id: "e", start: { date: "2026-03-29" }, end: { date: "2026-03-31" },
  }, { id: "c", summary: "Holidays", backgroundColor: "#22aa77" });
  assert.equal(event.color, "#22aa77");
  assert.equal(event.title, "Busy");
  assert.equal(event.start, "2026-03-29");
  assert.equal(event.end, "2026-03-30");
  assert.equal(dateKey(new Date(event.endMs)), "2026-03-31");
});

test("Google recurrence uses the local timezone for timed events and calendar dates for all-day events", () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timed = readShadowFields(shadow);
  const weekly = googleEventResource(timed, { type: "weekly", weekdays: [1, 3], until: "2026-03-30" }, zone);
  assert.deepEqual(weekly.start, { dateTime: new Date(2026, 2, 23, 9).toISOString(), timeZone: zone });
  const until = new Date(2026, 2, 30, 23, 59, 59).toISOString().replace(/[-:]|\.000/g, "");
  assert.deepEqual(weekly.recurrence, ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=" + until]);
  assert.throws(() => googleEventResource(timed, { type: "weekly", weekdays: [3] }, zone), /start date’s weekday/);
  const allDay = readShadowFields({ ...shadow, allDay: true, start: "2026-03-29", end: "2026-03-29" });
  const monthly = googleEventResource(allDay, { type: "monthly", until: "2026-04-29" }, zone);
  assert.deepEqual(monthly.end, { date: "2026-03-30" });
  assert.deepEqual(monthly.recurrence, ["RRULE:FREQ=MONTHLY;UNTIL=20260429"]);
});

test("Google series notes follow all instances while occurrence notes survive rescheduling", () => {
  const calendar = { id: "work" };
  const resource = {
    id: "first", recurringEventId: "series", originalStartTime: { dateTime: "2026-03-23T09:00:00+01:00" },
    start: { dateTime: "2026-03-23T09:00:00+01:00" }, end: { dateTime: "2026-03-23T10:00:00+01:00" },
  };
  const first = normalizeGoogleEvent(resource, calendar);
  const moved = normalizeGoogleEvent({ ...resource, id: "moved", originalStartTime: { dateTime: "2026-03-23T08:00:00Z" },
    start: { dateTime: "2026-03-24T11:00:00+01:00" }, end: { dateTime: "2026-03-24T12:00:00+01:00" } }, calendar);
  const next = normalizeGoogleEvent({ ...resource, id: "next", originalStartTime: { dateTime: "2026-03-30T09:00:00+02:00" } }, calendar);
  assert.equal(first.noteKey, moved.noteKey);
  assert.notEqual(first.noteKey, next.noteKey);
  assert.equal(first.seriesNoteKey, next.seriesNoteKey);
  assert.equal(normalizeGoogleEvent({ ...resource, recurringEventId: undefined }, calendar).seriesNoteKey, null);
});

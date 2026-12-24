// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  civilDate, readRepeat, readShadowFields, shadowRecord, visibleShadows, latestOverdueTask, normalizeGoogleEvent,
  dateKey, clock, placeAllDay, placeWeekEvents, addDays, googleEventResource, readSchedule, visibleTimeRange, spanForDay,
} = require("../src/calendar");

const shadow = {
  id: "series", title: "Focus", start: "2026-03-23T09:00", end: "2026-03-23T10:00",
  repeat: { type: "weekly", weekdays: [1, 3], until: "" }, exceptions: {},
};

function week(record, first) {
  const start = civilDate(first);
  return visibleShadows([shadowRecord(record)], start, addDays(start, 7));
}

test("overdue selection includes the latest moved repeat and skips cancelled occurrences", () => {
  const today = civilDate("2026-12-13");
  const expired = { ...shadow, repeat: { ...shadow.repeat, until: "2026-04-01" }, exceptions: {
    "2026-04-01": null,
    "2026-03-25": { ...shadow, start: "2026-12-12T10:00", end: "2026-12-12T11:00" },
  } };
  assert.equal(latestOverdueTask(expired, today).start, "2026-12-12T10:00");
  assert.equal(latestOverdueTask({ ...expired, exceptions: { "2026-04-01": null } }, today).start, "2026-03-30T09:00");
  const ongoing = { ...shadow, repeat: null, start: "2026-12-12T21:00", end: "2026-12-13T10:00" };
  assert.equal(latestOverdueTask(ongoing, today), null);
});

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

test("new event duration defaults to 30 minutes and accepts the configured options", () => {
  assert.equal(readSchedule().defaultEventDuration, 30);
  assert.equal(readSchedule({ defaultEventDuration: 45 }).defaultEventDuration, 30);
  for (const defaultEventDuration of [15, 30, 60]) {
    assert.equal(readSchedule({ defaultEventDuration }).defaultEventDuration, defaultEventDuration);
  }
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

test("Week nests overlapping events and restores the full width between groups", () => {
  const spans = [
    { start: 540, end: 630 },
    { start: 540, end: 575 },
    { start: 570, end: 600 },
    { start: 600, end: 630 },
    { start: 630, end: 690 },
  ];
  const placed = placeWeekEvents(spans, 1);
  assert.deepEqual(placed.map(({ lane, labelOverlapped }) => [lane, labelOverlapped]), [
    [0, true], [1, false], [2, false], [1, false], [0, false],
  ]);
  assert.ok(placed[0].left + placed[0].width > placed[1].left);
  assert.ok(Math.abs(placed[2].left + placed[2].width - 100) < 0.000001);
  assert.equal(placed[4].left, 0);
  assert.equal(placed[4].width, 100);
  assert.deepEqual(placed.map(({ start, end }) => [start, end]), spans.map(({ start, end }) => [start, end]));
});

test("Week shortens labels only when an overlapping card covers their top rows", () => {
  const spans = [{ start: 540, end: 600 }, { start: 570, end: 630 }];
  const compact = placeWeekEvents(spans, 0.5);
  assert.deepEqual(compact.map(({ left, width, labelOverlapped }) => [left, width, labelOverlapped]), [
    [0, 60, true], [40, 60, false],
  ]);
  assert.equal(placeWeekEvents(spans, 1)[0].labelOverlapped, false);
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

test("rescheduling keeps all-day spans, preserves timed duration, and anchors moved occurrence notes", () => {
  const { moveEventToDay, googleEventTimes } = require("../src/calendar");
  const source = { id: "cal", accessRole: "writer" };
  const recurring = normalizeGoogleEvent({
    id: "instance", recurringEventId: "series", etag: '"before"', organizer: { self: true },
    originalStartTime: { date: "2026-03-28" }, start: { date: "2026-03-28" }, end: { date: "2026-03-30" },
  }, source);
  assert.equal(recurring.calendarWritable, true);
  assert.equal(recurring.timeWritable, true);
  assert.equal(recurring.series, true);
  assert.equal(recurring.eventId, "instance");
  // Grab the second day of a two-day occurrence, cross the European spring change.
  const allDay = moveEventToDay(recurring, "2026-03-29", "2026-03-31");
  assert.deepEqual(googleEventTimes(allDay), { start: { date: "2026-03-30" }, end: { date: "2026-04-01" } });
  const moved = normalizeGoogleEvent({
    id: "instance", recurringEventId: "series", originalStartTime: { date: "2026-03-28" },
    start: { date: "2026-03-30" }, end: { date: "2026-04-01" },
  }, source);
  assert.equal(moved.noteKey, recurring.noteKey);
  const night = { title: "Night", start: "2026-12-10T23:00", end: "2026-12-11T01:00" };
  const overnight = readShadowFields(night);
  const movedTimed = moveEventToDay(overnight, "2026-12-11", "2026-12-12", 22 * 60 + 15);
  assert.equal(movedTimed.start, "2026-12-11T22:15");
  assert.equal(movedTimed.end, "2026-12-12T00:15");
  assert.equal(movedTimed.endMs - movedTimed.startMs, 2 * 3600000);
  const previousZone = process.env.TZ;
  try {
    process.env.TZ = "Europe/Madrid";
    // Parse the source in Madrid too. At 23:00 UTC it is already the next day there.
    const localNight = readShadowFields(night);
    assert.equal(moveEventToDay(localNight, "2026-12-10", "2026-03-29", 2 * 60 + 30), null);
    assert.equal(moveEventToDay(localNight, "2026-12-10", "2026-03-29", 3 * 60 + 30).start, "2026-03-29T03:30");
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test("Google master recurrence changes only for the supported daily and weekly patterns", () => {
  const { googleSeriesRule } = require("../src/calendar");
  assert.deepEqual(googleSeriesRule(["RRULE:FREQ=DAILY;COUNT=4"], 3), ["RRULE:FREQ=DAILY;COUNT=4"]);
  assert.deepEqual(googleSeriesRule(["RRULE:FREQ=WEEKLY;BYDAY=MO"], -1), ["RRULE:FREQ=WEEKLY;BYDAY=SU"]);
  assert.equal(googleSeriesRule(["RRULE:FREQ=WEEKLY;BYDAY=MO,FR"], 1), null);
  assert.equal(googleSeriesRule(["RRULE:FREQ=WEEKLY;INTERVAL=2"], -1), null);
  assert.equal(googleSeriesRule(["RRULE:FREQ=MONTHLY"], 1), null);
  assert.equal(googleSeriesRule(["RRULE:FREQ=DAILY;UNTIL=20991231"], 1), null);
  assert.equal(googleSeriesRule(["RRULE:FREQ=DAILY", "EXDATE:20261210"], 1), null);
});

test("Weekend uses the next configured day including today across weeks and years", () => {
  const { weekendDate, civilDate } = require("../src/calendar");
  assert.equal(readSchedule().weekendDay, "Saturday");
  assert.equal(readSchedule({ weekendDay: "Friday" }).weekendDay, "Saturday");
  const sunday = readSchedule({ weekendDay: "Sunday" }).weekendDay;
  assert.equal(dateKey(weekendDate(civilDate("2026-12-16"))), "2026-12-19");
  assert.equal(dateKey(weekendDate(civilDate("2026-12-19"))), "2026-12-19");
  assert.equal(dateKey(weekendDate(civilDate("2026-12-20"))), "2026-12-26");
  assert.equal(dateKey(weekendDate(civilDate("2026-12-19"), sunday)), "2026-12-20");
  assert.equal(dateKey(weekendDate(civilDate("2026-12-31"), sunday)), "2027-01-03");
});

test("a moved occurrence uses the original date for history, without changing the series end", () => {
  const { nextDue } = require("../src/calendar");
  const record = { start: "2026-12-14", repeat: { type: "weekly", weekdays: [1,3,5], until: "2026-12-18" },
    exceptions: { "2026-12-14": { title: "Moved", start: "2026-12-17", end: "2026-12-17", allDay: true } } };
  assert.deepEqual(nextDue(record, []), { day: "2026-12-16", date: "2026-12-16" });
  const history = [{ day: "2026-12-16" }];
  assert.deepEqual(nextDue(record, history), { day: "2026-12-14", date: "2026-12-17" });
  history.push({ day: "2026-12-14" });
  assert.equal(nextDue(record, history).day, "2026-12-18");
  history.push({ day: "2026-12-18" });
  assert.equal(nextDue(record, history), null);
});

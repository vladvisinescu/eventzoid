const assert = require("node:assert/strict");
const test = require("node:test");
const {
  civilDate, readRepeat, readShadowFields, shadowRecord, visibleShadows, normalizeGoogleEvent,
  dateKey, clock, placeAllDay, addDays,
} = require("../src/calendar");

const shadow = {
  id: "series", title: "Focus", start: "2026-03-23T09:00", end: "2026-03-23T10:00",
  repeat: { type: "weekly", weekdays: [1, 3], until: "" }, exceptions: {},
};

function week(record, first) {
  const start = civilDate(first);
  return visibleShadows([shadowRecord(record)], start, addDays(start, 7));
}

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

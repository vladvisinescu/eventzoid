const test = require("node:test");
const assert = require("node:assert/strict");
const calendar = require("../src/calendar");
const { RoutineStore, occurrencesForDay, routineMarkerSpan, windowHours } = require("../src/habits");

const monday = "2026-12-07";
const tuesday = "2026-12-08";
const habit = { kind: "habit", name: "Read", weekdays: [0], day: monday, slots: [{ time: null }] };
const medication = { kind: "medication", name: "Medication", weekdays: [0], day: monday, slots: [{ time: "08:00" }, { time: "20:00" }] };

function routineFixture() {
  const files = new Map();
  const vault = {
    getFileByPath: (path) => files.get(path),
    read: async (file) => file.content,
    async create(path, content) {
      assert.equal(files.has(path), false);
      const file = { content };
      files.set(path, file);
      return file;
    },
    async process(file, change) { file.content = change(file.content); },
  };
  return { files, store: new RoutineStore(vault, async () => {}) };
}

test("schedule revisions preserve historical days and medication slots have distinct identities", async () => {
  const { store, files } = routineFixture();
  await Promise.all([store.add(habit), store.add(medication)]);
  assert.deepEqual(await store.forDate("2026-11-30"), []);
  assert.deepEqual(await store.forDate(tuesday), []);
  const entries = await store.forDate(monday);
  assert.deepEqual(entries.map(({ time }) => time), [null, "08:00", "20:00"]);
  assert.equal(new Set(entries.map(({ key }) => key)).size, 3);

  const { routines } = JSON.parse(files.get("EventZoid Habits/routines.json").content);
  routines[0].schedules.push({ ...routines[0].schedules[0], effectiveFrom: tuesday, weekdays: [1] });
  assert.equal(occurrencesForDay(routines, [], monday)[0].title, "Read");
  assert.equal(occurrencesForDay(routines, [], tuesday)[0].title, "Read");
  assert.equal(occurrencesForDay(routines, [], "2026-12-14").some(({ title }) => title === "Read"), false);
  assert.throws(() => store.add({ ...medication, slots: [{ time: "08:00" }, { time: "08:00" }] }), /different time/);
  assert.throws(() => store.add({ ...habit, weekdays: [] }), /at least one day/);
});

test("habits and medication can mix exact times and shared windows without changing their check-in identity", async () => {
  const { store, files } = routineFixture();
  await Promise.all([
    store.add({ ...habit, name: "Workout", slots: [{ time: "09:00" }] }),
    store.add({ ...medication, slots: [{ window: "morning" }, { window: "night" }] }),
  ]);
  const [workout, morning, night] = await store.forDate(monday);
  assert.equal(workout.time, "09:00");
  assert.equal(morning.window.label, "Morning");
  assert.equal(windowHours(night.window), "22:00–06:00 next day");
  const click = "2026-12-09T12:53:11.311Z";
  await store.setChecked(monday, morning, click);
  const windows = Object.fromEntries((await store.getWindows()).map((window) => [window.id, window]));
  assert.throws(() => store.setWindows({ ...windows, morning: { start: "07:30", end: "07:30" } }), /different times/);
  await store.setWindows({ ...windows, morning: { start: "07:30", end: "11:00" } });
  const [entries, next] = await store.forDates([monday, tuesday]);
  assert.equal(entries[1].key, morning.key);
  assert.equal(entries[1].checkedAt, click);
  assert.equal(windowHours(entries[1].window), "07:30–11:00");
  assert.equal(entries[0].time, "09:00");
  assert.deepEqual(next, []);
  assert.equal(JSON.parse(files.get("EventZoid Habits/routines.json").content).routines[1].schedules[0].slots[0].window, "morning");
  assert.throws(() => store.add({ ...medication, slots: [{ time: null }] }), /exact time or a time window/);
});

test("Week routine markers share overlap lanes, respect clamped hours, and omit untimed habits", () => {
  const range = { from: 480, to: 1080 };
  const exact = routineMarkerSpan({ time: "09:00" }, range, 20);
  assert.equal(exact.start, 540);
  assert.deepEqual(routineMarkerSpan({ window: { start: "06:00", end: "10:00" } }, range, 20).start, 480);
  assert.equal(routineMarkerSpan({ window: { start: "22:00", end: "06:00" } }, range, 20), null);
  assert.equal(routineMarkerSpan({ time: null }, range, 20), null);
  const event = { start: 510, end: 600, event: { title: "Meeting" } };
  const [meeting, routine] = calendar.placeTimed([event, exact]);
  assert.equal(meeting.lanes, 2);
  assert.notEqual(meeting.lane, routine.lane);
});

test("an overnight routine can appear on the next day's visible hours without changing its check-in key", () => {
  const night = { key: "night-slot", window: { start: "22:00", end: "06:00" } };
  const early = { from: 0, to: 360 };
  assert.equal(routineMarkerSpan(night, early, 18), null);
  assert.deepEqual(routineMarkerSpan(night, early, 18, true), { routine: night, start: 0, end: 18 });
  assert.equal(routineMarkerSpan(night, { from: 360, to: 720 }, 18, true), null);
  assert.equal(routineMarkerSpan({ time: "04:00" }, early, 18, true), null);
});

test("editing an existing untimed habit preserves the selected day's check-in and keeps the earlier schedule", async () => {
  const { store, files } = routineFixture();
  await store.add({ ...habit, weekdays: [0, 1, 2] });
  const [before] = await store.forDate(monday);
  const [current] = await store.forDate(tuesday);
  const checkIn = "2026-12-09T12:53:11.311Z";
  await store.setChecked(monday, before, checkIn);
  await store.setChecked(tuesday, current, checkIn);
  const log = files.get("EventZoid Habits/Logs/2026-12-08.json").content;

  const edit = await store.getTiming(tuesday, current);
  assert.equal(edit.allowsUntimed, true);
  await store.setTiming(tuesday, current, edit.slot, { time: "09:00" });
  const [early, edited, next] = (await store.forDates([monday, tuesday, "2026-12-09"])).map(([item]) => item);
  assert.equal(edited.key, current.key);
  assert.equal(edited.checkedAt, checkIn);
  assert.equal(edited.time, "09:00");
  assert.equal(next.time, "09:00");
  assert.equal(next.checkedAt, null);
  assert.equal(early.time, null);
  assert.equal(early.checkedAt, checkIn);
  assert.equal(files.get("EventZoid Habits/Logs/2026-12-08.json").content, log);
  await assert.rejects(store.setTiming(tuesday, current, edit.slot, { time: "10:00" }), /changed while the editor/);
});

test("editing one medication slot preserves other slots and respects a later revision", async () => {
  const { store } = routineFixture();
  await store.add({ ...medication, weekdays: [0, 1, 2] });
  const [morning, evening] = await store.forDate(monday);
  const checkedAt = "2026-12-09T09:10:00.000Z";
  await store.setChecked(monday, morning, checkedAt);
  await store.setChecked(monday, evening, checkedAt);
  const { slot, allowsUntimed } = await store.getTiming(monday, morning);
  assert.equal(allowsUntimed, false);
  await assert.rejects(store.setTiming(monday, morning, slot, { time: "20:00" }), /different time or window/);
  await store.setTiming(tuesday, morning, slot, { window: "noon" });
  await store.setTiming(monday, morning, slot, { window: "morning" });
  const [updated, sibling] = await store.forDate(monday);
  assert.equal(updated.window.id, "morning");
  assert.equal(updated.key, morning.key);
  assert.equal(updated.checkedAt, checkedAt);
  assert.equal(sibling.key, evening.key);
  assert.equal(sibling.time, "20:00");
  assert.equal(sibling.checkedAt, checkedAt);
  assert.equal((await store.forDate(tuesday))[0].window.id, "noon");
});

test("check-ins store the click time for the selected date, clear independently, and take a fresh timestamp", async () => {
  const { store, files } = routineFixture();
  await store.add(medication);
  const [morning, evening] = await store.forDate(monday);
  const firstClick = "2026-12-09T12:53:11.311Z";
  const secondClick = "2026-12-09T16:05:28.114Z";
  await Promise.all([store.setChecked(monday, morning, firstClick), store.setChecked(monday, evening, secondClick)]);
  assert.deepEqual((await store.forDate(monday)).map(({ checkedAt }) => checkedAt), [firstClick, secondClick]);
  await store.setChecked(monday, morning, null);
  assert.deepEqual((await store.forDate(monday)).map(({ checkedAt }) => checkedAt), [null, secondClick]);
  await store.setChecked(monday, morning, secondClick);
  assert.deepEqual((await store.forDate(monday)).map(({ checkedAt }) => checkedAt), [secondClick, secondClick]);
  assert.deepEqual((await store.forDate("2026-12-14")).map(({ checkedAt }) => checkedAt), [null, null]);
  const log = JSON.parse(files.get("EventZoid Habits/Logs/2026-12-07.json").content);
  assert.equal(log.date, monday);
  assert.equal(log.checkIns.length, 2);
});

test("inline journal preserves existing notes and writes the managed Bases embed once", () => {
  const { journalProjection, restoreJournal } = require("../src/journal");
  const embed = "![[EventZoid Days/Day items.base]]";
  const raw = `---\r\neventzoid-date: 2026-12-07\r\n---\r\n\r\nBefore\r\n\r\n${embed}\r\n\r\nAfter\r\n`;
  const projection = journalProjection(raw);
  assert.doesNotMatch(projection.body, /Day items\.base/);
  assert.match(projection.body, /Before[\s\S]*After/);
  assert.equal(restoreJournal(projection.body, projection), raw);
  const changed = restoreJournal(projection.body + "A new entry.\n", projection);
  assert.equal(changed.split(embed).length, 2);
  assert.ok(changed.endsWith(`A new entry.\n\n${embed}\n`));
  const fenced = `\x60\x60\x60md\n${embed}\n\x60\x60\x60\n`;
  assert.equal(journalProjection(fenced).hasEmbed, false);
  assert.equal(journalProjection(fenced).body, fenced);
});

// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const calendar = require("../src/calendar");
const { RoutineStore, occurrencesForDay, windowHours } = require("../src/habits");

const monday = "2026-12-07";
const tuesday = "2026-12-08";
const habit = { kind: "habit", name: "Read", weekdays: [0], day: monday, slots: [{ time: null }] };
const timedHabit = { ...habit, name: "Stretch", slots: [{ time: "08:00" }, { time: "20:00" }] };

function editInputs(habit, changes) {
  return { name: habit.title, label: habit.label, weekdays: habit.weekdays, slots: habit.slots, ...changes };
}

function routineFixture() {
  const files = new Map();
  const vault = {
    getFileByPath: (path) => files.get(path),
    getFiles: () => [...files.keys()].map((path) => ({ path })),
    read: async (file) => file.content,
    async create(path, content) {
      assert.equal(files.has(path), false);
      const file = { content };
      files.set(path, file);
      return file;
    },
    async process(file, change) { file.content = change(file.content); },
  };
  const store = new RoutineStore(vault, async () => {});
  store.today = () => "2026-12-31";
  return { files, store };
}

test("future slots stay hidden and read-only until their local day, preserving check-ins and calendar positions", async () => {
  const { store, files } = routineFixture();
  const wednesday = "2026-12-09";
  await store.add({ ...habit, weekdays: [0, 1, 2], slots: [{ time: "23:59" }, { window: "night" }] });
  store.today = () => tuesday;
  const [future, today, past] = await store.forDates([wednesday, tuesday, monday]);
  assert.deepEqual(future, []);
  assert.equal(today.length, 2);
  assert.equal(past.length, 2);
  const click = "2026-12-08T08:00:00Z";
  await store.setChecked(monday, past[0], click);
  await store.setChecked(tuesday, today[1], click);
  await assert.rejects(store.setChecked(wednesday, today[0], click), /today or earlier/);
  const path = "EventZoid Habits/Logs/" + wednesday + ".json";
  assert.equal(files.has(path), false);
  assert.equal((await store.forDate(monday))[0].checkedAt, click);
  assert.equal((await store.forDate(tuesday))[1].checkedAt, click);

  store.today = () => wednesday;
  const [slot] = await store.forDate(wednesday);
  await store.setChecked(wednesday, slot, click);
  const original = files.get(path).content;
  store.today = () => tuesday;
  assert.deepEqual(await store.forDate(wednesday), []);
  await assert.rejects(store.setChecked(wednesday, slot, null), /today or earlier/);
  assert.equal(files.get(path).content, original);
  store.today = () => wednesday;
  assert.equal((await store.forDate(wednesday))[0].checkedAt, click);
});

test("schedule revisions preserve historical days and habit slots have distinct identities", async () => {
  const { store, files } = routineFixture();
  await Promise.all([store.add(habit), store.add(timedHabit)]);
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
  assert.throws(() => store.add({ ...timedHabit, slots: [{ time: "08:00" }, { time: "08:00" }] }), /different time/);
  assert.throws(() => store.add({ ...habit, weekdays: [] }), /at least one day/);
});

test("habits can mix exact times and shared windows without changing their check-in identity", async () => {
  const { store, files } = routineFixture();
  await Promise.all([
    store.add({ ...habit, name: "Workout", slots: [{ time: "09:00" }] }),
    store.add({ ...timedHabit, slots: [{ window: "morning" }, { window: "night" }] }),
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
  assert.throws(() => store.add({ ...timedHabit, slots: [{ time: null }, { time: "09:00" }] }), /exact time or a time window/);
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

  const [edit] = await store.listHabits(tuesday);
  await store.editHabit(tuesday, edit, editInputs(edit, { slots: [{ id: current.slotId, time: "09:00" }] }));
  const [early, edited, next] = (await store.forDates([monday, tuesday, "2026-12-09"])).map(([item]) => item);
  assert.equal(edited.key, current.key);
  assert.equal(edited.checkedAt, checkIn);
  assert.equal(edited.time, "09:00");
  assert.equal(next.time, "09:00");
  assert.equal(next.checkedAt, null);
  assert.equal(early.time, null);
  assert.equal(early.checkedAt, checkIn);
  assert.equal(files.get("EventZoid Habits/Logs/2026-12-08.json").content, log);
  await assert.rejects(store.editHabit(tuesday, edit, editInputs(edit, { slots: [{ id: current.slotId, time: "10:00" }] })), /changed while the editor/);
});

test("editing one habit slot preserves other slots and respects a later revision", async () => {
  const { store } = routineFixture();
  await store.add({ ...timedHabit, weekdays: [0, 1, 2] });
  const [morning, evening] = await store.forDate(monday);
  const checkedAt = "2026-12-09T09:10:00.000Z";
  await store.setChecked(monday, morning, checkedAt);
  await store.setChecked(monday, evening, checkedAt);
  const [previous] = await store.listHabits(monday);
  const [later] = await store.listHabits(tuesday);
  const update = (habit, first) => editInputs(habit, { slots: [{ ...first, id: morning.slotId }, habit.slots[1]] });
  assert.throws(() => store.editHabit(monday, previous, update(previous, { time: "20:00" })), /different time or window/);
  await store.editHabit(tuesday, later, update(later, { window: "noon" }));
  await store.editHabit(monday, previous, update(previous, { window: "morning" }));
  const [updated, sibling] = await store.forDate(monday);
  assert.equal(updated.window.id, "morning");
  assert.equal(updated.key, morning.key);
  assert.equal(updated.checkedAt, checkedAt);
  assert.equal(sibling.key, evening.key);
  assert.equal(sibling.time, "20:00");
  assert.equal(sibling.checkedAt, checkedAt);
  assert.equal((await store.forDate(tuesday))[0].window.id, "noon");
});

test("editing a habit updates its label, name, weekdays and timing without changing its check-in identity", async () => {
  const { store, files } = routineFixture();
  const wednesday = "2026-12-09";
  const nextTuesday = "2026-12-15";
  await store.add({ ...habit, label: "  Study  ", weekdays: [0, 1] });
  const [occurrence] = await store.forDate(tuesday);
  assert.equal(occurrence.label, "Study");
  const checkedAt = "2026-12-08T09:10:00.000Z";
  await store.setChecked(tuesday, occurrence, checkedAt);
  const log = files.get("EventZoid Habits/Logs/2026-12-08.json").content;
  const [later] = await store.listHabits(nextTuesday);
  const [slot] = later.slots;
  await store.editHabit(nextTuesday, later, editInputs(later, { slots: [{ ...slot, time: "18:00" }] }));

  assert.deepEqual(await store.forDate(wednesday), []);
  assert.equal((await store.listHabits(wednesday))[0].id, occurrence.routineId);
  const [previous] = await store.listHabits(tuesday);
  const values = { name: " Read a chapter ", label: " Personal   growth ", weekdays: [1, 2], slots: [{ ...slot, time: "09:00" }] };
  await store.editHabit(tuesday, previous, values);
  const [[past], [edited], [added], removed, [future]] = await store.forDates([
    monday, tuesday, wednesday, "2026-12-14", nextTuesday,
  ]);
  assert.equal(past.title, "Read a chapter");
  assert.equal(past.time, null);
  assert.equal(edited.key, occurrence.key);
  assert.equal(edited.checkedAt, checkedAt);
  assert.equal(edited.label, "Personal growth");
  assert.equal(edited.time, "09:00");
  assert.equal(added.time, "09:00");
  assert.deepEqual(removed, []);
  assert.equal(future.time, "18:00");
  assert.equal(future.label, "Personal growth");
  assert.equal(files.get("EventZoid Habits/Logs/2026-12-08.json").content, log);
  await assert.rejects(store.editHabit(tuesday, previous, values), /changed while the editor/);
  const [updated] = await store.listHabits(tuesday);
  await store.editHabit(tuesday, updated, editInputs(updated, { label: "" }));
  assert.equal((await store.forDate(tuesday))[0].label, "");
});

test("archiving a habit stops its schedule but keeps past entries, log files and other routines", async () => {
  const { store, files } = routineFixture();
  const nextMonday = "2026-12-14";
  await store.add({ ...habit, weekdays: [0, 1] });
  await store.add(timedHabit);
  await store.add({ ...habit, name: "Future habit", day: nextMonday });
  const [past] = await store.forDate(monday);
  const [onDeleteDay] = await store.forDate(tuesday);
  const checkedAt = "2026-12-08T09:10:00.000Z";
  await store.setChecked(monday, past, checkedAt);
  await store.setChecked(tuesday, onDeleteDay, checkedAt);
  const log = files.get("EventZoid Habits/Logs/2026-12-08.json").content;
  const habits = await store.listHabits(tuesday);
  assert.deepEqual(habits.map(({ title }) => title), ["Future habit", "Read", "Stretch"]);
  const [future, existing] = habits;
  await store.archiveHabit(tuesday, existing);
  await assert.rejects(store.archiveHabit(tuesday, future), /Delete it instead/);
  await store.deleteHabit(tuesday, future);

  assert.deepEqual((await store.listHabits(tuesday)).map(({ title }) => title), ["Stretch"]);
  assert.deepEqual(await store.forDate(tuesday), []);
  assert.deepEqual((await store.forDate(nextMonday)).map(({ title }) => title), ["Stretch", "Stretch"]);
  const [historic] = await store.forDate(monday);
  assert.equal(historic.key, past.key);
  assert.equal(historic.checkedAt, checkedAt);
  assert.equal(files.get("EventZoid Habits/Logs/2026-12-08.json").content, log);
  await assert.rejects(store.archiveHabit(tuesday, existing), /no longer available/);
  const [archived] = (await store.listHabits(monday)).filter(({ id }) => id === existing.id);
  await store.deleteHabit(monday, archived);
  assert.equal((await store.forDate(monday)).some(({ routineId }) => routineId === existing.id), false);
});

test("deleting a habit removes its definition and every check-in, and leaves other habits alone", async () => {
  const { store, files } = routineFixture();
  await store.add({ ...habit, weekdays: [0, 1] });
  await store.add({ ...timedHabit, weekdays: [0, 1] });
  const checkedAt = "2026-12-08T09:10:00.000Z";
  for (const day of [monday, tuesday]) {
    for (const entry of await store.forDate(day)) await store.setChecked(day, entry, checkedAt);
  }
  const [read] = await store.listHabits(tuesday);
  assert.equal(read.title, "Read");
  await assert.rejects(store.deleteHabit(tuesday, { ...read, title: "Stale" }), /changed while the editor/);

  const broken = { content: "{" };
  files.set("EventZoid Habits/Logs/2026-12-09.json", broken);
  const before = files.get("EventZoid Habits/Logs/2026-12-07.json").content;
  await assert.rejects(store.deleteHabit(tuesday, read));
  assert.equal(files.get("EventZoid Habits/Logs/2026-12-07.json").content, before);
  assert.equal((await store.listHabits(tuesday)).length, 2);
  files.delete("EventZoid Habits/Logs/2026-12-09.json");

  await store.deleteHabit(tuesday, read);
  assert.equal([...files.values()].some(({ content }) => content.includes(read.id)), false);
  for (const day of [monday, tuesday]) {
    assert.deepEqual((await store.forDate(day)).map((entry) => [entry.title, entry.checkedAt]),
      [["Stretch", checkedAt], ["Stretch", checkedAt]]);
  }
});

test("legacy medication entries and logs stay in storage and are excluded from habit views", async () => {
  const { store, files } = routineFixture();
  const legacy = { id: "legacy", kind: "medication", title: "Legacy", schedules: [
    { effectiveFrom: monday, weekdays: [0], slots: [{ id: "dose", time: "08:00" }] },
  ] };
  const checkedAt = "2026-12-07T08:00:00.000Z";
  const definitions = { content: JSON.stringify({ version: 1, routines: [legacy] }) };
  const log = { content: JSON.stringify({ version: 1, date: monday, checkIns: [{ routineId: "legacy", slotId: "dose", checkedAt }] }) };
  const originalLog = log.content;
  files.set("EventZoid Habits/routines.json", definitions);
  files.set("EventZoid Habits/Logs/2026-12-07.json", log);
  assert.deepEqual(await store.forDate(monday), []);
  assert.throws(() => store.add({ ...habit, kind: "medication" }), /habit/);
  await store.add(habit);
  assert.deepEqual((await store.listHabits(monday)).map(({ title }) => title), ["Read"]);
  const [existing] = await store.listHabits(monday);
  await store.editHabit(monday, existing, editInputs(existing, { label: "Learning" }));
  assert.deepEqual(JSON.parse(definitions.content).routines[0], legacy);
  assert.equal(log.content, originalLog);
});

test("check-ins store the click time for the selected date, clear independently, and take a fresh timestamp", async () => {
  const { store, files } = routineFixture();
  await store.add(timedHabit);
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

test("removing the legacy Day Base preserves journal text, line endings, and fenced examples", () => {
  const { stripDayBaseEmbed } = require("../src/journal");
  const embed = "![[EventZoid Days/Day items.base]]";
  const raw = `---\r\neventzoid-date: 2026-12-07\r\n---\r\n\r\nBefore\r\n\r\n${embed}\r\n\r\nAfter\r\n`;
  assert.equal(stripDayBaseEmbed(raw), raw.replace(`${embed}\r\n`, ""));
  const fenced = `\x60\x60\x60md\n${embed}\n\x60\x60\x60\n`;
  assert.equal(stripDayBaseEmbed(fenced), fenced);
});

test("weekly tasks and habit slots agree across Sunday and Monday, with independent check-ins", async () => {
  const { store } = routineFixture();
  const sunday = "2026-12-13";
  await store.add({ ...timedHabit, weekdays: [6], description: "Start slowly" });
  const series = { start: monday, repeat: { type: "weekly", weekdays: [0] }, exceptions: {} };
  assert.equal(calendar.nextDue(series, []).date, sunday);
  const [am, pm] = await store.forDate(sunday);
  assert.equal(am.description, "Start slowly");
  assert.equal((await store.forDate(monday)).length, 0);
  await store.setChecked(sunday, pm, "2026-12-13T20:01:00Z");
  await store.setChecked(sunday, pm, "2026-12-13T20:02:00Z");
  const [early, late] = await store.forDate(sunday);
  assert.equal(early.checkedAt, null);
  assert.equal(late.checkedAt, "2026-12-13T20:01:00Z");
  const [saved] = await store.listHabits(sunday);
  await store.editHabit(sunday, saved, editInputs(saved, { description: "Start very slowly" }));
  assert.equal((await store.forDate(sunday))[1].description, "Start very slowly");
});

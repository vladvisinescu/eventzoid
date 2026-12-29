// SPDX-License-Identifier: MPL-2.0
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { civilDate, dateKey, minutesOfDay, scheduledOn, recordCheckIn } = typeof calendar === "undefined" ? require("./calendar") : calendar;

const HABITS_FOLDER = "EventZoid Habits";
const ROUTINES_PATH = HABITS_FOLDER + "/routines.json";
const LOGS_FOLDER = HABITS_FOLDER + "/Logs";
const EMPTY_ROUTINES = { version: 1, routines: [] };
const DEFAULT_WINDOWS = [
  { id: "morning", label: "Morning", start: "06:00", end: "12:00" },
  { id: "noon", label: "Noon", start: "12:00", end: "15:00" },
  { id: "evening", label: "Evening", start: "17:00", end: "22:00" },
  { id: "night", label: "Night", start: "22:00", end: "06:00" },
];

function validWindow(value) {
  return Number.isFinite(minutesOfDay(value?.start)) && Number.isFinite(minutesOfDay(value?.end)) && value.start !== value.end;
}

function readWindows(overrides) {
  return DEFAULT_WINDOWS.map((preset) => {
    const change = overrides?.[preset.id];
    return validWindow(change) ? { ...preset, start: change.start, end: change.end } : { ...preset };
  });
}

function windowHours(window) {
  return window.start + "–" + window.end + (window.end < window.start ? " next day" : "");
}

function logPath(day) {
  if (!civilDate(day)) throw new Error("Choose a valid date.");
  return LOGS_FOLDER + "/" + day + ".json";
}

function routineTitle(name) {
  const title = name.trim();
  if (!title) throw new Error("Enter a routine name.");
  return title;
}

function routineWeekdays(weekdays) {
  const days = [...new Set(weekdays)].filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday < 7)
    .sort((a, b) => a - b);
  if (!days.length) throw new Error("Choose at least one day.");
  return days;
}

function habitLabel(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function groupHabitsByLabel(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const label = habitLabel(entry.label);
    const key = label.toLowerCase();
    if (!groups.has(key)) groups.set(key, { label, entries: [] });
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()].sort((a, b) => Number(!a.label) - Number(!b.label) || a.label.localeCompare(b.label));
}

function routineInput({ name, label, description = "", kind = "habit", day, weekdays, slots }) {
  const title = routineTitle(name);
  if (kind !== "habit" || !civilDate(day)) throw new Error("Choose a valid habit start date.");
  return {
    id: randomUUID(), title, kind, description, label: habitLabel(label),
    schedules: [{ effectiveFrom: day, weekdays: routineWeekdays(weekdays), slots: routineSlots(slots) }],
  };
}

function routineSlots(slots) {
  if (!slots.length) throw new Error("Add at least one time slot.");
  const seen = new Set();
  return slots.map(({ id = randomUUID(), time, window }) => {
    if (time === null && !window && slots.length === 1) return { id, time };
    const exact = !window && Number.isFinite(minutesOfDay(time));
    const named = time == null && DEFAULT_WINDOWS.some((preset) => preset.id === window);
    if (!exact && !named) throw new Error("Choose an exact time or a time window for each slot.");
    const key = exact ? time : window;
    if (seen.has(key)) throw new Error("Choose a different time or window for each slot.");
    seen.add(key);
    return exact ? { id, time } : { id, window };
  });
}

function activeSchedule(routine, day) {
  if (routine.endsBefore && day >= routine.endsBefore) return null;
  return routine.schedules.reduce((active, revision) =>
    revision.effectiveFrom <= day && (!active || active.effectiveFrom < revision.effectiveFrom) ? revision : active, null);
}

function editableHabit(routine, day) {
  if (routine?.kind !== "habit") return null;
  const schedule = activeSchedule(routine, day) ?? routine.schedules.reduce((first, revision) =>
    !first || revision.effectiveFrom < first.effectiveFrom ? revision : first, null);
  if (!schedule) return null;
  const effectiveFrom = day < schedule.effectiveFrom ? schedule.effectiveFrom : day;
  if (routine.endsBefore && effectiveFrom >= routine.endsBefore) return null;
  return { schedule, effectiveFrom };
}

function currentHabit(data, day, previous) {
  const routine = data.routines.find(({ id }) => id === previous.id);
  const state = editableHabit(routine, day);
  if (!state) throw new Error("This habit is no longer available.");
  const { schedule, effectiveFrom } = state;
  if ((routine.description ?? "") !== (previous.description ?? "") || routine.title !== previous.title || habitLabel(routine.label) !== previous.label || effectiveFrom !== previous.effectiveFrom ||
    !sameWeekdays(schedule.weekdays, previous.weekdays) || !sameSlots(schedule.slots, previous.slots)) {
    throw new Error("This habit changed while the editor was open. Reopen it to see the current settings.");
  }
  return { routine, schedule, effectiveFrom };
}

function sameWeekdays(a, b) {
  return a.length === b.length && a.every((weekday) => b.includes(weekday));
}

function sameSlots(a, b) {
  return a.length === b.length && a.every((slot, index) => {
    const previous = b[index];
    return slot.id === previous.id && slot.time === previous.time && slot.window === previous.window;
  });
}

function withSchedule(routine, schedule, day, changes) {
  const schedules = routine.schedules.filter(({ effectiveFrom }) => effectiveFrom !== day);
  schedules.push({ ...schedule, ...changes, effectiveFrom: day });
  return { ...routine, schedules };
}

function occurrenceKey(routineId, slotId) {
  return JSON.stringify([routineId, slotId]);
}

function occurrencesForDay(routines, checkIns, day, windows = DEFAULT_WINDOWS) {
  const date = civilDate(day);
  if (!date) return [];
  const timestamps = new Map(checkIns.map(({ routineId, slotId, checkedAt }) =>
    [occurrenceKey(routineId, slotId), checkedAt]));
  return routines.flatMap((routine) => {
    if (routine.kind !== "habit") return [];
    const schedule = activeSchedule(routine, day);
    if (!schedule || !scheduledOn(date, schedule.effectiveFrom, schedule.weekdays.map(day => (day + 1) % 7))) return [];
    return schedule.slots.map(({ id, time, window }) => {
      const key = occurrenceKey(routine.id, id);
      return {
        key, routineId: routine.id, slotId: id, title: routine.title, kind: routine.kind, description: routine.description ?? "",
        label: habitLabel(routine.label), time: time ?? null,
        window: windows.find((preset) => preset.id === window) ?? null,
        checkedAt: timestamps.get(key) ?? null,
      };
    });
  });
}

function routineMinute(entry) {
  const timing = entry.time ?? entry.window?.start;
  return timing == null ? Infinity : minutesOfDay(timing);
}

function parseDocument(raw, base, list) {
  const data = JSON.parse(raw);
  if (data?.version !== base.version || (base.date && data.date !== base.date) || !Array.isArray(data[list])) {
    throw new Error("An EventZoid routine file has an unsupported format.");
  }
  return data;
}

class RoutineStore {
  constructor(vault, ensureFolder) {
    this.vault = vault;
    this.ensureFolder = ensureFolder;
    this.writes = Promise.resolve();
  }

  today() { return dateKey(new Date()); }

  async forDate(day) {
    const [entries] = await this.forDates([day]);
    return entries;
  }

  async forDates(days) {
    await this.writes;
    const today = this.today();
    const paths = days.map(logPath);
    if (days.every(day => day > today)) return days.map(() => []);
    // Keep the calendar's column indexes without reading or projecting future check-ins.
    const [definitions, ...logs] = await Promise.all([
      this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines"),
      ...days.map((day, i) => day > today ? null : this.read(paths[i], { version: 1, date: day, checkIns: [] }, "checkIns")),
    ]);
    const windows = readWindows(definitions.windows);
    return logs.map((log, i) => log ? occurrencesForDay(definitions.routines, log.checkIns, days[i], windows) : []);
  }

  affectsDate(path, day) { return path === ROUTINES_PATH || path === logPath(day); }

  async getWindows() {
    await this.writes;
    const { windows } = await this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines");
    return readWindows(windows);
  }

  async listHabits(day) {
    if (!civilDate(day)) throw new Error("Choose a valid date.");
    await this.writes;
    const { routines } = await this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines");
    return routines.flatMap((routine) => {
      const state = editableHabit(routine, day);
      if (!state) return [];
      const { schedule, effectiveFrom } = state;
      return [{ id: routine.id, title: routine.title, description: routine.description ?? "", label: habitLabel(routine.label),
        weekdays: schedule.weekdays, slots: schedule.slots, effectiveFrom }];
    }).sort((a, b) => a.title.localeCompare(b.title));
  }

  async read(path, base, list) {
    const file = this.vault.getFileByPath(path);
    return file ? parseDocument(await this.vault.read(file), base, list) : base;
  }

  queue(change) {
    const write = this.writes.then(change);
    this.writes = write.catch(() => {});
    return write;
  }

  async update(path, folder, base, list, change, create = true) {
    let file = this.vault.getFileByPath(path);
    if (!file && create) {
      await this.ensureFolder(folder);
      try {
        file = await this.vault.create(path, JSON.stringify(base, null, 2) + "\n");
      } catch (error) {
        file = this.vault.getFileByPath(path);
        if (!file) throw error;
      }
    }
    if (!file) return false;
    await this.vault.process(file, (raw) => {
      const data = parseDocument(raw, base, list);
      return JSON.stringify(change(data), null, 2) + "\n";
    });
    return true;
  }

  add(input) {
    const routine = routineInput(input);
    return this.queue(() => this.update(ROUTINES_PATH, HABITS_FOLDER, EMPTY_ROUTINES,
      "routines", (data) => ({ ...data, routines: [...data.routines, routine] })));
  }

  updateHabit(day, previous, change) {
    if (!civilDate(day)) throw new Error("Choose a valid date.");
    return this.queue(async () => {
      const saved = await this.update(ROUTINES_PATH, HABITS_FOLDER, EMPTY_ROUTINES, "routines", (data) => {
        const { routine, schedule, effectiveFrom } = currentHabit(data, day, previous);
        const next = change(routine, schedule, effectiveFrom);
        return { ...data, routines: data.routines.map((item) => item === routine ? next : item) };
      }, false);
      if (!saved) throw new Error("This habit is no longer available.");
    });
  }

  editHabit(day, previous, { name, label, weekdays, slots, description = previous.description }) {
    const title = routineTitle(name);
    const days = routineWeekdays(weekdays);
    const timings = routineSlots(slots);
    return this.updateHabit(day, previous, (routine, schedule, effectiveFrom) => {
      const edited = { ...routine, title, description, label: habitLabel(label) };
      return sameWeekdays(days, schedule.weekdays) && sameSlots(timings, schedule.slots) ? edited :
        withSchedule(edited, schedule, effectiveFrom, { weekdays: days, slots: timings });
    });
  }

  archiveHabit(day, previous) {
    return this.updateHabit(day, previous, (routine, schedule, effectiveFrom) => {
      if (!routine.schedules.some((revision) => revision.effectiveFrom < effectiveFrom)) {
        throw new Error("This habit has no earlier days to keep. Delete it instead.");
      }
      return { ...routine, endsBefore: effectiveFrom };
    });
  }

  deleteHabit(day, previous) {
    if (!civilDate(day)) throw new Error("Choose a valid date.");
    return this.queue(async () => {
      currentHabit(await this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines"), day, previous);
      // Read every log before changing any, so an unreadable one stops the deletion.
      const logs = [];
      for (const { path } of this.vault.getFiles()) {
        const date = path.startsWith(LOGS_FOLDER + "/") && path.endsWith(".json") ? path.slice(LOGS_FOLDER.length + 1, -5) : "";
        if (!civilDate(date)) continue;
        const base = { version: 1, date, checkIns: [] };
        const { checkIns } = await this.read(path, base, "checkIns");
        if (checkIns.some(({ routineId }) => routineId === previous.id)) logs.push({ path, base });
      }
      for (const { path, base } of logs) {
        await this.update(path, LOGS_FOLDER, base, "checkIns", (data) => ({
          ...data, checkIns: data.checkIns.filter(({ routineId }) => routineId !== previous.id),
        }), false);
      }
      // Remove the definition last. If a log write fails, the habit stays listed and can be deleted again.
      await this.update(ROUTINES_PATH, HABITS_FOLDER, EMPTY_ROUTINES, "routines", (data) => ({
        ...data, routines: data.routines.filter(({ id }) => id !== previous.id),
      }), false);
    });
  }

  setWindows(overrides) {
    const windows = Object.fromEntries(DEFAULT_WINDOWS.map(({ id, label }) => {
      const value = overrides[id];
      if (!validWindow(value)) throw new Error(label + " needs two different times.");
      return [id, { start: value.start, end: value.end }];
    }));
    return this.queue(() => this.update(ROUTINES_PATH, HABITS_FOLDER, EMPTY_ROUTINES,
      "routines", (data) => ({ ...data, windows })));
  }

  setChecked(day, occurrence, checkedAt) {
    const { routineId, slotId } = occurrence;
    if (checkedAt !== null && !Number.isFinite(Date.parse(checkedAt))) throw new Error("Invalid check-in time.");
    const path = logPath(day);
    return this.queue(() => {
      if (day > this.today()) throw new Error("Habits can only be checked off for today or earlier.");
      return this.update(path, LOGS_FOLDER, { version: 1, date: day, checkIns: [] }, "checkIns", (data) => {
        return { ...data, checkIns: recordCheckIn(data.checkIns, { routineId, slotId }, checkedAt) };
      }, checkedAt !== null);
    });
  }
}

module.exports = { RoutineStore, occurrencesForDay, groupHabitsByLabel, routineMinute, windowHours };

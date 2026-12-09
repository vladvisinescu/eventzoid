const { randomUUID } = require("node:crypto");
const { civilDate, minutesOfDay } = typeof calendar === "undefined" ? require("./calendar") : calendar;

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

function routineInput({ name, kind, day, weekdays, slots }) {
  const title = name.trim();
  if (!title) throw new Error("Enter a routine name.");
  if (!["habit", "medication"].includes(kind) || !civilDate(day)) {
    throw new Error("Choose a routine type and a valid start date.");
  }
  const days = [...new Set(weekdays)].filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday < 7)
    .sort((a, b) => a - b);
  if (!days.length) throw new Error("Choose at least one day.");
  return {
    id: randomUUID(), title, kind,
    schedules: [{ effectiveFrom: day, weekdays: days, slots: routineSlots(kind, slots) }],
  };
}

function routineSlots(kind, slots) {
  if (!slots.length) throw new Error("Add at least one time slot.");
  const seen = new Set();
  return slots.map(({ id = randomUUID(), time, window }) => {
    if (time === null && !window && kind === "habit" && slots.length === 1) return { id, time };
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
  return routine.schedules.reduce((active, revision) =>
    revision.effectiveFrom <= day && (!active || active.effectiveFrom < revision.effectiveFrom) ? revision : active, null);
}

function existingTiming(routines, day, { routineId, slotId }) {
  const date = civilDate(day);
  const routine = routines.find(({ id }) => id === routineId);
  const schedule = routine && activeSchedule(routine, day);
  const slot = schedule?.slots.find(({ id }) => id === slotId);
  if (!date || !slot || !schedule.weekdays.includes((date.getDay() + 6) % 7)) {
    throw new Error("This routine slot is no longer scheduled for this date.");
  }
  return { routine, schedule, slot };
}

function occurrenceKey(routineId, slotId) {
  return JSON.stringify([routineId, slotId]);
}

function occurrencesForDay(routines, checkIns, day, windows = DEFAULT_WINDOWS) {
  const date = civilDate(day);
  if (!date) return [];
  const weekday = (date.getDay() + 6) % 7;
  const timestamps = new Map(checkIns.map(({ routineId, slotId, checkedAt }) =>
    [occurrenceKey(routineId, slotId), checkedAt]));
  return routines.flatMap((routine) => {
    const schedule = activeSchedule(routine, day);
    if (!schedule?.weekdays.includes(weekday)) return [];
    return schedule.slots.map(({ id, time, window }) => {
      const key = occurrenceKey(routine.id, id);
      return {
        key, routineId: routine.id, slotId: id, title: routine.title, kind: routine.kind, time: time ?? null,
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

function routineMarkerSpan(entry, { from, to }, duration, continuation = false) {
  const minute = routineMinute(entry);
  const windowEnd = entry.window ? minutesOfDay(entry.window.end) : 0;
  if (continuation) {
    const end = Math.min(to, windowEnd, from + duration);
    return entry.window && windowEnd < minute && end > from ? { routine: entry, start: from, end } : null;
  }
  const visibleEnd = entry.window && windowEnd > minute ? Math.min(to, windowEnd) : to;
  const start = entry.window ? Math.max(from, minute) : minute;
  if (!(start >= from && start < visibleEnd)) return null;
  return { routine: entry, start, end: Math.min(visibleEnd, start + duration) };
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

  async forDate(day) {
    const [entries] = await this.forDates([day]);
    return entries;
  }

  async forDates(days) {
    await this.writes;
    const [definitions, ...logs] = await Promise.all([
      this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines"),
      ...days.map((day) => this.read(logPath(day), { version: 1, date: day, checkIns: [] }, "checkIns")),
    ]);
    const windows = readWindows(definitions.windows);
    return days.map((day, index) => occurrencesForDay(definitions.routines, logs[index].checkIns, day, windows));
  }

  affectsDate(path, day) { return path === ROUTINES_PATH || path === logPath(day); }

  async getWindows() {
    await this.writes;
    const { windows } = await this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines");
    return readWindows(windows);
  }

  async getTiming(day, occurrence) {
    await this.writes;
    const { routines, windows } = await this.read(ROUTINES_PATH, EMPTY_ROUTINES, "routines");
    const { routine, schedule, slot } = existingTiming(routines, day, occurrence);
    return {
      title: routine.title, slot, windows: readWindows(windows),
      allowsUntimed: routine.kind === "habit" && schedule.slots.length === 1,
    };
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

  setTiming(day, occurrence, previous, timing) {
    return this.queue(async () => {
      const saved = await this.update(ROUTINES_PATH, HABITS_FOLDER, EMPTY_ROUTINES, "routines", (data) => {
        const { routine, schedule, slot } = existingTiming(data.routines, day, occurrence);
        if (slot.time !== previous.time || slot.window !== previous.window) {
          throw new Error("This slot changed while the editor was open. Reopen it to see the current timing.");
        }
        if (slot.time === timing.time && slot.window === timing.window) return data;
        const slots = routineSlots(routine.kind, schedule.slots.map((item) =>
          item.id === slot.id ? { ...timing, id: slot.id } : item));
        const schedules = routine.schedules.filter(({ effectiveFrom }) => effectiveFrom !== day);
        schedules.push({ ...schedule, effectiveFrom: day, slots });
        const routines = data.routines.map((item) => item.id === routine.id ? { ...item, schedules } : item);
        return { ...data, routines };
      }, false);
      if (!saved) throw new Error("This routine is no longer available.");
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
    return this.queue(() => this.update(path, LOGS_FOLDER, { version: 1, date: day, checkIns: [] }, "checkIns", (data) => {
      const next = data.checkIns.filter((entry) => entry.routineId !== routineId || entry.slotId !== slotId);
      if (checkedAt !== null) next.push({ routineId, slotId, checkedAt });
      return { ...data, checkIns: next };
    }, checkedAt !== null));
  }
}

module.exports = { RoutineStore, occurrencesForDay, routineMinute, routineMarkerSpan, windowHours };

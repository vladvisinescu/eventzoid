const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DEFAULTS = { days: [0, 1, 2, 3, 4], start: "09:00", end: "17:00" };
const MINUTES_PER_DAY = 24 * 60;
function minutesOfDay(time, isEnd = false) {
  if (isEnd && time === "24:00") return MINUTES_PER_DAY;
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function readSchedule(value) {
  const validTimes = minutesOfDay(value?.start) < minutesOfDay(value?.end, true);
  return {
    days: Array.isArray(value?.days)
      ? DAYS.map((_, index) => index).filter((index) => value.days.includes(index))
      : [...DEFAULTS.days],
    start: validTimes ? value.start : DEFAULTS.start,
    end: validTimes ? value.end : DEFAULTS.end,
  };
}

function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count, 12);
}

function mondayOf(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}


function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function clockMinutes(date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function clock(ms) {
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

function isoWeek(monday) {
  const thursday = addDays(monday, 3);
  const day = Date.UTC(thursday.getFullYear(), thursday.getMonth(), thursday.getDate());
  const first = Date.UTC(thursday.getFullYear(), 0, 1);
  return Math.floor((day - first) / (7 * 86400000)) + 1;
}

function civilDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const local = new Date(year, month - 1, day, 12);
  return dateKey(local) === value ? local : null;
}

function dateAndTime(value) {
  if (typeof value !== "string") return NaN;
  const [day, time, extra] = value.split("T");
  const date = civilDate(day);
  const minute = minutesOfDay(time);
  if (!date || !Number.isFinite(minute) || extra !== undefined) return NaN;
  date.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
  return clock(date.getTime()) === time ? date.getTime() : NaN;
}

function spanForDay(event, date) {
  const dayStart = startOfDay(date).getTime();
  const dayEnd = startOfDay(addDays(date, 1)).getTime();
  if (event.endMs <= dayStart || event.startMs >= dayEnd) return null;
  const start = event.startMs <= dayStart ? 0 : clockMinutes(new Date(event.startMs));
  const end = event.endMs >= dayEnd ? MINUTES_PER_DAY : clockMinutes(new Date(event.endMs));
  // A repeated clock hour on the autumn transition can make the wall-clock end
  // precede the start. Give that card its elapsed duration within the day.
  return { event, start, end: end > start ? end : Math.min(MINUTES_PER_DAY, start + (event.endMs - event.startMs) / 60000) };
}

function placeTimed(spans) {
  const sorted = spans.sort((a, b) => a.start - b.start || b.end - a.end);
  let group = [];
  let laneEnds = [];
  let groupEnd = 0;
  for (const span of sorted) {
    if (span.start >= groupEnd && group.length) {
      for (const item of group) item.lanes = laneEnds.length;
      group = [];
      laneEnds = [];
    }
    const available = laneEnds.findIndex((end) => end <= span.start);
    span.lane = available < 0 ? laneEnds.length : available;
    laneEnds[span.lane] = span.end;
    groupEnd = Math.max(...laneEnds);
    group.push(span);
  }
  for (const item of group) item.lanes = laneEnds.length;
  return sorted;
}

function placeAllDay(events, days) {
  const spans = events.filter((event) => event.allDay).flatMap((event) => {
    const start = event.start;
    const end = dateKey(new Date(event.endMs));
    const first = days.findIndex((day) => day >= start && day < end);
    if (first < 0) return [];
    const after = days.findIndex((day) => day >= end);
    return [{ event, first, after: after < 0 ? days.length : after }];
  }).sort((a, b) => a.first - b.first || (b.after - b.first) - (a.after - a.first));
  const laneEnds = [];
  for (const span of spans) {
    const available = laneEnds.findIndex((end) => end <= span.first);
    span.lane = available < 0 ? laneEnds.length : available;
    laneEnds[span.lane] = span.after;
  }
  return spans;
}

const MILLISECONDS_PER_NOMINAL_DAY = 86400000;

function civilIndex(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MILLISECONDS_PER_NOMINAL_DAY;
}

function readShadowFields(input) {
  if (!input || typeof input.title !== "string" || !input.title.trim()) return null;
  const { start, end } = input;
  const allDay = input.allDay === true;
  const startDate = allDay ? civilDate(start) : null;
  const endDate = allDay ? civilDate(end) : null;
  if (allDay && (!startDate || !endDate)) return null;
  const startMs = allDay ? startOfDay(startDate).getTime() : dateAndTime(start);
  const endMs = allDay ? startOfDay(addDays(endDate, 1)).getTime() : dateAndTime(end);
  if (!(startMs < endMs)) return null;
  return {
    title: input.title.trim(), start, end, allDay, startMs, endMs,
    location: typeof input.location === "string" ? input.location.trim() : "",
    description: typeof input.description === "string" ? input.description.trim() : "",
  };
}

function shadowFields(event) {
  const { title, start, end, allDay, location, description } = event;
  return { title, start, end, allDay, location, description };
}

function readRepeat(input, event) {
  const type = input?.type;
  if (type !== "daily" && type !== "weekly") return { type: "none", weekdays: [], until: "" };
  const anchor = event.start.slice(0, 10);
  const until = input.until || "";
  if (until && (!civilDate(until) || until < anchor)) return null;
  const weekdays = type === "weekly" && Array.isArray(input.weekdays)
    ? [...new Set(input.weekdays)].filter((day) => Number.isInteger(day) && day >= 0 && day < 7)
    : [];
  if (type === "weekly" && !weekdays.length) return null;
  return { type, weekdays, until };
}

function shadowRecord(input) {
  if (!input || typeof input.id !== "string") return null;
  const event = readShadowFields(input);
  if (!event) return null;
  const repeat = readRepeat(input.repeat, event);
  if (!repeat) return null;
  const exceptions = {};
  for (const [key, value] of Object.entries(input.exceptions ?? {})) {
    if (!civilDate(key)) continue;
    if (value === null) exceptions[key] = null;
    else {
      const occurrence = readShadowFields(value);
      if (occurrence) exceptions[key] = shadowFields(occurrence);
    }
  }
  return { id: input.id, ...shadowFields(event), repeat, exceptions };
}

function matchesRepeat(record, date) {
  const key = dateKey(date);
  if (key < record.start.slice(0, 10) || (record.repeat.until && key > record.repeat.until)) return false;
  return record.repeat.type === "daily" || record.repeat.weekdays.includes(date.getDay());
}

function fieldsOnDate(record, date, daysLong) {
  const start = dateKey(date) + record.start.slice(10);
  const end = dateKey(addDays(date, daysLong)) + record.end.slice(10);
  return readShadowFields({ ...record, start, end });
}

function visibleShadows(records, first, lastExclusive) {
  const from = startOfDay(first).getTime();
  const to = startOfDay(lastExclusive).getTime();
  const events = [];
  for (const record of records) {
    const firstOccurrence = readShadowFields(record);
    if (!firstOccurrence) continue;
    const series = record.repeat.type !== "none";
    const include = (event, occurrence) => {
      if (!event || event.startMs >= to || event.endMs <= from) return;
      events.push({ ...event, key: record.id + "/" + occurrence, shadowId: record.id,
        occurrence, series, source: "shadow", calendar: "Shadow event" });
    };
    if (!series) {
      include(firstOccurrence, firstOccurrence.start.slice(0, 10));
      continue;
    }

    const anchor = civilDate(record.start.slice(0, 10));
    const daysLong = civilIndex(civilDate(record.end.slice(0, 10))) - civilIndex(anchor);
    const earliest = addDays(first, -daysLong);
    let date = anchor > earliest ? anchor : earliest;
    for (; date < lastExclusive; date = addDays(date, 1)) {
      const key = dateKey(date);
      if (!matchesRepeat(record, date) || Object.hasOwn(record.exceptions, key)) continue;
      include(fieldsOnDate(record, date, daysLong), key);
    }

    // A changed occurrence can move into view from a different week.
    for (const [key, exception] of Object.entries(record.exceptions)) {
      if (exception !== null && matchesRepeat(record, civilDate(key))) include(readShadowFields(exception), key);
    }
  }
  return events;
}

function normalizeGoogleEvent(event, calendar) {
  if (!event?.id || event.status === "cancelled") return null;
  if (event.attendees?.some((person) => person.self && person.responseStatus === "declined")) return null;
  const allDay = Boolean(event.start?.date);
  const first = allDay ? civilDate(event.start.date) : null;
  const after = allDay ? civilDate(event.end?.date) : null;
  if (allDay && (!first || !after)) return null;
  const startMs = allDay ? startOfDay(first).getTime() : Date.parse(event.start?.dateTime);
  const endMs = allDay ? startOfDay(after).getTime() : Date.parse(event.end?.dateTime);
  if (!(startMs < endMs)) return null;
  const calendarName = calendar.summaryOverride || calendar.summary || "Google Calendar";
  const color = /^#[0-9a-f]{6}$/i.test(calendar.backgroundColor) ? calendar.backgroundColor : null;
  const meeting = event.hangoutLink || event.conferenceData?.entryPoints?.find((point) => point.entryPointType === "video")?.uri;
  return {
    key: JSON.stringify([calendar.id, event.id]),
    source: "google", title: event.summary || "Busy", allDay, startMs, endMs,
    start: allDay ? event.start.date : event.start.dateTime,
    end: allDay ? dateKey(addDays(after, -1)) : event.end.dateTime,
    calendar: calendarName, color, location: event.location || "", description: event.description || "", meeting,
  };
}

module.exports = {
  DAYS, MINUTES_PER_DAY, readSchedule, minutesOfDay, addDays, mondayOf, sameDay, dateKey,
  startOfDay, clockMinutes, clock, isoWeek, civilDate, spanForDay, placeTimed, placeAllDay,
  readShadowFields, readRepeat, shadowRecord, shadowFields, visibleShadows, normalizeGoogleEvent,
};

// SPDX-License-Identifier: MPL-2.0
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const EVENT_DURATIONS = [15, 30, 60];
const DEFAULTS = { days: [0, 1, 2, 3, 4], start: "09:00", end: "17:00" };
const DEFAULT_VISIBLE = { mode: "full", start: "08:00", end: "20:00" };
const MINUTES_PER_DAY = 24 * 60;
function minutesOfDay(time, isEnd = false) {
  if (isEnd && time === "24:00") return MINUTES_PER_DAY;
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function readSchedule(value) {
  const validTimes = minutesOfDay(value?.start) < minutesOfDay(value?.end, true);
  const visible = value?.visible;
  const customTimes = minutesOfDay(visible?.start) < minutesOfDay(visible?.end, true);
  return {
    days: Array.isArray(value?.days)
      ? DAYS.map((_, index) => index).filter((index) => value.days.includes(index))
      : [...DEFAULTS.days],
    start: validTimes ? value.start : DEFAULTS.start,
    end: validTimes ? value.end : DEFAULTS.end,
    defaultEventDuration: EVENT_DURATIONS.includes(value?.defaultEventDuration) ? value.defaultEventDuration : 30,
    weekendDay: value?.weekendDay === "Sunday" ? "Sunday" : "Saturday",
    visible: {
      mode: ["full", "work", "custom"].includes(visible?.mode) ? visible.mode : DEFAULT_VISIBLE.mode,
      start: customTimes ? visible.start : DEFAULT_VISIBLE.start,
      end: customTimes ? visible.end : DEFAULT_VISIBLE.end,
    },
  };
}

function visibleTimeRange(schedule) {
  const { visible } = schedule;
  if (visible.mode === "full") return { from: 0, to: MINUTES_PER_DAY };
  const hours = visible.mode === "work" ? schedule : visible;
  return { from: minutesOfDay(hours.start), to: minutesOfDay(hours.end, true) };
}

function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count, 12);
}

function mondayOf(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function weekendDate(today, weekendDay) {
  const target = weekendDay === "Sunday" ? 0 : 6;
  return addDays(today, (target - today.getDay() + 7) % 7);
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

function timeLabel(minute) {
  return [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function clock(ms) {
  const date = new Date(ms);
  return timeLabel(date.getHours() * 60 + date.getMinutes());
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

function spanForDay(event, date, { from = 0, to = MINUTES_PER_DAY } = {}) {
  const dayStart = startOfDay(date).getTime();
  const dayEnd = startOfDay(addDays(date, 1)).getTime();
  if (event.endMs <= dayStart || event.startMs >= dayEnd) return null;
  const start = event.startMs <= dayStart ? 0 : clockMinutes(new Date(event.startMs));
  const wallEnd = event.endMs >= dayEnd ? MINUTES_PER_DAY : clockMinutes(new Date(event.endMs));
  // A repeated clock hour on the autumn transition can make the wall-clock end
  // precede the start. Give that card its elapsed duration within the day.
  const end = wallEnd > start ? wallEnd : start + (event.endMs - event.startMs) / 60000;
  const visibleStart = Math.max(start, from);
  const visibleEnd = Math.min(end, to);
  return visibleStart < visibleEnd ? { event, start: visibleStart, end: visibleEnd } : null;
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

function placeWeekEvents(spans, minuteHeight) {
  const placed = placeTimed(spans);
  return placed.map((span) => {
    const { start, end, lane, lanes } = span;
    // Each face extends half a lane into its neighbor's lane.
    const step = 100 / (lanes + 0.5);
    const labelEnd = Math.min(end, start + 25 / minuteHeight);
    const labelOverlapped = lane < lanes - 1 && placed.some((other) =>
      other.lane === lane + 1 && other.start < labelEnd && other.end > start);
    return { ...span, left: lane * step, width: 1.5 * step, labelOverlapped };
  });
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

// The date on which a card is grabbed is not necessarily the event's start date.
function moveEventToDay(event, sourceDay, targetDay, targetMinute = null) {
  const source = civilDate(sourceDay);
  const target = civilDate(targetDay);
  if (!source || !target || !Number.isFinite(event.startMs) || !(event.endMs > event.startMs)) return null;
  const delta = civilIndex(target) - civilIndex(source);
  if (event.allDay) {
    const first = civilDate(event.start);
    const last = civilDate(event.end);
    if (!first || !last) return null;
    return readShadowFields({ ...event, start: dateKey(addDays(first, delta)), end: dateKey(addDays(last, delta)) });
  }
  const oldStart = new Date(event.startMs);
  const newDay = dateKey(addDays(oldStart, delta));
  const minute = targetMinute ?? oldStart.getHours() * 60 + oldStart.getMinutes();
  if (!Number.isInteger(minute) || minute < 0 || minute >= MINUTES_PER_DAY) return null;
  if (delta === 0 && minute === oldStart.getHours() * 60 + oldStart.getMinutes()) return event;
  const start = newDay + "T" + timeLabel(minute);
  const startMs = dateAndTime(start);
  if (!Number.isFinite(startMs)) return null;
  const endMs = startMs + event.endMs - event.startMs;
  const end = dateKey(new Date(endMs)) + "T" + clock(endMs);
  if (event.source === "shadow") {
    const next = readShadowFields({ ...event, start, end });
    // Shadow events store wall-clock strings; an ambiguous autumn end time could
    // reopen on the other side of the folded hour and silently change duration.
    return next?.endMs === endMs ? next : null;
  }
  return { ...event, start, end, startMs, endMs };
}

const RESIZE_STEP = 15;

function resizeTimedEvent(event, boundary, deltaMinutes) {
  if (event.allDay || !["start", "end"].includes(boundary) || !Number.isFinite(deltaMinutes)) return null;
  const key = boundary + "Ms";
  const old = new Date(event[key]);
  const minute = Math.round((clockMinutes(old) + deltaMinutes) / RESIZE_STEP) * RESIZE_STEP;
  const day = dateKey(addDays(old, Math.floor(minute / MINUTES_PER_DAY)));
  const wall = day + "T" + timeLabel(((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY);
  const next = dateAndTime(wall);
  if (!Number.isFinite(next)) return null;
  const fields = { ...event, [key]: next, [boundary]: wall };
  if (fields.endMs - fields.startMs < RESIZE_STEP * 60000) return null;
  if (event.source === "shadow") {
    const saved = readShadowFields(fields);
    if (!saved) return null;
    return { ...fields, ...saved };
  }
  return fields;
}

function masterTimeShift(masterField, before, after, allDay) {
  const difference = civilIndex(civilDate(after.slice(0, 10))) - civilIndex(civilDate(before.slice(0, 10)));
  const day = dateKey(addDays(civilDate(masterField.slice(0, 10)), difference));
  return allDay ? day : day + after.slice(10);
}

function shiftShadowSeries(series, event, next) {
  const record = shadowRecord(series);
  if (!record || record.repeat.type === "none" || !event.series || record.allDay !== next.allDay) return null;
  if (Object.keys(record.exceptions).length) return null;
  const localClock = (ms) => dateKey(new Date(ms)) + "T" + clock(ms);
  const chosenStart = event.allDay ? event.start : localClock(event.startMs);
  const chosenEnd = event.allDay ? event.end : localClock(event.endMs);
  const movedStart = next.allDay ? next.start : localClock(next.startMs);
  const movedEnd = next.allDay ? next.end : localClock(next.endMs);
  const start = masterTimeShift(record.start, chosenStart, movedStart, record.allDay);
  const end = masterTimeShift(record.end, chosenEnd, movedEnd, record.allDay);
  const shift = civilIndex(civilDate(start.slice(0, 10))) - civilIndex(civilDate(record.start.slice(0, 10)));
  const fields = readShadowFields({ ...record, start, end });
  if (!fields) return null;
  const { type, weekdays, until } = record.repeat;
  const repeat = readRepeat({
    type, weekdays: weekdays.map((day) => ((day + shift) % 7 + 7) % 7),
    until: until ? dateKey(addDays(civilDate(until), shift)) : "",
  }, fields);
  return repeat ? { fields, repeat, anchorsChange: start !== record.start } : null;
}

function googleSeriesRule(lines, weekdayShift = 0) {
  if (lines?.length !== 1 || typeof lines[0] !== "string" || !lines[0].startsWith("RRULE:")) return null;
  const pairs = lines[0].slice(6).split(";").map((part) => part.split("="));
  if (pairs.some((pair) => pair.length !== 2)) return null;
  const values = Object.fromEntries(pairs);
  if (Object.keys(values).length !== pairs.length || Object.keys(values).some((key) => !["FREQ", "INTERVAL", "COUNT", "BYDAY", "WKST"].includes(key))) return null;
  if (!["DAILY", "WEEKLY"].includes(values.FREQ)
    || (values.INTERVAL && !/^[1-9]\d{0,3}$/.test(values.INTERVAL))
    || (values.COUNT && !/^[1-9]\d{0,5}$/.test(values.COUNT))) return null;
  const days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  if (values.WKST && !days.includes(values.WKST)) return null;
  if (values.BYDAY) {
    const listed = values.BYDAY.split(",");
    if (values.FREQ !== "WEEKLY" || listed.some((day) => !days.includes(day))) return null;
    // Moving a multi-day or multi-week pattern across its week boundary can
    // change the recurrence phase. Only move a single weekly weekday.
    if (weekdayShift % 7 && (listed.length !== 1 || Number(values.INTERVAL ?? 1) !== 1)) return null;
    values.BYDAY = listed.map((day) => days[((days.indexOf(day) + weekdayShift) % 7 + 7) % 7]).join(",");
  } else if (values.FREQ === "WEEKLY" && weekdayShift % 7 && Number(values.INTERVAL ?? 1) !== 1) return null;
  return ["RRULE:" + pairs.map(([key]) => key + "=" + values[key]).join(";")];
}

function googleEventTimes(event, timeZone) {
  return {
    start: event.allDay ? { date: event.start } : { dateTime: new Date(event.startMs).toISOString(), timeZone: event.startZone || timeZone },
    end: event.allDay ? { date: dateKey(addDays(civilDate(event.end), 1)) }
      : { dateTime: new Date(event.endMs).toISOString(), timeZone: event.endZone || timeZone },
  };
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
  const { start, end } = input;
  const allDay = input.allDay === true;
  const syntax = allDay ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (typeof input.title !== "string" || !input.title.trim() || typeof start !== "string" || typeof end !== "string" ||
    !syntax.test(start) || !syntax.test(end) || (allDay ? start > end : start >= end)) return null;
  const repeat = readRepeat(input.repeat, input);
  if (!repeat) return null;
  return { ...shadowFields(input), id: input.id, allDay, repeat, exceptions: input.exceptions ?? {} };
}

// Weekday numbers here always follow Date.getDay(). Callers translate their
// display order at the boundary. All comparisons use local civil dates.
function scheduledOn(date, start, weekdays, until = "") {
  const key = dateKey(date);
  return key >= start && (!until || key <= until) && (!weekdays || weekdays.includes(date.getDay()));
}

// A history may be scoped to a day (habit log) or a series (task metadata).
// Match all dimensions supplied by the caller, preserving unrelated entries.
function recordCheckIn(history, identity, checkedAt) {
  const match = item => Object.keys(identity).every(key => item[key] === identity[key]);
  if (checkedAt == null) return history.filter(item => !match(item));
  if (!Number.isFinite(Date.parse(checkedAt))) throw new Error("Invalid check-in time.");
  return history.some(match) ? history : [...history, { ...identity, checkedAt }];
}

function nextDue(record, history) {
  const completed = new Set(history.map(item => item.day));
  const { exceptions = {}, repeat } = record;
  // Each skipped, moved or completed date can consume at most one weekly match.
  const limit = 7 * (1 + completed.size + Object.keys(exceptions).length);
  let date = civilDate(record.start.slice(0, 10));
  let next = null;
  for (const [day, moved] of Object.entries(exceptions)) {
    const original = civilDate(day);
    if (!original || !moved || completed.has(day) || !matchesRepeat(record, original) || !readShadowFields(moved)) continue;
    const when = moved.start.slice(0, 10);
    if (!next || when < next.date) next = { day, date: when };
  }
  for (let i = 0; i < limit; i++, date = addDays(date, 1)) {
    const day = dateKey(date);
    if (repeat.until && day > repeat.until) break;
    if (completed.has(day) || Object.hasOwn(exceptions, day) || !matchesRepeat(record, date)) continue;
    return next && next.date <= day ? next : { day, date: day };
  }
  return next;
}

function matchesRepeat(record, date) {
  return scheduledOn(date, record.start.slice(0, 10),
    record.repeat.type === "daily" ? null : record.repeat.weekdays, record.repeat.until);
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
  for (const input of records) {
    const record = shadowRecord(input);
    if (!record) continue;
    const series = record.repeat.type !== "none";
    const rootNoteKey = JSON.stringify(["shadow", record.id]);
    const include = (event, occurrence) => {
      if (!event || event.startMs >= to || event.endMs <= from) return;
      events.push({ ...event, key: record.id + "/" + occurrence, shadowId: record.id,
        occurrence, series, source: "shadow", calendar: "Shadow event",
        noteKey: series ? JSON.stringify(["shadow", record.id, occurrence]) : rootNoteKey,
        seriesNoteKey: series ? rootNoteKey : null });
    };
    if (!series) {
      include(readShadowFields(record), record.start.slice(0, 10));
      continue;
    }

    const anchor = civilDate(record.start.slice(0, 10));
    const end = civilDate(record.end.slice(0, 10));
    if (!anchor || !end) continue;
    const daysLong = civilIndex(end) - civilIndex(anchor);
    const earliest = addDays(first, -daysLong);
    let date = anchor > earliest ? anchor : earliest;
    for (; date < lastExclusive; date = addDays(date, 1)) {
      const key = dateKey(date);
      if (!matchesRepeat(record, date) || Object.hasOwn(record.exceptions, key)) continue;
      include(fieldsOnDate(record, date, daysLong), key);
    }

    // A changed occurrence can move into view from a different week.
    for (const [key, exception] of Object.entries(record.exceptions)) {
      const originalDate = civilDate(key);
      if (exception !== null && originalDate && matchesRepeat(record, originalDate)) include(readShadowFields(exception), key);
    }
  }
  return events;
}

function latestOverdueTask(record, today) {
  const boundary = startOfDay(today).getTime();
  const first = civilDate(record.start.slice(0, 10));
  if (!first) return null;
  if (record.repeat?.type !== "daily" && record.repeat?.type !== "weekly") {
    if (first >= today) return null;
    return visibleShadows([record], first, today).find(({ endMs }) => endMs <= boundary) ?? null;
  }

  const end = civilDate(record.end.slice(0, 10));
  if (!end) return null;
  const until = civilDate(record.repeat.until);
  const last = addDays(today, -(civilIndex(end) - civilIndex(first)));
  const through = until && until < last ? until : last;
  const exceptions = Object.entries(record.exceptions ?? {});
  // A weekly series has at least one regular slot every seven days. Search
  // enough slots to skip every override, then compare any moved occurrences.
  const lookback = addDays(through, -7 * (exceptions.length + 1));
  let latest = null;
  if (through >= first) {
    for (const event of visibleShadows([record], first > lookback ? first : lookback, addDays(through, 1))) {
      if (event.endMs <= boundary && (!latest || event.endMs > latest.endMs)) latest = event;
    }
  }
  let moved;
  for (const [occurrence, fields] of exceptions) {
    const original = civilDate(occurrence);
    if (!original || !matchesRepeat(record, original)) continue;
    const event = readShadowFields(fields);
    if (event && event.endMs <= boundary && event.endMs > (moved?.endMs ?? latest?.endMs ?? -Infinity)) {
      moved = { occurrence, startMs: event.startMs, endMs: event.endMs };
    }
  }
  if (moved) {
    const date = startOfDay(new Date(moved.startMs));
    return visibleShadows([record], date, addDays(date, 1)).find(({ occurrence }) => occurrence === moved.occurrence) ?? latest;
  }
  return latest;
}

function googleCalendarDisplay(calendar) {
  return {
    label: calendar.summaryOverride || calendar.summary || "Google Calendar",
    color: /^#[0-9a-f]{6}$/i.test(calendar.backgroundColor) ? calendar.backgroundColor : null,
  };
}

function googleEventResource(event, repeat, timeZone) {
  const { title, allDay, start, location, description } = event;
  const resource = {
    summary: title,
    ...googleEventTimes(event, timeZone),
    ...(location && { location }),
    ...(description && { description }),
  };
  if (repeat.type === "none") return resource;

  const anchor = start.slice(0, 10);
  const until = repeat.until ? civilDate(repeat.until) : null;
  if (repeat.until && (!until || repeat.until < anchor)) {
    throw new Error("Choose a repeat end date on or after the start.");
  }
  const frequencies = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" };
  const rule = ["FREQ=" + frequencies[repeat.type]];
  if (repeat.type === "weekly") {
    const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    if (!repeat.weekdays.includes(civilDate(anchor).getDay())) {
      throw new Error("Include the start date’s weekday in the weekly repeat.");
    }
    rule.push("BYDAY=" + repeat.weekdays.map((day) => weekdays[day]).join(","));
  }
  if (until) {
    const lastSecond = startOfDay(addDays(until, 1)).getTime() - 1000;
    const endOfRepeat = allDay ? repeat.until.replaceAll("-", "")
      : new Date(lastSecond).toISOString().replace(/[-:]|\.000/g, "");
    rule.push("UNTIL=" + endOfRepeat);
  }
  resource.recurrence = ["RRULE:" + rule.join(";")];
  return resource;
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
  const { label, color } = googleCalendarDisplay(calendar);
  const meeting = event.hangoutLink || event.conferenceData?.entryPoints?.find((point) => point.entryPointType === "video")?.uri;
  const seriesId = event.recurringEventId;
  const originalStart = Date.parse(event.originalStartTime?.dateTime);
  const occurrence = event.originalStartTime?.date ?? (Number.isFinite(originalStart) ? originalStart : event.id);
  const rootNoteKey = JSON.stringify(["google", calendar.id, seriesId || event.id]);
  const googleLink = typeof event.htmlLink === "string"
    && /^https:\/\/(?:calendar\.google\.com\/|www\.google\.com\/calendar\/)/i.test(event.htmlLink) ? event.htmlLink : null;
  return {
    key: JSON.stringify([calendar.id, event.id]),
    noteKey: seriesId ? JSON.stringify(["google", calendar.id, seriesId, occurrence]) : rootNoteKey,
    seriesNoteKey: seriesId ? rootNoteKey : null,
    eventId: event.id, calendarId: calendar.id, etag: event.etag, series: Boolean(seriesId),
    seriesId, occurrence,
    calendarWritable: ["owner", "writer", "writerWithoutPrivateAccess"].includes(calendar.accessRole),
    timeWritable: (event.eventType ?? "default") === "default"
      && event.organizer?.self === true && event.locked !== true && event.endTimeUnspecified !== true,
    source: "google", title: event.summary || "Busy", allDay, startMs, endMs,
    start: allDay ? event.start.date : event.start.dateTime,
    end: allDay ? dateKey(addDays(after, -1)) : event.end.dateTime,
    startZone: event.start?.timeZone, endZone: event.end?.timeZone,
    calendar: label, color, location: event.location || "", description: event.description || "", meeting, googleLink,
  };
}

module.exports = {
  scheduledOn, recordCheckIn, nextDue, matchesRepeat,
  DAYS, EVENT_DURATIONS, MINUTES_PER_DAY, readSchedule, visibleTimeRange, minutesOfDay, addDays, mondayOf, weekendDate, sameDay, dateKey,
  startOfDay, clockMinutes, clock, timeLabel, isoWeek, civilDate, dateAndTime, spanForDay, placeTimed, placeWeekEvents, placeAllDay,
  readShadowFields, readRepeat, shadowRecord, shadowFields, visibleShadows, latestOverdueTask, googleCalendarDisplay, googleEventResource, normalizeGoogleEvent,
  moveEventToDay, googleEventTimes, resizeTimedEvent, shiftShadowSeries, googleSeriesRule, civilIndex,
};

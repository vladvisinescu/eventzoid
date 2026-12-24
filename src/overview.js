// SPDX-License-Identifier: MPL-2.0
const { startOfDay, addDays } = typeof calendar === "undefined" ? require("./calendar") : calendar;

function duration(minutes) {
  const value = Math.max(0, Math.round(minutes));
  return [value >= 60 && Math.floor(value / 60) + "h", (value % 60 || !value) && value % 60 + "m"].filter(Boolean).join(" ");
}

function schedule(events, day, now = Date.now()) {
  const first = startOfDay(day).getTime(), after = startOfDay(addDays(day, 1)).getTime();
  const items = events.filter(event => !event.allDay && !event.taskCancelled && !event.isReschedulePreview &&
    event.startMs < after && event.endMs > first).sort((a,b) => a.startMs - b.startMs || a.endMs - b.endMs);
  // Merge overlapping meetings and timed tasks before measuring load or free time.
  const blocks = [];
  for (const { startMs, endMs } of items) {
    const start = Math.max(first, startMs), end = Math.min(after, endMs);
    const prev = blocks.at(-1);
    if (prev && prev.end >= start) prev.end = Math.max(prev.end, end);
    else blocks.push({ start, end });
  }
  const minutes = blocks.reduce((sum,b) => sum + b.end - b.start, 0) / 60000;
  const gaps = blocks.slice(1).map((b,i) => ({ start: blocks[i].end, end: b.start, minutes: (b.start - blocks[i].end) / 60000 }));
  const upcoming = items.filter(e => !e.taskDone && e.endMs > now);
  const current = upcoming.find(e => e.startMs <= now);
  const next = upcoming.find(e => e.startMs > now);
  return { items, upcoming, current, next, gaps, minutes };
}

module.exports = { duration, schedule };

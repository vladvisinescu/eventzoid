const { dateKey, startOfDay, addDays, clock, civilDate } = typeof calendar === "undefined" ? require("./calendar") : calendar;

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

function noteIdentity(event) {
  const identity = JSON.stringify([event.noteTask.file.path, event.noteTask.line, event.title]);
  return require("node:crypto").createHash("sha256").update(identity).digest("hex");
}

function completed(plugin, key) {
  const rows = [];
  for (const entry of plugin.taskStore.entries.values()) {
    if (!plugin.isTaskCalendarVisible(entry.calendar) || entry.status === "-") continue;
    const record = entry.editableRecord;
    if (entry.history?.length) {
      for (const { day, checkedAt } of entry.history) {
        const time = new Date(checkedAt);
        if (!Number.isFinite(+time) || dateKey(time) !== key) continue;
        const exception = record.exceptions?.[day];
        rows.push({ title: exception?.title || record.title, id: record.id, detail: clock(+time), time: +time });
      }
    } else if (/^[xX]$/.test(entry.status) && /(?:completion::|done::|✅)\s*(\d{4}-\d{2}-\d{2})/u.exec(entry.fields)?.[1] === key) {
      rows.push({ title: record.title, id: record.id, detail: entry.calendar.name });
    }
  }
  for (const event of plugin.noteTasks?.events() ?? []) {
    if (!event.taskDone) continue;
    const day = plugin.noteCompletions?.[noteIdentity(event)] ?? /(?:completion::|done::|✅)\s*(\d{4}-\d{2}-\d{2})/u.exec(event.title)?.[1];
    if (day === key) rows.push({ title: event.taskLabel, source: event.noteTask, detail: event.calendar });
  }
  return rows.sort((a,b) => (b.time ?? 0) - (a.time ?? 0));
}

function showDone(view, day) {
  const rows = completed(view.plugin, day);
  view.done.hidden = !rows.length;
  view.doneList.empty();
  const name = day === dateKey(new Date()) ? "Done today" : "Done on " + civilDate(day).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  view.doneTitle.setText(name + " · " + rows.length);
  for (const row of rows) {
    const button = view.doneList.createEl("button", { cls: "eventzoid-done-row", attr: { type: "button", title: "Open source · " + row.title } });
    button.createSpan({ text: "✓", attr: { "aria-hidden": "true" } });
    button.createSpan({ text: row.title });
    button.createEl("small", { text: row.detail });
    button.addEventListener("click", () => view.plugin.openCompletedSource(row));
  }
}

module.exports = { duration, schedule, noteIdentity, completed, showDone };

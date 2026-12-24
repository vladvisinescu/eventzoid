// SPDX-License-Identifier: MPL-2.0
// Work in local calendar days. Never turn a relative date into a UTC timestamp.
const { DAYS, dateKey, mondayOf, weekendDate, addDays, timeLabel } =
  typeof calendar === "undefined" ? require("./calendar") : calendar;
const months = "january february march april may june july august september october november december".split(" ");
const weekdays = DAYS.map(day => day.toLowerCase());
const names = list => list.flatMap(name => [name, name.slice(0, 3)]).join("|");
const month = names(months);
const recurrence = /(?:^|\s)(?:every\b|(?:daily|weekly|fortnightly|monthly|yearly)(?=\s+(?:at|from|on|until)\b|$))/i;
const datePattern = new RegExp(String.raw`(?:day after tomorrow|today|tod|tomorrow|tom|tmr|(?:this |next )?weekend|next week|nwe|nw|next month|(?:next )?(?:${names(weekdays)})|in \d{1,3} (?:days?|weeks?|months?)|\d{1,2} (?:${month})|(?:${month}) \d{1,2}|\d{1,2}\/\d{1,2})`, "i");
const hour = String.raw`(?:noon|\d{1,2}(?::\d{2})?(?: ?[ap]m)?)`;
const timePattern = new RegExp(String.raw`(?:(?:from |at )?(${hour})(?:\s*[-–—]\s*| to )(${hour})|at (${hour})|(noon|\d{1,2}:\d{2}(?: ?[ap]m)?|\d{1,2} ?[ap]m))`, "i");
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

function resolveDate(text, today, weekend) {
  switch (text) {
    case "tod": case "today": return today;
    case "tom": case "tmr": case "tomorrow": return addDays(today, 1);
    case "day after tomorrow": return addDays(today, 2);
    case "weekend": case "this weekend": return weekendDate(today, weekend);
    case "nwe": case "next weekend": return addDays(weekendDate(today, weekend), 7);
    case "nw": case "next week": return addDays(mondayOf(today), 7);
    case "next month": return new Date(today.getFullYear(), today.getMonth() + 1, 1, 12);
  }
  const [first, second, unit] = text.split(/[ /]/);
  if (first === "in") {
    const n = Number(second);
    if (!unit.startsWith("month")) return addDays(today, unit.startsWith("week") ? n * 7 : n);
    const last = new Date(today.getFullYear(), today.getMonth() + n + 1, 0, 12);
    last.setDate(Math.min(today.getDate(), last.getDate()));
    return last;
  }
  const next = first === "next";
  const weekday = weekdays.findIndex(day => day.startsWith(next ? second : first));
  if (weekday >= 0) {
    if (next) return addDays(mondayOf(today), 7 + weekday);
    return addDays(today, (weekday + 8 - today.getDay()) % 7);
  }
  const numberFirst = /^\d/.test(first);
  const day = Number(numberFirst ? first : second);
  const index = text.includes("/") ? Number(second) - 1
    : months.findIndex(name => name.startsWith(numberFirst ? second : first));
  if (index < 0 || index > 11 || day < 1) return null;
  for (let year = today.getFullYear(); year <= today.getFullYear() + 8; year++) {
    const date = new Date(year, index, day, 12);
    if (date.getMonth() === index && dateKey(date) >= dateKey(today)) return date;
  }
  return null;
}

function clockMinutes(value) {
  if (value === "noon") return 720;
  const suffix = value.match(/[ap]m$/)?.[0];
  const [h, m = 0] = value.replace(/ ?[ap]m$/, "").split(":").map(Number);
  if (m >= 60 || (suffix ? h < 1 || h > 12 : h > 23)) return NaN;
  return (suffix ? h % 12 + (suffix === "pm" ? 12 : 0) : h) * 60 + m;
}

// Require whole expressions so identifiers, URLs, tags and email addresses stay intact.
function* expressions(text, pattern) {
  // Include the leading space in the match, but keep token offsets on the word.
  // Older mobile WebViews cannot even parse a regex with lookbehind.
  const re = new RegExp(String.raw`(?:^|\s)(${pattern.source})(?=$|\s|[,!?;]|\.(?!\d))`, "gi");
  for (const match of text.matchAll(re)) {
    const [whole, ...parts] = match;
    parts.index = match.index + whole.length - parts[0].length;
    yield parts;
  }
}

function parseDates(text, today, schedule = {}) {
  const tokens = [];
  // A partial match in a recurrence phrase would silently create a one-off task.
  if (recurrence.test(text)) return tokens;
  for (const match of expressions(text, datePattern)) {
    const raw = match[0];
    if (raw === "Tom" || raw === "Tod") continue;
    if (/^(?:\d+ |[a-z]+ \d)/i.test(raw) && /^,? \d{4}\b/.test(text.slice(match.index + raw.length))) continue;
    const date = resolveDate(raw.toLowerCase(), today, schedule.weekendDay);
    if (!date) continue;
    tokens.push({ kind: "date", from: match.index, to: match.index + raw.length, raw,
      date: dateKey(date), label: dateFormat.format(date) });
    break;
  }
  for (const match of expressions(text, timePattern)) {
    const [raw, from, to, at, single] = match;
    const start = clockMinutes((from ?? at ?? single).toLowerCase());
    const end = to ? clockMinutes(to.toLowerCase()) : start + (schedule.defaultEventDuration ?? 30);
    if (!(start < end && end < 1440)) continue;
    if (from && !/[:a-z]/i.test(from + to) && !/^(?:at|from) /i.test(raw)) continue; // plain numbers such as "pages 10-12"
    if (!from && (/\s+(?:to|[-–—])\s*$/i.test(text.slice(0, match.index))
      || /^\s+(?:to\b|[-–—])/.test(text.slice(match.index + raw.length)))) continue;
    tokens.push({ kind: "time", from: match.index, to: match.index + raw.length, raw,
      startTime: timeLabel(start), endTime: timeLabel(end), label: timeLabel(start) + "–" + timeLabel(end) });
    break;
  }
  return tokens;
}

const phrases = ["today", "tomorrow", "day after tomorrow", "this weekend", "next week",
  "next weekend", "next month", ...weekdays.map(day => "next " + day), ...weekdays, "noon"];
function dateChoices(text, today, schedule) {
  const lower = text.toLowerCase();
  if (recurrence.test(lower)) return [];
  for (const match of lower.matchAll(/(?:^|\s)[a-z]/g)) {
    const start = match.index + match[0].length - 1;
    if (lower.length - start > 18) continue;
    const query = lower.slice(start);
    if (query.length < 2) continue;
    const matches = phrases.filter(name => name.startsWith(query));
    if (!matches.length) continue;
    if (parseDates(query, today, schedule).length) return [];
    return matches.map(name => ({
      from: start, to: text.length, value: name, icon: name === "noon" ? "clock" : "calendar-days",
      title: name.startsWith("next ") && weekdays.includes(name.slice(5))
        ? "Next " + name[5].toUpperCase() + name.slice(6) : name[0].toUpperCase() + name.slice(1),
      detail: parseDates(name, today, schedule)[0].label,
    }));
  }
  return [];
}

module.exports = { parseDates, dateChoices };

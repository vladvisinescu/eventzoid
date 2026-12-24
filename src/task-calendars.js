// SPDX-License-Identifier: MPL-2.0
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;

const TASK_FOLDER = "EventZoid Tasks";
const TASK_COLORS = [
  ["Coral", "#E87873"], ["Amber", "#D99E43"], ["Fern", "#72A96D"], ["Teal", "#459F9A"],
  ["Cornflower", "#7297E5"], ["Orchid", "#AC83CF"], ["Cream", "#F2E5CC"], ["Graphite", "#41454F"],
];
const blockId = /^([ \t]*[-*+] \[([^\]])\] )(.*?) +\^eventzoid-([a-z0-9-]+) *$/i;
const taskDetails = /^<!-- eventzoid-task ([a-z0-9-]+) (\{.*\}) -->$/i;
const dataviewField = "(?:\\[(?:scheduled|due|start|created|done|completion|cancelled|priority|repeat|id|dependsOn|onCompletion)::[^\\]\\n]*\\]|\\((?:scheduled|due|start|created|done|completion|cancelled|priority|repeat|id|dependsOn|onCompletion)::[^)\\n]*\\))";
const emojiField = "(?:[⏳📅🛫➕✅❌]\\s*\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2})?|[🔺⏫🔼🔽⏬]|[🔁🆔⛔🏁]\\s*[^⏳📅🛫➕✅❌🔺⏫🔼🔽⏬🔁🆔⛔🏁]+?)";
const taskSuffix = new RegExp("((?:\\s+(?:" + dataviewField + "|" + emojiField + "))+)$", "u");
const scheduledField = /(?:\[scheduled::\s*(\d{4}-\d{2}-\d{2})[^\]]*\]|\(scheduled::\s*(\d{4}-\d{2}-\d{2})[^)]*\)|⏳\s*(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2})?)/gu;

// Tags live on the checkbox line. Keep the original title intact for editing,
// rescheduling and Tasks, and only separate out tags for display and filtering.
function taskText(title) {
  const tags = new Map();
  const text = title.replace(/(^|\s)#([\p{L}\p{M}\p{N}_/-]+)/gu, (match, space, tag) => {
    if (/^\d+$/.test(tag)) return match;
    const key = tag.toLowerCase();
    if (!tags.has(key)) tags.set(key, tag);
    return space;
  }).trim();
  return { text: tags.size ? text.replace(/\s+/g, " ") : title, tags: [...tags.values()] };
}

function taggedTitle(title, tags) {
  const seen = new Set(taskText(title).tags.map((tag) => tag.toLowerCase()));
  return [title.trim(), ...tags.filter((tag) => !seen.has(tag.toLowerCase())).map((tag) => "#" + tag)].join(" ");
}

function tagChoices(value, names, selected) {
  const query = value.trim().replace(/^#/, "").replace(/\s+/g, "-").toLowerCase();
  const taken = new Set(selected.map((tag) => tag.toLowerCase()));
  const matches = names.filter((tag) => !taken.has(tag.toLowerCase()) && tag.toLowerCase().includes(query));
  if (!query) return { matches: matches.slice(0, 4) };
  if (matches.length) {
    const rank = (name) => name.toLowerCase() === query ? -1 : name.toLowerCase().indexOf(query);
    return { matches: matches.sort((a, b) => rank(a) - rank(b)) };
  }
  if (taken.has(query)) return { matches, hint: "Already added" };
  if (taskText("#" + query).tags[0] !== query) return { matches, hint: "Invalid tag" };
  return { matches: [query], create: true };
}

function isTaskCalendarPath(path) {
  return typeof path === "string" && path.startsWith(TASK_FOLDER + "/")
    && !path.slice(TASK_FOLDER.length + 1).includes("/") && /\.md$/i.test(path);
}

function splitTask(body) {
  const match = taskSuffix.exec(body);
  const fields = match?.[0] ?? "";
  const schedule = [...fields.matchAll(scheduledField)].at(-1);
  return { title: body.slice(0, body.length - fields.length).trim(), fields, date: schedule?.[1] ?? schedule?.[2] ?? schedule?.[3] };
}

function shiftDate(value, days, dates) {
  const date = dates.civilDate(value.slice(0, 10));
  return dates.dateKey(dates.addDays(date, days)) + value.slice(10);
}

function indentation(line) {
  return /^[ \t]*/.exec(line)[0].replace(/\t/g, "    ").length;
}

function branchEnd(lines, entry) {
  let end = entry.index + 1;
  while (end < lines.length && (!lines[end].trim() || indentation(lines[end]) > entry.indent)) end++;
  while (end > entry.index + 1 && !lines[end - 1].trim()) end--;
  return end;
}

function taskInsertion(lines, anchor, position) {
  return {
    index: position === "before" ? anchor.index : position === "first-child" ? anchor.index + 1 : branchEnd(lines, anchor),
    indent: anchor.indent + (position === "inside" || position === "first-child" ? 2 : 0),
  };
}

function shiftIndent(lines, from, to) {
  if (from === to) return lines;
  return lines.map((line) => line.trim() ? " ".repeat(indentation(line) - from + to) + line.trimStart() : line);
}

function repeating(record) {
  return ["daily", "weekly"].includes(record?.repeat?.type);
}

function checkPlacement(current, record, parentId) {
  if ((parentId && (repeating(current.entries.get(parentId)?.record) || repeating(record)))
    || (repeating(record) && [...current.entries.values()].some(child => child.parentId === record.id))) {
    throw new Error("Repeating tasks must stand alone. Turn off Repeat before nesting tasks.");
  }
}

function bulletText(value) {
  return value.replace(/[\r\n]+/g, " ").replace(/^(\s*\\*)\[(?=.\](?:\s|$))/, "$1\\[");
}

function bulletLines(description, indent) {
  return description ? description.split(/\r?\n/).map(value => " ".repeat(indent + 2) + "- " + bulletText(value)) : [];
}

// Replace individual direct bullets without gathering them across sibling task trees.
function rewriteBullets(lines, entry, description) {
  if (entry.editableRecord.description === description) return;
  const bullets = entry.bullets;
  const replacements = bulletLines(description, entry.indent);
  const values = description.split(/\r?\n/);
  for (let i = bullets.length - 1; i >= 0; i--) {
    const { index, prefix } = bullets[i];
    if (i < replacements.length) lines[index] = prefix + bulletText(values[i]);
    else {
      if (branchEnd(lines, { index, indent: indentation(lines[index]) }) > index + 1)
        throw new Error("This bullet contains nested content. Edit it in the source note.");
      lines.splice(index, 1);
    }
  }
  if (replacements.length > bullets.length) {
    const last = bullets.at(-1);
    const insert = last ? branchEnd(lines, { index: last.index, indent: indentation(lines[last.index]) }) : entry.index + 1;
    lines.splice(insert, 0, ...replacements.slice(bullets.length));
  }
}

function readCalendar(file, markdown, dates) {
  const lines = markdown.split(/\r?\n/);
  const frontmatterEnd = lines[0]?.replace(/^\uFEFF/, "") === "---" ? lines.indexOf("---", 1) : -1;
  if (frontmatterEnd < 0) return null;
  const properties = lines.slice(1, frontmatterEnd).join("\n");
  const id = /^eventzoid-task-calendar:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*$/mi.exec(properties)?.[1];
  if (!id) return null;
  const color = /^eventzoid-color:[ \t]*["'](#[a-f0-9]{6})["'][ \t]*$/mi.exec(properties)?.[1] ?? TASK_COLORS[0][1];
  const isPrivate = /^eventzoid-private:[ \t]*true[ \t]*(?:#.*)?$/mi.test(properties);
  const result = { id, color, isPrivate, invalidIds: new Set(), name: file.basename, file, lines, newline: markdown.includes("\r\n") ? "\r\n" : "\n", entries: new Map() };
  const details = new Map();
  const tasks = new Map();
  const parents = [];
  let fence = "";
  for (let index = frontmatterEnd + 1; index < lines.length; index++) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (marker && !fence) { fence = marker[1]; continue; }
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = "";
      continue;
    }
    if (!lines[index].trim()) continue;
    const indent = indentation(lines[index]);
    while (parents.length && parents.at(-1).indent >= indent) parents.pop();
    const detail = taskDetails.exec(lines[index]);
    if (detail) {
      try { details.set(detail[1], { index, value: JSON.parse(detail[2]) }); } catch { /* Leave invalid metadata in the file. */ }
    }
    const task = blockId.exec(lines[index]);
    if (task && !tasks.has(task[4])) {
      tasks.set(task[4], { index, task, indent, bullets: [], parentId: parents.at(-1)?.id ?? null });
      parents.push({ id: task[4], indent });
    } else if (parents.length) {
      const match = /^([ \t]*[-*+][ \t])(.*)$/.exec(lines[index]);
      if (match && !/^\[.\](?:\s|$)/.test(match[2])) {
        tasks.get(parents.at(-1).id)?.bullets.push({ index, prefix: match[1],
          text: match[2].replace(/^(\s*\\*)\\\[(?=.\](?:\s|$))/, "$1[") });
      }
      // A child of a plain list item is not a direct description bullet.
      if (match) parents.push({ id: null, indent });
    }
  }
  for (const [taskId, { index, task, indent, parentId, bullets }] of tasks) {
    const detail = details.get(taskId);
    if (!detail) {
      result.invalidIds.add(taskId);
      continue;
    }
    const { filter, autoProgress, history = [], nextDate, ...value } = detail.value;
    if (!Array.isArray(history) || history.some(item => !dates.civilDate(item?.day) ||
      typeof item.checkedAt !== "string" || !Number.isFinite(Date.parse(item.checkedAt)))) {
      // Keep damaged metadata verbatim. Never silently reset a user's check-ins.
      result.invalidIds.add(taskId);
      continue;
    }
    value.description = bullets.map(b => b.text).join("\n");
    const parsed = splitTask(task[3]);
    // A pasted reminder can end with text that otherwise looks like a scheduled field.
    if (typeof value.literalSuffix === "string" && parsed.fields.startsWith(value.literalSuffix)) {
      parsed.title += value.literalSuffix;
      parsed.fields = parsed.fields.slice(value.literalSuffix.length);
      parsed.date = splitTask("Task" + parsed.fields).date;
    }
    const title = filter && parsed.title.endsWith(" " + filter) ? parsed.title.slice(0, -filter.length - 1) : parsed.title;
    const to = dates.civilDate(parsed.date);
    const base = dates.shadowRecord({ ...value, id: taskId, title });
    let editableRecord;
    let record = null;
    if (base) {
      // A series keeps its original anchor while the checkbox points at the next
      // open date. Only an explicit change to that date shifts the series.
      const from = dates.civilDate(base.start.slice(0, 10));
      const end = dates.civilDate(base.end.slice(0, 10));
      const delta = from && to && end && parsed.date !== nextDate ? dates.civilIndex(to) - dates.civilIndex(from) : 0;
      const shifted = delta ? { ...base, start: shiftDate(base.start, delta, dates), end: shiftDate(base.end, delta, dates) } : base;
      if (delta && base.repeat.until) shifted.repeat = { ...base.repeat, until: shiftDate(base.repeat.until, delta, dates) };
      const projected = dates.shadowRecord(shifted);
      record = to ? projected : null;
      editableRecord = projected ?? base;
    } else if (title && value.start === null && value.end === null) {
      editableRecord = {
        id: taskId, title, start: to ? parsed.date : null, end: to ? parsed.date : null, allDay: Boolean(to),
        location: typeof value.location === "string" ? value.location : "",
        description: typeof value.description === "string" ? value.description : "",
        repeat: dates.readRepeat(null), exceptions: {},
      };
      if (to) record = editableRecord;
    } else {
      continue;
    }
    for (const key of ["projectId", "contactId"]) {
      if (typeof value[key] === "string" && value[key]) editableRecord[key] = value[key];
    }
    result.entries.set(taskId, {
      record, editableRecord, index, indent, parentId, bullets, history,
      literalSuffix: value.literalSuffix, pending: repeating(record) ? dates.nextDue(record, history) : null, autoProgress: autoProgress === true, detailsIndex: detail.index,
      line: lines[index], detailsLine: lines[detail.index], prefix: task[1], status: task[2], fields: parsed.fields,
    });
  }
  // File order is parent-first. Fold all descendants before filtering dates or collapsing branches.
  for (const entry of [...result.entries.values()].reverse()) {
    const done = /^[xX-]$/.test(entry.status);
    entry.inProgress = (entry.status === "/" && !entry.autoProgress)
      || (Boolean(entry.startedChild) && (entry.status === " " || entry.status === "/"));
    entry.branchDone = done && entry.branchDone !== false;
    const parent = result.entries.get(entry.parentId);
    if (parent) {
      if (done || entry.inProgress || entry.startedChild) parent.startedChild = true;
      if (!entry.branchDone) parent.branchDone = false;
    }
  }
  for (const entry of result.entries.values()) {
    entry.treeDone = result.entries.get(entry.parentId)?.treeDone ?? entry.branchDone;
  }
  return result;
}

// Keep hand-set [/] states independent from progress inherited from children.
// Only write during an edit, never when indexing or displaying someone else's Markdown.
function syncParentProgress(calendar) {
  for (const entry of calendar.entries.values()) {
    const promote = entry.status === " " && entry.inProgress;
    const clear = entry.autoProgress && !entry.inProgress;
    if (!promote && !clear) continue;
    if (promote || entry.status === "/") {
      calendar.lines[entry.index] = entry.line.replace(/^([ \t]*[-*+] \[).(\] )/, promote ? "$1/$2" : "$1 $2");
    }
    const meta = JSON.parse(taskDetails.exec(entry.detailsLine)[2]);
    if (promote) meta.autoProgress = true;
    else delete meta.autoProgress;
    calendar.lines[entry.detailsIndex] = taskMetadata(entry.editableRecord.id, meta);
  }
}

function taskMetadata(id, details) {
  const json = JSON.stringify(details).replace(/--/g, "\\u002d\\u002d");
  return "<!-- eventzoid-task " + id + " " + json + " -->";
}

function completionFields(fields, day, cancel = false) {
  const other = fields.replace(/\s+(?:\[(?:completion|done|cancelled)::[^\]]*\]|\((?:completion|done|cancelled)::[^)]*\)|[✅❌]\s*\d{4}-\d{2}-\d{2})/gu, "");
  return day ? other + (cancel ? " [cancelled:: " : " [completion:: ") + day + "]" : other;
}

function renderTask(record, settings, previous) {
  const title = record.title.trim().replace(/\s*\r?\n\s*/g, " ");
  const globalFilter = typeof settings?.globalFilter === "string" ? settings.globalFilter.trim().replace(/\s*\r?\n\s*/g, " ") : "";
  const filter = globalFilter && !title.includes(globalFilter) ? globalFilter : "";
  const { id, title: _title, description, ...details } = record;
  // Timing-only edits omit assignments. An explicit empty string clears one.
  for (const key of ["projectId", "contactId"]) {
    details[key] ??= previous?.editableRecord[key];
    if (!details[key]) delete details[key];
  }
  if (previous?.history?.length) details.history = previous.history;
  const suffix = splitTask(title).fields;
  if (suffix && (record.literalSuffix || previous?.literalSuffix)) details.literalSuffix = suffix;
  let date = record.start?.slice(0, 10);
  let prefix = previous?.prefix ?? "- [ ] ";
  let oldFields = previous?.fields ?? "";
  if (repeating(record) && settings?.automaticDates) {
    const next = settings.dates.nextDue(record, details.history ?? []);
    if (!next && !details.history?.length && !previous) throw new Error("No repeat dates fall within this schedule.");
    if (next && /\[[xX]\] $/.test(prefix)) {
      prefix = prefix.replace(/\[[xX]\] $/, "[ ] ");
      oldFields = completionFields(oldFields);
    } else if (!next && details.history?.length && !/\[[xX]\] $/.test(prefix)) {
      prefix = prefix.replace(/\[.\] $/, "[x] ");
      oldFields = completionFields(oldFields, settings.dates.dateKey(new Date()));
    }
    details.nextDate = date = next?.date ?? previous?.pending?.date ?? date;
  }
  const scheduled = settings?.taskFormat === "dataview" ? "[scheduled:: " + date + "]" : "⏳ " + date;
  const updatedFields = oldFields.replace(scheduledField, (field) => date ? field.replace(/\d{4}-\d{2}-\d{2}/, date) : "");
  const fields = !date || [...oldFields.matchAll(scheduledField)].length ? updatedFields.trimEnd() : oldFields + " " + scheduled;
  const created = !previous && settings?.automaticDates ? " [created:: " + settings.dates.dateKey(new Date()) + "]" : "";
  if (filter) details.filter = filter;
  if (previous?.autoProgress) details.autoProgress = true;
  return [
    prefix + title + (filter ? " " + filter : "") + fields + created + " ^eventzoid-" + id,
    taskMetadata(id, details),
  ];
}

// A trailing Markdown fence can swallow appended text. Verify the parsed
// result inside vault.process, before a move is allowed to remove its source.
function verifyTasks(current, dates, expected) {
  const saved = readCalendar(current.file, current.lines.join(current.newline), dates);
  for (const [id, parentId] of expected) {
    if (saved?.entries.get(id)?.parentId !== parentId) {
      throw new Error("Could not save tasks in " + current.file.path + ". Check for an unclosed code block.");
    }
  }
  return saved;
}

function appendTask(calendar, lines) {
  if (calendar.lines.at(-1) !== "") calendar.lines.push("");
  calendar.lines.push(...lines, "");
}

function replaceTask(calendar, previous, lines, description) {
  if (lines) {
    calendar.lines[previous.index] = lines[0];
    calendar.lines[previous.detailsIndex] = lines[1];
    rewriteBullets(calendar.lines, previous, description ?? "");
  } else {
    const end = branchEnd(calendar.lines, previous);
    const remove = new Set(previous.bullets.map(b => b.index));
    for (const index of remove) {
      if (branchEnd(calendar.lines, { index, indent: indentation(calendar.lines[index]) }) > index + 1)
        throw new Error("Move nested bullet content before deleting this task.");
    }
    const children = calendar.lines.slice(previous.index + 1, end).filter((_, i) => !remove.has(previous.index + 1 + i));
    if (children.length) {
      const minimum = children.filter((line) => line.trim()).reduce((value, line) => Math.min(value, indentation(line)), Infinity);
      calendar.lines.splice(previous.index + 1, end - previous.index - 1, ...shiftIndent(children, minimum, previous.indent));
    } else {
      calendar.lines.splice(previous.index + 1, end - previous.index - 1);
    }
    for (const index of [previous.index, previous.detailsIndex > previous.index ? previous.detailsIndex - remove.size : previous.detailsIndex].sort((a, b) => b - a)) {
      calendar.lines.splice(index, 1);
    }
  }
}

function taskBranch(calendar, root) {
  const end = branchEnd(calendar.lines, root);
  const entries = [...calendar.entries.values()].filter(({ index }) => index >= root.index && index < end);
  return { entries, lines: calendar.lines.slice(root.index, end) };
}

function removeBranch(calendar, root, branch) {
  const end = root.index + branch.lines.length;
  const details = branch.entries.map(({ detailsIndex }) => detailsIndex).filter((index) => index < root.index || index >= end);
  const ranges = [[root.index, branch.lines.length], ...details.map((index) => [index, 1])];
  for (const [from, count] of ranges.sort((a, b) => b[0] - a[0])) calendar.lines.splice(from, count);
}

function branchMatches(branch, lines, details) {
  return branch.lines.length === lines.length && branch.lines.every((line, index) => line === lines[index])
    && branch.entries.length === details.length && branch.entries.every((entry, index) => entry.detailsLine === details[index]);
}

class TaskCalendarStore {
  constructor(vault, ensureFolder, dates, readSettings) {
    this.vault = vault;
    this.ensureFolder = ensureFolder;
    this.dates = dates;
    this.readSettings = readSettings;
    this.calendars = [];
    this.entries = new Map();
    this.refreshId = 0;
    this.writes = Promise.resolve();
  }

  refresh() {
    this.refreshing = this.readAll();
    return this.refreshing;
  }

  async readAll() {
    const id = ++this.refreshId;
    const files = this.vault.getMarkdownFiles().filter(({ path }) => isTaskCalendarPath(path));
    const calendars = await Promise.all(files.map(async (file) => {
      try {
        return readCalendar(file, await this.vault.read(file), this.dates);
      } catch (error) {
        if (this.vault.getFileByPath(file.path) !== file) return null;
        throw error;
      }
    }));
    if (id !== this.refreshId) return this.refreshing;
    const byId = new Map();
    const entries = new Map();
    for (const calendar of calendars.filter(Boolean).sort((a, b) => a.file.path.localeCompare(b.file.path))) {
      if (byId.has(calendar.id)) continue;
      byId.set(calendar.id, calendar);
      for (const [taskId, entry] of calendar.entries) {
        if (!entries.has(taskId)) entries.set(taskId, { ...entry, calendar });
      }
    }
    this.calendars = [...byId.values()];
    this.entries = entries;
    return true;
  }

  write(change) {
    const write = this.writes.then(async () => {
      await this.refresh();
      return change();
    });
    this.writes = write.catch(() => {});
    return write;
  }

  calendar(id) {
    const calendar = this.calendars.find((item) => item.id === id);
    if (!calendar) throw new Error("This task calendar is no longer available.");
    return calendar;
  }

  async process(calendar, change, { syncProgress = true } = {}) {
    return this.vault.process(calendar.file, (markdown) => {
      const current = isTaskCalendarPath(calendar.file.path) && readCalendar(calendar.file, markdown, this.dates);
      if (current?.id !== calendar.id) throw new Error("This task calendar moved or changed. Reopen it and try again.");
      if (current.invalidIds.size) throw new Error("Repair invalid task metadata in " + current.file.path + " before editing this calendar.");
      change(current);
      const updated = current.lines.join(current.newline);
      if (!syncProgress || updated === markdown) return updated;
      const next = readCalendar(calendar.file, updated, this.dates);
      syncParentProgress(next);
      return next.lines.join(next.newline);
    });
  }

  create(name, color) {
    return this.write(async () => {
      name = name.trim();
      if (!name || name.startsWith(".") || /[\\/:*?"<>|#^[\]]/.test(name) || [...name].some(char => char.charCodeAt(0) < 32)) {
        throw new Error("Enter a calendar name that Obsidian can use as a filename.");
      }
      if (!TASK_COLORS.some(([, value]) => value === color)) throw new Error("Choose a calendar color.");
      await this.ensureFolder(TASK_FOLDER);
      const path = TASK_FOLDER + "/" + name + ".md";
      if (this.vault.getAbstractFileByPath(path)) throw new Error("A task calendar note already uses this name.");
      const id = randomUUID();
      await this.vault.create(path, '---\neventzoid-task-calendar: "' + id + '"\neventzoid-color: "' + color + '"\n---\n\n');
      return id;
    });
  }

  async recolor(id, color) {
    if (!TASK_COLORS.some(([, value]) => value === color)) throw new Error("Choose a calendar color.");
    await this.setCalendarProperty(id, "eventzoid-color", color);
  }

  setPrivate(id, isPrivate) {
    return this.setCalendarProperty(id, "eventzoid-private", Boolean(isPrivate));
  }

  setCalendarProperty(id, key, value) {
    return this.write(async () => {
      await this.process(this.calendar(id), (current) => {
        const end = current.lines.indexOf("---", 1);
        const line = current.lines.findIndex((value, index) => index < end && value.startsWith(key + ":"));
        current.lines.splice(line < 0 ? end : line, line < 0 ? 0 : 1, key + ": " + JSON.stringify(value));
      }, { syncProgress: false });
    });
  }

  capture(calendarId, rows) {
    return this.write(async () => {
      const settings = { taskFormat: "dataview", automaticDates: true, dates: this.dates };
      await this.process(this.calendar(calendarId), current => {
        // Keep the entire tree together. Metadata belongs after the last child.
        const existing = rows.filter(row => current.entries.has(row.id));
        if (existing.length === rows.length) return;
        if (existing.length) throw new Error("Some tasks already exist. Check Inbox before retrying.");
        const tasks = [], metadata = [], parents = [], expected = [];
        for (const { id, title, depth } of rows) {
          const [line, details] = renderTask({ id, title, literalSuffix: splitTask(title).fields || undefined, start: null, end: null, allDay: false,
            location: "", description: "", repeat: this.dates.readRepeat(null), exceptions: {} }, settings);
          expected.push([id, depth ? parents[depth - 1] : null]);
          parents[depth] = id;
          tasks.push("  ".repeat(depth) + line);
          metadata.push(details);
        }
        appendTask(current, [...tasks, "", ...metadata]);
        const saved = verifyTasks(current, this.dates, expected);
        if (rows.some(({ id }) => !saved.entries.has(id) || saved.entries.get(id).record)) {
          throw new Error("Could not capture these lines as unscheduled tasks. Your text is still here.");
        }
      });
    });
  }

  import(calendarId, records, parentId = null, placement = null) {
    return this.write(async () => {
      const settings = { ...await this.readSettings(), dates: this.dates };
      await this.process(this.calendar(calendarId), (current) => {
        const pending = records.filter(({ id }) => !this.entries.has(id) && !current.entries.has(id));
        if (!pending.length) return;
        const anchorId = placement?.anchorId ?? parentId;
        const anchor = anchorId && current.entries.get(anchorId);
        if (anchorId && !anchor) throw new Error("The selected task is no longer in this calendar.");
        const insertion = anchor && taskInsertion(current.lines, anchor, placement?.position ?? "inside");
        const parent = anchor ? (["before", "after"].includes(placement?.position) ? anchor.parentId : anchorId) : null;
        for (const record of pending) {
          checkPlacement(current, record, parent);
          const [line, details] = renderTask(record, settings);
          const bullets = bulletLines(record.description, insertion?.indent ?? 0);
          if (insertion) {
            current.lines.splice(insertion.index, 0, " ".repeat(insertion.indent) + line, ...bullets);
            insertion.index += 1 + bullets.length;
            appendTask(current, [details]);
          } else {
            appendTask(current, [line, ...bullets, details]);
          }
        }
        verifyTasks(current, this.dates, pending.map(({ id }) => [id, parent]));
      });
    });
  }

  setParent(id, parentId) {
    return this.moveTask(id, parentId, "inside", true);
  }

  moveTask(id, anchorId, position, keepPosition = false) {
    return this.write(async () => {
      const previous = this.entries.get(id);
      if (!previous) throw new Error("This task no longer exists.");
      await this.process(previous.calendar, (current) => {
        const entry = current.entries.get(id);
        const anchor = anchorId && current.entries.get(anchorId);
        if (!entry || (anchorId && !anchor)) throw new Error("Both tasks must be in the same calendar.");
        if (keepPosition && entry.parentId === anchorId) return;
        const end = branchEnd(current.lines, entry);
        if (anchor && anchor.index >= entry.index && anchor.index < end) {
          throw new Error(position === "inside" ? "A task cannot be nested under itself or its subtasks."
            : "A task cannot be moved relative to itself or its subtasks.");
        }
        checkPlacement(current, entry.editableRecord, anchor && (position === "inside" ? anchorId : anchor.parentId));
        const insertion = anchor && taskInsertion(current.lines, anchor, position);
        const lines = shiftIndent(current.lines.splice(entry.index, end - entry.index), entry.indent, insertion?.indent ?? 0);
        if (insertion) {
          const index = insertion.index >= end ? insertion.index - lines.length : insertion.index;
          current.lines.splice(index, 0, ...lines);
        } else {
          appendTask(current, lines);
        }
        const parent = anchor ? (position === "inside" ? anchorId : anchor.parentId) : null;
        verifyTasks(current, this.dates, [[id, parent]]);
      });
    });
  }

  parentOptions(id) {
    const root = this.entries.get(id);
    if (!root) return [];
    const end = branchEnd(root.calendar.lines, root);
    return [...root.calendar.entries.values()].filter(({ index }) => index < root.index || index >= end);
  }

  editDescription(original, occurrence, description) {
    return this.write(async () => {
      const { id } = original;
      const task = this.entries.get(id);
      if (!task) throw new Error("This task no longer exists.");
      await this.process(task.calendar, calendar => {
        const entry = calendar.entries.get(id);
        if (!entry) throw new Error("This task no longer exists.");
        const current = entry.editableRecord;
        const previous = occurrence ? original.exceptions?.[occurrence] : undefined;
        const override = occurrence ? current.exceptions?.[occurrence] : undefined;
        if (repeating(original) !== repeating(current) || Boolean(previous) !== Boolean(override)
          || override === null || (previous ?? original).description !== (override ?? current).description) {
          throw new Error("The description changed. Reopen this task before editing it.");
        }
        // Keep the checkbox and its schedule untouched, including manual edits in Markdown.
        if (!override) return rewriteBullets(calendar.lines, entry, description);
        const details = JSON.parse(taskDetails.exec(entry.detailsLine)[2]);
        details.exceptions[occurrence].description = description;
        calendar.lines[entry.detailsIndex] = taskMetadata(id, details);
      }, { syncProgress: false });
    });
  }

  setCancelled(id, cancel) {
    return this.setChecked(id, cancel, null, null, cancel);
  }

  setChecked(id, done, toggle, occurrence, cancel = false) {
    return this.write(async () => {
      const previous = this.entries.get(id);
      if (!previous) throw new Error("This task no longer exists.");
      const settings = { ...await this.readSettings(), dates: this.dates };
      await this.process(previous.calendar, (current) => {
        const entry = current.entries.get(id);
        if (!entry) throw new Error("This task no longer exists.");
        const series = repeating(entry.record);
        if (cancel && series) throw new Error("Edit the series to change when it ends.");
        const day = series ? occurrence ?? entry.pending?.day : null;
        if (series && (!day || !this.dates.civilDate(day) ||
            !this.dates.matchesRepeat(entry.record, this.dates.civilDate(day)) || entry.record.exceptions[day] === null)) {
          throw new Error("This occurrence changed. Reopen the scheduled task.");
        }
        const checked = series ? entry.history.some(item => item.day === day) : /^[xX-]$/.test(entry.status);
        if (checked === done) return;
        if (settings.automaticDates || series || cancel) {
          const stamp = new Date();
          const history = series ? this.dates.recordCheckIn(entry.history, { day }, done ? stamp.toISOString() : null) : entry.history;
          const finished = series ? !this.dates.nextDue(entry.record, history) : done;
          const fields = completionFields(entry.fields, finished && this.dates.dateKey(stamp), cancel);
          const prefix = entry.prefix.replace(/\[.\] $/, cancel ? "[-] " : finished ? "[x] " : "[ ] ");
          const [line, details] = renderTask(entry.editableRecord, { ...settings, automaticDates: true },
            { ...entry, prefix, fields, history, autoProgress: false });
          current.lines[entry.index] = line;
          current.lines[entry.detailsIndex] = details;
          return;
        }
        const changed = toggle?.(entry.line, current.file.path)?.split(/\r?\n/) ?? [];
        const managed = changed.map((line) => blockId.exec(line)).filter((match) => match?.[4] === id);
        if (managed.length === 1 && indentation(managed[0][0]) === entry.indent && /^[xX]$/.test(managed[0][2]) === done) {
          current.lines.splice(entry.index, 1, ...changed);
        } else {
          current.lines[entry.index] = entry.line.replace(/^([ \t]*[-*+] \[).(\] )/, "$1" + (done ? "x" : " ") + "$2");
        }
      });
    });
  }

  update(id, calendarId, update, sourceId) {
    return this.write(async () => {
      const settings = { ...await this.readSettings(), dates: this.dates };
      const previous = this.entries.get(id);
      if (!previous) throw new Error("This task no longer exists.");
      if (sourceId && sourceId !== previous.calendar.id) throw new Error("This task moved. Reopen it before saving.");
      const target = calendarId ? this.calendar(calendarId) : previous.calendar;
      if (target.id === previous.calendar.id) {
        await this.process(target, (current) => {
          const entry = current.entries.get(id);
          if (!entry) throw new Error("This task no longer exists.");
          const next = update(entry.editableRecord);
          if (next) checkPlacement(current, next, entry.parentId);
          replaceTask(current, entry, next && renderTask(next, settings, entry), next?.description);
        });
        return;
      }

      const next = update(previous.editableRecord);
      checkPlacement(previous.calendar, next, null);
      const [line, details] = renderTask(next, settings, previous);
      const sourceBranch = taskBranch(previous.calendar, previous);
      const edited = [...previous.calendar.lines];
      edited[previous.index] = line;
      rewriteBullets(edited, previous, next.description ?? "");
      const movedLines = shiftIndent(edited.slice(previous.index, branchEnd(edited, previous)), previous.indent, 0);
      const sourceDetails = sourceBranch.entries.map((entry) => entry.detailsLine);
      const movedDetails = sourceBranch.entries.map((entry, index) => entry.index === previous.index ? details : sourceDetails[index]);
      const movedIds = sourceBranch.entries.map(({ editableRecord }) => editableRecord.id);
      await this.process(target, (current) => {
        if (movedIds.some((id) => current.entries.has(id))) throw new Error("A task already exists in the destination calendar.");
        // Preserve the exact branch for a possible rollback if the source changed.
        appendTask(current, [...movedLines, ...movedDetails]);
        verifyTasks(current, this.dates, sourceBranch.entries.map(entry =>
          [entry.editableRecord.id, entry.editableRecord.id === id ? null : entry.parentId]));
      }, { syncProgress: false });
      try {
        await this.process(previous.calendar, (current) => {
          const entry = current.entries.get(id);
          const branch = entry && taskBranch(current, entry);
          if (!branch || !branchMatches(branch, sourceBranch.lines, sourceDetails)) {
            throw new Error("This task changed. Reopen it before moving it.");
          }
          removeBranch(current, entry, branch);
        });
      } catch (error) {
        await this.process(target, (current) => {
          const entry = current.entries.get(id);
          const branch = entry && taskBranch(current, entry);
          if (branch && branchMatches(branch, movedLines, movedDetails)) removeBranch(current, entry, branch);
        }, { syncProgress: false });
        throw error;
      }
    });
  }
}

module.exports = { TaskCalendarStore, TASK_FOLDER, TASK_COLORS, isTaskCalendarPath, taskText, taggedTitle, tagChoices };

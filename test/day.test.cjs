// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");
const habits = require("../src/habits");
const journal = require("../src/journal");

const source = fs.readFileSync(path.join(__dirname, "../src/day.js"), "utf8");
const day = { exports: {} };
class TFile {
  constructor(path, data) { this.path = path; this.data = data; }
}
class MarkdownView {
  constructor(leaf) { this.app = leaf.app; this.leaf = leaf; }
  async onOpen() {}
  async setState({ file }) { this.file = this.app.vault.getAbstractFileByPath(file); }
  async onClose() {}
}
const obsidian = () => ({ MarkdownView, TFile, setIcon() {} });
const dialogs = { exports: {} };
new Function("require", "module", "pickers", fs.readFileSync(path.join(__dirname, "../src/dialogs.js"), "utf8"))(
  obsidian, dialogs, { dismissPicker: () => false },
);
const hours = { exports: {} };
new Function("require", "module", "calendar", "habits", "pickers", "dialogs", fs.readFileSync(path.join(__dirname, "../src/hours.js"), "utf8"))(
  name => name === "obsidian" ? obsidian() : require(name), hours, calendar, habits,
  { createPickerField: row => row.createEl("input") }, dialogs.exports,
);
const taskList = { exports: {} };
class TaskComposer {
  input = { focus() { this.focused = true; } };
  form = { scrollIntoView() {} };
  park() {}
  render() {}
}
new Function("require", "module", "calendar", "taskComposer", fs.readFileSync(path.join(__dirname, "../src/task-list.js"), "utf8"))(
  obsidian, taskList, calendar, { TaskComposer },
);
new Function("require", "module", "calendar", "habits", "journal", "hours", "dialogs", "taskList", source)(
  obsidian, day, calendar, habits, journal, hours.exports, dialogs.exports, taskList.exports,
);
const { DayView, ensureDayDashboard } = day.exports;

test("Day opens existing journals and creates new ones without a Base", async () => {
  const embed = "![[EventZoid Days/Day items.base]]";
  const saved = new TFile("EventZoid Days/2026-12-09.md", `Before\r\n${embed}\r\nAfter\r\n`);
  const files = new Map([[saved.path, saved]]);
  let writes = 0;
  const vault = {
    getAbstractFileByPath: (path) => files.get(path),
    read: async (file) => file.data,
    async process(file, change) { file.data = change(file.data); writes++; },
    async create(path, data) {
      const file = new TFile(path, data);
      files.set(path, file);
      return file;
    },
  };
  const plugin = { app: { vault }, async ensureNoteFolder() {} };
  assert.equal(await ensureDayDashboard(plugin, "2026-12-09"), saved);
  assert.equal(saved.data, "Before\r\nAfter\r\n");
  assert.equal(await ensureDayDashboard(plugin, "2026-12-09"), saved);
  assert.equal(writes, 1);
  const created = await ensureDayDashboard(plugin, "2026-12-10");
  assert.equal(created.path, "EventZoid Days/2026-12-10.md");
  assert.match(created.data, /eventzoid-date: "2026-12-10"/);
  assert.doesNotMatch(created.data, /\.base/);
  assert.deepEqual([...files.keys()], [saved.path, created.path]);
});

test("Day stacks only all-day events on the selected date and opens their event notes", async () => {
  const date = "2026-12-10";
  const source = { id: "holidays", summary: "Holidays", selected: true, backgroundColor: "#22aa77" };
  const events = [
    { id: "holiday", summary: "Holiday", start: { date }, end: { date: "2026-12-11" } },
    { id: "tomorrow", summary: "Tomorrow", start: { date: "2026-12-11" }, end: { date: "2026-12-12" } },
    { id: "timed", summary: "Meeting", start: { dateTime: `${date}T10:00:00+01:00` }, end: { dateTime: `${date}T11:00:00+01:00` } },
  ].map((event) => calendar.normalizeGoogleEvent(event, source));
  const drawn = [];
  const opened = [];
  const plugin = {
    visibleLocalEvents(first, lastExclusive) {
      return calendar.visibleShadows([{ id: "leave", title: "Leave", start: "2026-12-09", end: date, allDay: true }], first, lastExclusive);
    },
    google: { connected: () => true, listCalendars: async () => [source] },
    async fetchGoogleGroups(first, after, calendars) {
      assert.equal(calendar.dateKey(first), "2026-12-09");
      assert.equal(calendar.dateKey(after), "2026-12-12");
      assert.deepEqual(calendars, [source]);
      return [{ source, events }];
    },
    visibleGoogleEvents: (groups) => groups.flatMap((group) => group.events),
    eventCard(parent, event, key, click) { drawn.push({ event, key, click }); },
    async showEventNotes(event, key) { opened.push([event.title, key]); },
  };
  const view = new DayView({}, plugin);
  view.key = view.loadedDay = date;
  view.allDaySection = { hidden: true };
  view.allDayStatus = { textContent: "", empty() {} };
  view.allDayEvents = { empty() { drawn.length = 0; } };
  await view.reloadGoogle();
  assert.equal(view.allDaySection.hidden, false);
  assert.deepEqual(drawn.map(({ event, key }) => [event.title, key]), [["Leave", date], ["Holiday", date]]);
  assert.equal(drawn[1].event.color, "#22aa77");
  drawn[1].click();
  assert.deepEqual(opened, [["Holiday", date]]);
  plugin.google.connected = () => false;
  await view.reloadGoogle();
  assert.deepEqual(drawn.map(({ event }) => event.title), ["Leave"]);
});

test("Day groups habits by label and keeps unlabeled habits together", () => {
  const date = "2026-12-10";
  class Element {
    constructor(tag, options = {}) { this.tag = tag; this.options = options; this.children = []; }
    focus() { this.focused = true; }
    showModal() { this.open = true; }
    close() { this.open = false; this.events.close(); }
    remove() { this.isConnected = false; }
    setAttribute(name, val) { (this.options.attr ??= {})[name] = val; }
    contains() { return false; }
    empty() { this.children = []; }
    createEl(tag, options) {
      const child = new Element(tag, options);
      this.children.push(child);
      return child;
    }
    createDiv(cls) { return this.createEl("div", { cls }); }
  }
  const view = new DayView({}, {});
  view.contentEl = { ownerDocument: {} };
  view.routines = new Element("div");
  view.routineRow = (list, habit, day) => {
    assert.equal(day, date);
    list.createEl("div", { text: habit.title });
  };
  view.renderRoutines([
    { title: "Read", label: "Learning", time: "09:00" },
    { title: "Walk", label: "Health", time: "08:00" },
    { title: "Glossary", label: " learning ", time: "07:00" },
    { title: "Plan tomorrow" },
  ], date);
  assert.deepEqual(view.routines.children.map(({ children: [heading, list] }) => [
    heading.options.text, list.children.map((row) => row.options.text),
  ]), [["Health", ["Walk"]], ["Learning", ["Glossary", "Read"]], ["Unlabeled", ["Plan tomorrow"]]]);
  view.renderRoutines([{ title: "Plan tomorrow" }], date);
  assert.equal(view.routines.children[0].options.cls, "eventzoid-habit-list");
});

test("Day lists timed and all-day tasks below Habits and manages them in place", async () => {
  class Element {
    constructor(tag, options = {}) {
      this.tag = tag;
      this.options = options;
      this.children = [];
      this.events = {};
      this.ownerDocument = {};
      this.isConnected = true;
      this.style = { setProperty() {} };
    }
    focus() { this.focused = true; }
    showModal() { this.open = true; }
    close() { this.open = false; this.events.close(); }
    setText(text) { this.textContent = text; }
    remove() { this.isConnected = false; }
    setAttribute(name, val) { (this.options.attr ??= {})[name] = val; }
    contains() { return false; }
    empty() { this.children = []; }
    addClass() {}
    querySelector() { return null; }
    addEventListener(name, callback) { this.events[name] = callback; }
    createEl(tag, options) {
      const child = new Element(tag, options);
      this.children.push(child);
      return child;
    }
    createDiv(cls) { return this.createEl("div", { cls }); }
    createSpan(options) { return this.createEl("span", options); }
  }
  const dayKey = calendar.dateKey(new Date());
  const first = calendar.civilDate(dayKey);
  const after = calendar.addDays(first, 1);
  const yesterday = calendar.dateKey(calendar.addDays(first, -1));
  const late = { shadowId: "late", noteKey: "late", title: "Check tickets", relatedDay: yesterday,
    parentTaskId: "all-day", calendar: "Personal", allDay: true, taskDone: false };
  const events = calendar.visibleShadows([
    { id: "timed", title: "Meet Alex", start: dayKey + "T10:00", end: dayKey + "T11:00" },
    { id: "all-day", title: "Pack bags", allDay: true, start: dayKey, end: dayKey },
  ], first, after).map((event) => ({ ...event, taskCalendarId: "personal", calendar: "Personal", taskDone: false }));
  events.find((event) => event.shadowId === "timed").parentTaskId = "all-day";
  const actions = [];
  const app = { vault: { on() {} } };
  const plugin = {
    visibleLocalEvents: () => events,
    overdueTasks: () => [late, { ...late, shadowId: "done", noteKey: "done", taskDone: true }],
    includeDaySubtasks: (events) => late.taskDone ? events : [...events, late],
    visibleGoogleEvents: () => [],
    async setTaskChecked(id, checked) {
      actions.push(["complete", id, checked]);
      [...events, late].find((event) => event.shadowId === id).taskDone = checked;
    },
    eventEditorFor: () => ({
      editEvent: () => actions.push(["new"]),
      chooseScope: (event, action) => actions.push([action, event.title]),
    }),
    eventCard(row, event) { return row.createEl("button", { text: event.title }); },
  };
  const view = new DayView({ app }, plugin);
  view.contentEl = new Element("div");
  let tick;
  view.contentEl.ownerDocument.defaultView = { setInterval(callback) { tick = callback; } };
  view.registerInterval = () => {};
  view.registerEvent = () => {};
  await view.onOpen();
  const [dayTitle, previousDay, nextDay] = view.contentEl.children
    .find(el => el.options.cls === "eventzoid-day-main").children[0].children[0].children;
  assert.equal(dayTitle.options.text, "Day");
  assert.equal(previousDay.options.attr["aria-label"], "Previous day");
  assert.equal(nextDay.options.attr["aria-label"], "Next day");
  view.loadedDay = view.key = dayKey;
  view.renderAllDayEvents();
  const sections = view.sections.children.map(({ options }) => options.attr["aria-label"]);
  assert.deepEqual(sections, ["Daily notes", "All-day events", "Habits", "Projects", "Tasks"]);
  assert.equal(view.sections.children[0].children.some(({ tag }) => tag === "h3"), false);
  assert.equal(view.allDaySection.hidden, true);
  const tasks = view.sections.children.at(-1);
  assert.equal(tasks.children[1], view.overdue);
  assert.equal(tasks.children[2], view.taskList);
  assert.equal(view.overdue.tag, "details");
  assert.equal(view.overdue.hidden, false);
  assert.equal(view.overdueTitle.textContent, "Overdue · 1");
  assert.deepEqual(view.overdueRows.rows.map(row => row.event.shadowId), ["late"]);
  assert.deepEqual(view.taskRows.rows.map(row => row.event.shadowId), ["all-day", "timed"]);
  view.overdue.open = true;
  const firstNode = view.taskList.children[0];
  const [firstTask, branch] = firstNode.children;
  const [secondTask] = branch.children[0].children;
  assert.equal(firstTask.children[1].children[0].options.text, "Pack bags");
  assert.equal(secondTask.children[1].children[0].options.text, "Meet Alex");
  assert.equal(secondTask.children.length, 2);
  const [leading, surface] = secondTask.children;
  const [addSubtask, editTask] = surface.children[1].children;
  assert.equal(addSubtask.options.attr["aria-label"], "Add sub-task to Meet Alex");
  assert.equal(editTask.options.attr["aria-label"], "Edit task Meet Alex");
  const [check] = leading.children;
  check.checked = true;
  await check.events.change();
  assert.equal(view.taskList.children[0].children[1].children[0].children[0].children[0].children[0].checked, true);
  editTask.events.click();
  const taskToolbar = tasks.children[0];
  assert.equal(view.newButton.options.cls, "eventzoid-cta");
  assert.equal(taskToolbar.children[1].options.cls, "eventzoid-cta is-compact");
  const draft = view.taskRows.bottomComposer.input;
  draft.value = "Keep this task draft";
  taskToolbar.children[1].events.click();
  assert.deepEqual(actions.at(-1), ["new"]);
  view.leaf.view = view;
  let created;
  plugin.habits = {
    async listHabits() { return []; }, async getWindows() { return []; },
    async add(fields) { created = fields; },
  };
  await view.sections.children[2].children[0].children[1].events.click();
  const dialog = view.routineDialog;
  assert.equal(dialog.open, true);
  assert.equal(dialog.options.attr["aria-label"], "New habit");
  const form = dialog.children.find(el => el.tag === "form");
  const [name, description, label] = form.children;
  assert.equal(name.children[0].focused, true);
  name.children[0].value = "Stretch";
  description.value = "After breakfast";
  label.children[0].value = "Morning";
  await form.events.submit({ preventDefault() {} });
  assert.equal(created.day, dayKey);
  assert.equal(created.name, "Stretch");
  assert.equal(created.description, "After breakfast");
  assert.equal(created.label, "Morning");
  assert.deepEqual(created.weekdays, [0,1,2,3,4,5,6]);
  assert.equal(created.slots[0].time, null);
  assert.equal(view.routineDialog, null);
  assert.equal(draft.value, "Keep this task draft");
  assert.deepEqual(actions, [["complete", "timed", true], ["edit", "Meet Alex"], ["new"]]);
  view.taskRows.collapsedTasks.add(events.find((event) => event.shadowId === "all-day").noteKey);
  view.renderAllDayEvents();
  const [collapsed] = view.taskList.children;
  assert.equal(collapsed.children.length, 1);
  assert.equal(collapsed.children[0].children[0].children[1].options.text, "1");
  assert.equal(collapsed.children[0].children[1].children[0].options.text, "Pack bags");
  assert.equal(view.overdue.open, true);
  view.loadedDay = view.key = calendar.dateKey(after);
  view.renderAllDayEvents();
  assert.equal(view.overdue.hidden, true);
  view.loadedDay = view.key = dayKey;
  view.renderAllDayEvents();
  const lateCheck = view.overdueRows.rows[0].row.children[0].children[0];
  lateCheck.checked = true;
  await lateCheck.events.change();
  assert.equal(late.taskDone, true);
  assert.equal(view.overdue.hidden, true);
  assert.equal(view.overdueRows.rows.length, 0);

  let today = dayKey;
  const reads = [];
  plugin.habits = { today: () => today, async forDate(key) { reads.push(key); return []; } };
  view.loadedDay = view.key = calendar.dateKey(after);
  await view.refreshRoutines();
  assert.equal(view.routineSection.hidden, true);
  assert.deepEqual(reads, []);
  today = view.key;
  tick();
  assert.equal(view.routineSection.hidden, false);
  assert.deepEqual(reads, [today]);
  view.loadedDay = view.key = yesterday;
  await view.refreshRoutines();
  assert.equal(view.routineSection.hidden, false);
  assert.deepEqual(reads, [today, yesterday]);
});

test("Day notifies Week after loading another date and clearing the date on close", async () => {
  const files = new Map();
  const vault = {
    getAbstractFileByPath: (path) => files.get(path),
    read: async (file) => file.data,
    async create(path, data) {
      const file = new TFile(path, data);
      files.set(path, file);
      return file;
    },
  };
  const updates = [];
  const app = { vault };
  const view = new DayView({ app }, {
    app,
    async ensureNoteFolder() {},
    refreshDayHighlights: () => updates.push(view.loadedDay),
  });
  const element = { empty() {}, setText() {} };
  view.sections = view.newButton = view.allDaySection = {};
  view.allDayStatus = view.routines = view.routineStatus = view.heading = view.status = element;
  view.renderAllDayEvents = view.reloadGoogle = view.refreshRoutines = () => {};
  await view.setState({ day: "2026-12-10" });
  await view.setState({ day: "2026-12-11" });
  await view.onClose();
  assert.deepEqual(updates, ["2026-12-10", "2026-12-11", null]);
});

test("mobile keeps Inbox available and can retry a temporarily unavailable journal", async () => {
  const key = "2026-12-10";
  const file = new TFile("EventZoid Days/" + key + ".md", "Existing journal");
  let reads = 0;
  const app = { vault: {
    getAbstractFileByPath: () => file,
    async read() {
      if (++reads === 1) throw new Error("Downloading");
      return file.data;
    },
  } };
  const view = new DayView({ app }, { app, mobile: true, async ensureNoteFolder() {}, refreshDayHighlights() {} });
  const element = { empty() {}, setText() {} };
  view.sections = {};
  view.newButton = {};
  view.allDaySection = {};
  view.allDayStatus = view.routines = view.routineStatus = view.heading = view.status = element;
  view.renderAllDayEvents = view.refreshRoutines = () => {};
  await view.setState({ day: key });
  assert.equal(view.sections.hidden, true);
  assert.equal(view.newButton.disabled, false);
  await view.setState({ day: key });
  assert.equal(view.loadedDay, key);
  assert.equal(view.sections.hidden, false);
  assert.equal(view.file.data, "Existing journal");
});

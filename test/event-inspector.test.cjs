// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");

const document = {};

class Element {
  constructor(options = {}) {
    this.className = typeof options === "string" ? options : options.cls;
    this.attributes = options.attr;
    this.textContent = options.text ?? "";
    this.ownerDocument = document;
    this.children = [];
    this.listeners = new Map();
    this.isConnected = true;
    this.style = { setProperty(key, value) { this[key] = value; } };
    this.dataset = {};
    const classes = new Set(this.className?.split(" "));
    this.classList = { contains: cls => classes.has(cls), add: cls => classes.add(cls), remove: cls => classes.delete(cls) };
    this.value = "";
  }
  createEl(tag, options) {
    const element = new Element(options);
    element.tag = tag;
    element.parentElement = this;
    this.children.push(element);
    return element;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  empty() { this.children = []; this.textContent = ""; }
  contains() { return false; }
  append(element) { this.children.push(element); }
  prepend(element) { this.children.unshift(element); element.parentElement = this; }
  setText(text) { this.textContent = text; }
  focus() { this.focused = true; }
  scrollIntoView() {}
  compareDocumentPosition() { return 2; } // Task rows precede the bottom composer.
  get lastElementChild() { return this.children.at(-1); }
  setAttribute(name, value) { (this.attributes ??= {})[name] = value; }
  removeAttribute(name) { if (this.attributes) delete this.attributes[name]; }
  toggleAttribute(name, enabled) {
    if (enabled) this.setAttribute(name, "");
    else if (this.attributes) delete this.attributes[name];
  }
  toggleClass() {}
  addClass(...names) { names.forEach(name => this.classList.add(name)); }
  addEventListener(event, listener) { this.listeners.set(event, listener); }
  click() { return this.listeners.get("click")?.({ currentTarget: this, stopPropagation() {} }); }
  remove() { this.isConnected = false; }
}

function fixture(openBrowser = async () => {}) {
  class TFile {
    constructor(path) {
      this.path = path;
      this.basename = path.split("/").at(-1).slice(0, -3);
      this.extension = "md";
      this.stat = { ctime: 1 };
    }
  }
  class BasePlugin {
    async loadData() {}
    views = new Map();
    registerView(type, create) { this.views.set(type, create); }
    addCommand() {}
    addRibbonIcon() {}
    registerEvent() {}
  }
  const file = { path: "EventZoid Notes/2026-12-10/Trip.md", basename: "Trip" };
  const secondFile = { path: "EventZoid Notes/2026-12-10/Itinerary.md", basename: "Itinerary" };
  const editorActions = [];
  class MarkdownView {
    constructor(leaf) {
      this.leaf = leaf;
      this.editor = {
        lastLine: () => 4,
        setCursor: (line, ch) => editorActions.push(["cursor", line, ch]),
        focus: () => editorActions.push("focus"),
      };
    }
  }
  class ItemView { constructor(leaf) { this.leaf = leaf; this.contentEl = new Element(); } }
  class DayView extends ItemView {}
  const pluginModule = { exports: {} };
  const code = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  const dependencies = (name) => name === "obsidian" ?
    { ItemView, MarkdownView, Plugin: BasePlugin, TFile, addIcon() {}, setIcon() {} } : require(name);
  const taskOptions = { exports: {} }, taskComposer = { exports: {} }, taskList = { exports: {} };
  new Function("require", "module", "calendar", fs.readFileSync(path.join(__dirname, "../src/task-options.js"), "utf8"))(
    dependencies, taskOptions, calendar);
  const quickEntry = { exports: {} };
  new Function("require", "module", "calendar", "quickDates", "taskCalendars",
    fs.readFileSync(path.join(__dirname, "../src/quick-entry.js"), "utf8"))(
    dependencies, quickEntry, calendar, require("../src/quick-dates"), require("../src/task-calendars"));
  new Function("require", "module", "calendar", "taskOptions", "taskCalendars", "Node", "quickEntry",
    fs.readFileSync(path.join(__dirname, "../src/task-composer.js"), "utf8"))(
    dependencies, taskComposer, calendar, taskOptions.exports, require("../src/task-calendars"), { DOCUMENT_POSITION_FOLLOWING: 4 }, quickEntry.exports);
  new Function("require", "module", "calendar", "taskComposer", fs.readFileSync(path.join(__dirname, "../src/task-list.js"), "utf8"))(
    dependencies, taskList, calendar, taskComposer.exports);
  const inbox = { exports: {} };
  new Function("require", "module", "taskList", "calendar", fs.readFileSync(path.join(__dirname, "../src/inbox.js"), "utf8"))(
    dependencies, inbox, taskList.exports, calendar);
  const projects = { exports: {} };
  new Function("require", "module", "taskList", "calendar", "taskCalendars", fs.readFileSync(path.join(__dirname, "../src/projects.js"), "utf8"))(
    name => name === "electron" ? { shell: { openExternal: openBrowser } } : dependencies(name), projects, taskList.exports, calendar, require("../src/task-calendars"));
  const contacts = { exports: {} };
  new Function("require", "module", "projects", fs.readFileSync(path.join(__dirname, "../src/contacts.js"), "utf8"))(
    dependencies, contacts, projects.exports);
  const load = new Function("require", "module", "calendar", "taskList", "day", "google", "scratch", "weather", "habits", "hours",
    "taskCalendars", "pickers", "workspaces", "inbox", "noteTasks", "projects", "contacts", "brainDump", "home", "integrations", code + "\nreturn EventZoidView;");
  const WeekView = load(dependencies, pluginModule, calendar, taskList.exports,
    { DayView, TYPE_PROPERTY: "eventzoid-type" }, { GoogleCalendar: class {}, openBrowser }, {},
    { Weather: class {}, readWeatherLocation: () => null }, { RoutineStore: class {} }, {},
    require("../src/task-calendars"), {}, { readWorkspaces: () => [], registerWorkspaces() {} }, inbox.exports, require("../src/note-tasks"), projects.exports, contacts.exports, { register() {} }, { register() {} }, { register() {} });
  const Plugin = pluginModule.exports;
  const plugin = new Plugin();
  const actions = [];
  const leaves = [];
  const rootSplit = {};
  let active;
  function makeLeaf(parent, root = rootSplit, type = "empty") {
    const leaf = {
      parent, type, view: {},
      getRoot: () => root,
      getViewState: () => ({ state: { file: leaf.view.file?.path } }),
      async openFile(note, options) {
        assert.deepEqual(options, { active: true, state: { mode: "source" } });
        leaf.type = "markdown";
        const editor = new MarkdownView(leaf);
        editor.containerEl = leaf.view.containerEl;
        editor.file = note;
        leaf.view = editor;
      },
    };
    leaf.containerEl = {
      ownerDocument: document,
      getBoundingClientRect: () => ({
        ...parent, width: parent.right - parent.left, height: parent.bottom - parent.top,
      }),
    };
    leaf.view.containerEl = leaf.containerEl;
    leaves.push(leaf);
    return leaf;
  }
  const workspace = {
    rootSplit,
    onLayoutReady() {},
    iterateRootLeaves: (fn) => leaves.filter((leaf) => leaf.getRoot() === rootSplit).forEach(fn),
    getLeavesOfType: (type) => leaves.filter((leaf) => leaf.type === type),
    createLeafBySplit(origin, direction, before) {
      actions.push(["split", origin, direction, before]);
      const { left, right, top, bottom } = origin.parent;
      const middle = (left + right) / 2;
      origin.parent.right = middle;
      return makeLeaf({ left: middle, right, top, bottom });
    },
    getLeaf(paneType) {
      actions.push(["tab", active, paneType]);
      return makeLeaf(active.parent);
    },
    setActiveLeaf(leaf) { active = leaf; },
    async revealLeaf(leaf) { actions.push(["reveal", leaf]); },
  };
  plugin.app = { workspace };
  const group = { left: 0, right: 1000, top: 0, bottom: 600 };
  const week = makeLeaf(group);
  week.view = new WeekView(week, plugin);
  week.view.containerEl = week.containerEl;
  const day = makeLeaf(group);
  day.view = new DayView(day);
  day.view.containerEl = day.containerEl;
  day.view.plugin = plugin;
  return { plugin, week, day, file, secondFile, editorActions, actions, makeLeaf, TFile, TaskList: taskList.exports.TaskList };
}

const date = "2026-12-10";
const event = {
  title: "Trip", noteKey: "trip", calendar: "Holiday", source: "google", allDay: true,
  startMs: Date.parse(`${date}T00:00:00`), endMs: Date.parse("2026-12-11T00:00:00"),
};
function find(element, predicate) {
  if (predicate(element)) return element;
  return element.children.map((child) => find(child, predicate)).find(Boolean);
}

test("event details pair labels with values and omit empty fields when switching events", async () => {
  const { plugin, week } = fixture();
  plugin.notesFor = () => [];
  const location = "Restaurant, 30 Carrer de la Marina, Barcelona";
  await plugin.showEventNotes({ ...event, location, description: "  " }, date, week);
  const details = () => find(week.view.eventInspector.context, node => node.tag === "dl").children;
  assert.deepEqual(details().map(node => node.tag), ["dt", "dd", "dt", "dd", "dt", "dd"]);
  const [calendarLabel, calendarValue, when, time, place, address] = details();
  assert.equal(calendarLabel.textContent, "Calendar");
  assert.equal(calendarValue.children[1].textContent, "Holiday");
  assert.equal(when.textContent, "When");
  assert.match(time.textContent, /All-day/);
  assert.equal(place.textContent, "Location");
  assert.equal(address.textContent, location);
  await plugin.showEventNotes({ ...event, source: "zoho", location: "   ", allDay: false }, date, week);
  assert.deepEqual(details().filter(node => node.tag === "dt").map(node => node.textContent), ["Calendar", "When"]);
});

test("the toolbar below the event card shows and dispatches only available actions", async () => {
  const calls = [];
  const { plugin, week } = fixture(async (url) => { calls.push(["meeting", url]); });
  plugin.notesFor = () => [];
  plugin.google = { canCreateEvents: () => true };
  plugin.openRescheduleDialog = (_panel, current, _proposed, options) => calls.push(["reschedule", current.title, options.initiator]);
  plugin.openTaskSource = async (id) => { calls.push(["source", id]); };
  plugin.eventEditorFor = () => ({
    chooseScope: (current, action) => calls.push([action, current.title]),
    editGoogleDetails: (current) => calls.push(["edit Google", current.eventId]),
    confirmDeleteGoogleEvent: (current) => calls.push(["delete Google", current.eventId]),
  });
  const toolbar = () => find(week.view.eventInspector.panel, (element) => element.attributes?.["aria-label"] === "Event actions");
  const labels = () => toolbar().children.map((button) => button.attributes["aria-label"]);

  const meeting = {
    ...event, meeting: "https://example.com/call", googleLink: "https://calendar.google.com/calendar/event?eid=fixture",
    calendarId: "work", eventId: "meeting", etag: "revision", calendarWritable: true, timeWritable: true,
  };
  await plugin.showEventNotes(meeting, date, week);
  const [card, actions, notes] = week.view.eventInspector.context.children;
  assert.equal(card.className, "eventzoid-sidebar-event");
  assert.equal(actions, toolbar());
  assert.equal(notes.attributes["aria-label"], "Event notes");
  assert.deepEqual(labels(), ["Join meeting", "Reschedule", "Open in Google Calendar", "Edit Google event", "Delete Google event"]);
  const [join, reschedule, openGoogle, editGoogle, deleteGoogle] = toolbar().children;
  assert.deepEqual(actions.children.map(button => button.children[1]?.textContent), ["Join", "Reschedule", "Open", "Edit", undefined]);
  assert.equal(deleteGoogle.attributes.title, "Delete Google event");
  await join.click();
  reschedule.click();
  await openGoogle.click();
  editGoogle.click();
  deleteGoogle.click();
  assert.deepEqual(calls.splice(0), [
    ["meeting", meeting.meeting], ["reschedule", meeting.title, reschedule],
    ["meeting", meeting.googleLink], ["edit Google", meeting.eventId], ["delete Google", meeting.eventId],
  ]);
  await plugin.showEventNotes({ ...meeting, calendarWritable: false }, date, week);
  assert.deepEqual(labels(), ["Join meeting", "Open in Google Calendar"]);

  await plugin.showEventNotes({ ...event, meeting: "http://example.com/call" }, date, week);
  assert.equal(toolbar(), undefined);

  const record = { id: "local", title: "Test a task", allDay: true, start: date, end: date };
  plugin.taskStore = { entries: new Map([[record.id, {
    record, status: " ", calendar: { id: "calendar-id", name: "Personal" },
  }]]) };
  const day = calendar.civilDate(date);
  const [task] = calendar.visibleShadows([record], day, calendar.addDays(day, 1));
  await plugin.showEventNotes(plugin.decorateLocalEvent(task), date, week);
  assert.deepEqual(labels(), ["Reschedule", "Open task", "Cancel task", "Edit task event", "Delete task event"]);
  const [, source, , edit, remove] = toolbar().children;
  assert.match(remove.className, /\bis-destructive\b/);
  await source.click();
  edit.click();
  remove.click();
  assert.deepEqual(calls, [["source", record.id], ["edit", record.title], ["delete", record.title]]);
});

test("Day shows off-date and unscheduled descendants, while Inbox shows only unscheduled tasks", () => {
  const { plugin } = fixture();
  const category = { id: "personal", name: "Personal", isPrivate: false };
  const parent = { id: "parent", title: "Plan", start: date + "T10:00", end: date + "T11:00" };
  const later = { id: "later", title: "Book", start: "2026-12-14T10:00", end: "2026-12-14T11:00" };
  const undated = { id: "undated", title: "Draft", start: null, end: null };
  const unrelated = { id: "unrelated", title: "Other", start: null, end: null };
  plugin.shadows = [];
  plugin.taskVisibility = {};
  plugin.taskStore = { entries: new Map([
    [parent.id, { record: parent, editableRecord: parent, calendar: category }],
    [later.id, { record: later, editableRecord: later, calendar: category, parentId: parent.id }],
    [undated.id, { record: null, editableRecord: undated, calendar: category, parentId: later.id }],
    [unrelated.id, { record: null, editableRecord: unrelated, calendar: category }],
  ]) };
  const today = calendar.civilDate(date);
  const calendarEvents = plugin.visibleLocalEvents(today, calendar.addDays(today, 1));
  assert.deepEqual(calendarEvents.map(({ shadowId }) => shadowId), [parent.id]);
  const [shownParent, shownLater, shownUndated] = plugin.includeDaySubtasks(calendarEvents, today);
  assert.equal(shownParent.title, parent.title);
  assert.equal(shownLater.relatedDay, "2026-12-14");
  assert.equal(shownLater.parentTaskId, parent.id);
  assert.equal(shownUndated.taskUnscheduled, true);
  assert.equal(shownUndated.parentTaskId, later.id);
  assert.deepEqual(plugin.inboxTasks().tasks.map(({ shadowId }) => shadowId), [undated.id, unrelated.id]);
  category.isPrivate = true;
  assert.deepEqual(plugin.inboxTasks(), { tasks: [], completedCount: 0 });
});

test("Upcoming excludes completed trees from dates and overdue while retaining partially done families", () => {
  const { plugin } = fixture();
  const personal = { id: "personal", name: "Personal" };
  const hidden = { id: "hidden", name: "Hidden", isPrivate: true };
  const entries = [
    ["past", "2026-12-09", personal, " "],
    ["done", "2026-12-09", personal, "x"],
    ["today", date, personal, " "],
    ["tomorrow", "2026-12-11", personal, " "],
    ["private", date, hidden, " "],
  ].map(([id, day, category, status]) => {
    const record = { id, title: id, allDay: true, start: day, end: day };
    return [id, { record, editableRecord: record, calendar: category, status, treeDone: status === "x" }];
  });
  entries.push(["draft", {
    record: null, editableRecord: { id: "draft", title: "Draft" }, calendar: personal, status: "x", treeDone: false, parentId: "past",
  }]);
  plugin.taskStore = { entries: new Map(entries) };
  plugin.taskVisibility = {};
  const today = calendar.civilDate(date);
  const summarize = ({ overdue, groups }) => [
    overdue.map(({ shadowId }) => shadowId),
    [...groups].map(([key, tasks]) => [key, tasks.map(({ shadowId }) => shadowId)]),
  ];
  const initial = plugin.upcomingTasks(today, 3);
  assert.deepEqual(summarize(initial), [["past", "draft"], [
    [date, ["today"]], ["2026-12-11", ["tomorrow"]], ["2026-12-12", []],
  ]]);
  assert.equal(initial.overdue[1].taskDone, true);

  for (const id of ["past", "today", "draft"]) Object.assign(plugin.taskStore.entries.get(id), { status: "x", treeDone: true });
  const completed = plugin.upcomingTasks(today, 3);
  assert.deepEqual(summarize(completed), [[], [
    [date, []], ["2026-12-11", ["tomorrow"]], ["2026-12-12", []],
  ]]);
});

test("Upcoming date drops take priority over nesting and preserve timed tasks and repeat scope", async () => {
  const plugin = await projectsFixture();
  const view = plugin.views.get("eventzoid-inbox")({});
  view.upcomingPanel = new Element();
  const past = view.createUpcomingGroup();
  const today = view.createUpcomingGroup(date);
  const tomorrow = view.createUpcomingGroup("2026-12-11");
  const category = { id: "work", name: "Work" };
  const late = { id: "late", title: "Call", start: "2026-12-09T14:15", end: "2026-12-09T15:00" };
  const daily = { id: "daily", title: "Read", start: date, end: date, allDay: true, repeat: { type: "daily" } };
  const other = { id: "other", title: "Plan", start: date, end: date, allDay: true };
  for (const record of [late, daily, other]) {
    plugin.taskStore.entries.set(record.id, { record, editableRecord: record, calendar: category, status: " " });
  }
  plugin.taskStore.entries.set("draft", { editableRecord: { id: "draft", title: "Agenda", projectId: "work" },
    calendar: category, parentId: "other", status: " " });
  plugin.taskStore.parentOptions = () => [...plugin.taskStore.entries.values()];
  plugin.eventCard = surface => surface.createDiv("card");
  let saved, dialog, moved;
  plugin.updateLocalEvent = (event, _, update) => { saved = update(plugin.taskStore.entries.get(event.shadowId).editableRecord); };
  plugin.openRescheduleDialog = (...args) => { dialog = args; };
  plugin.moveTask = (...args) => { moved = args; };
  const { overdue, groups } = plugin.upcomingTasks(calendar.civilDate(date), 2);
  past.taskRows.render(overdue);
  today.taskRows.render(groups.get(date), date);
  const start = node => {
    const pointer = { dataTransfer: { types: [], setData(type) { this.types.push(type); } },
      preventDefault() {}, stopPropagation() {}, clientX: 60, clientY: 10 };
    find(node.row, el => el.className === "card").listeners.get("dragstart")(pointer);
    return pointer;
  };
  const drag = start(past.taskRows.rows[0]);
  const target = today.taskRows.rows[1].row;
  target.getBoundingClientRect = () => ({ top: 0, height: 20 });
  await target.listeners.get("drop")(drag);
  assert.equal(moved, undefined);
  today.element.listeners.get("dragover")(drag);
  assert.equal(today.element.classList.contains("is-date-target"), true);
  await today.element.listeners.get("drop")(drag);
  assert.equal(today.element.classList.contains("is-date-target"), false);
  assert.deepEqual([saved.start, saved.end], [date + "T14:15", date + "T15:00"]);
  const repeat = start(today.taskRows.rows[0]);
  await tomorrow.element.listeners.get("drop")(repeat);
  assert.equal(dialog[1].occurrence, date);
  assert.equal(dialog[2].start, "2026-12-11");
  assert.equal(dialog[3].dropDay, "2026-12-11");
  const reorder = start(today.taskRows.rows[0]);
  await target.listeners.get("drop")({ ...reorder, clientY: 1 });
  assert.deepEqual(moved, ["daily", "other", "before"]);
  const undated = start(today.taskRows.rows[2]);
  tomorrow.element.listeners.get("dragover")(undated);
  tomorrow.element.listeners.get("dragleave")({ relatedTarget: null });
  assert.equal(tomorrow.element.classList.contains("is-date-target"), false);
  await tomorrow.element.listeners.get("drop")(undated);
  assert.deepEqual(saved, { id: "draft", title: "Agenda", projectId: "work",
    allDay: true, start: "2026-12-11", end: "2026-12-11" });
});

test("private calendars disappear from the visible schedule and close their open inspector", async () => {
  const { plugin, week, file } = fixture();
  const record = {
    id: "task-id", title: "Confidential title", location: "Confidential location",
    start: date + "T10:00", end: date + "T11:00",
  };
  plugin.shadows = [];
  plugin.taskVisibility = {};
  plugin.taskStore = { entries: new Map([[record.id, {
    record, status: "x", calendar: { id: "calendar-id", name: "Confidential calendar", isPrivate: true },
  }]]) };
  plugin.notesFor = () => [file];
  const day = calendar.civilDate(date);
  const visible = () => plugin.visibleLocalEvents(day, calendar.addDays(day, 1));
  assert.deepEqual(visible(), []);

  plugin.showPrivateTaskCalendars = true;
  const [revealed] = visible();
  assert.equal(revealed.title, record.title);
  await plugin.showEventNotes(revealed, date, week);
  const inspector = week.view.eventInspector;
  assert.ok(find(inspector.panel, (element) => element.textContent === record.title));
  assert.ok(find(inspector.panel, (element) => element.className === "eventzoid-sidebar-note-open"));

  plugin.showPrivateTaskCalendars = false;
  assert.deepEqual(visible(), []);
  assert.equal(plugin.canReschedule(revealed), false);
  inspector.renderContext();
  assert.equal(inspector.panel.hidden, true);
  assert.equal(find(inspector.panel, (element) => /Confidential/.test(element.textContent)), undefined);
  assert.equal(find(inspector.panel, (element) => element.className === "eventzoid-sidebar-note-open"), undefined);
  assert.equal(find(inspector.panel, (element) => element.attributes?.["aria-label"] === "Open task"), undefined);
});

test("event notes open in a right split and closing details leaves the note tabs open", async () => {
  const { plugin, week, day, file, secondFile, editorActions, actions } = fixture();
  plugin.notesFor = () => [file];
  plugin.createDatedNote = async () => secondFile;
  const trigger = new Element();
  await plugin.showEventNotes(event, date, week, trigger);
  await plugin.showEventNotes({ ...event, title: "Holiday", noteKey: "holiday" }, date, day);
  const weekInspector = week.view.eventInspector;
  const dayInspector = day.view.eventInspector;
  assert.ok(week.view.contentEl.children.includes(weekInspector.panel));
  assert.ok(day.view.contentEl.children.includes(dayInspector.panel));
  assert.notEqual(weekInspector, dayInspector);

  await find(weekInspector.panel, (element) => element.className === "eventzoid-sidebar-note-open").click();
  const [first] = plugin.app.workspace.getLeavesOfType("markdown");
  assert.deepEqual(actions, [["split", week, "vertical", false], ["reveal", first]]);
  assert.equal(first.view.file, file);
  assert.equal(weekInspector.panel.hidden, false);

  await find(weekInspector.panel, (element) => element.attributes?.["aria-label"] === "New note · Event notes").click();
  const [, second] = plugin.app.workspace.getLeavesOfType("markdown");
  assert.deepEqual(actions.slice(-2), [["tab", first, "tab"], ["reveal", second]]);
  assert.equal(second.parent, first.parent);
  assert.equal(second.view.file, secondFile);
  assert.deepEqual(editorActions, ["focus", ["cursor", 4, 0], "focus"]);

  weekInspector.hide();
  assert.equal(trigger.focused, true);
  assert.equal(weekInspector.panel.hidden, true);
  assert.equal(dayInspector.panel.hidden, false);

  await dayInspector.openNote(file);
  assert.deepEqual(actions.slice(-1), [["reveal", first]]);
  dayInspector.dispose();
  assert.equal(dayInspector.panel.isConnected, false);
  assert.deepEqual(plugin.app.workspace.getLeavesOfType("markdown"), [first, second]);
});

test("event notes use the closest visible pane to the right in the main split", async () => {
  const { plugin, week, file, actions, makeLeaf } = fixture();
  plugin.notesFor = () => [file];
  week.parent.right = 520;
  week.parent.bottom = 300;
  makeLeaf({ left: 0, right: 520, top: 300, bottom: 600 });
  makeLeaf({ left: 525, right: 715, top: 0, bottom: 300 }, {});
  makeLeaf({ left: 550, right: 740, top: 320, bottom: 600 });
  const hidden = makeLeaf({ left: 530, right: 720, top: 0, bottom: 300 });
  hidden.containerEl.getBoundingClientRect = () => ({ width: 0, height: 0 });
  const right = makeLeaf({ left: 540, right: 740, top: 0, bottom: 310 });
  makeLeaf({ left: 750, right: 1000, top: 0, bottom: 305 });

  await plugin.showEventNotes(event, date, week);
  await week.view.eventInspector.openNote(file);
  const [leaf] = plugin.app.workspace.getLeavesOfType("markdown");
  assert.deepEqual(actions, [["tab", right, "tab"], ["reveal", leaf]]);
  assert.equal(leaf.parent, right.parent);
});

test("renaming a new recurring event note keeps it in its sidebar list before the new path is cached", async () => {
  const { plugin, week, TFile } = fixture();
  const cache = new Map();
  const events = new Map();
  const on = (name, handler) => events.set(name, [...(events.get(name) ?? []), handler]);
  plugin.app.vault = { on, getMarkdownFiles: () => [] };
  plugin.app.metadataCache = { on, getFileCache: (file) => cache.get(file.path) ?? null };
  await plugin.onload();
  const recurring = { ...event, seriesNoteKey: "trip-series" };
  await plugin.showEventNotes(recurring, date, week);
  const inspector = week.view.eventInspector;
  plugin.ensureNoteFolder = async () => {};
  plugin.redraw = () => inspector.renderContext();
  const cases = [
    { title: "This time", key: recurring.noteKey, type: "This occurrence", name: "Travel plans" },
    { title: "Series", key: recurring.seriesNoteKey, type: "Series", name: "Trip checklist" },
  ];

  for (const { title, key, type, name } of cases) {
    const section = () => find(inspector.panel, (element) => element.attributes?.["aria-label"] === title);
    const created = new TFile("EventZoid Notes/2026-12-10/Untitled note.md");
    plugin.createUniqueFile = async (folder, basename, extension, content) => {
      assert.ok(content.includes(`eventzoid-event: "${key}"`));
      assert.ok(content.includes(`eventzoid-type: "${type}"`));
      return created;
    };
    const add = find(section(), (element) => element.attributes?.["aria-label"] === "New note · " + title);
    assert.equal(add.children[0].attributes["aria-hidden"], "true");
    assert.equal(add.children[1].textContent, "Note");
    await add.click();
    assert.ok(find(section(), (element) => element.className === "eventzoid-sidebar-note-name" &&
      element.textContent === "Untitled note"));

    const oldPath = created.path;
    created.basename = name;
    created.path = `EventZoid Notes/2026-12-10/${name}.md`;
    for (const listener of events.get("rename")) listener(created, oldPath);
    assert.deepEqual(plugin.notesFor(date, key), [created]);
    assert.ok(find(section(), (element) => element.className === "eventzoid-sidebar-note-name" &&
      element.textContent === name));

    const edited = { frontmatter: { "eventzoid-type": type, "eventzoid-date": date } };
    cache.set(created.path, edited);
    for (const listener of events.get("changed")) listener(created, "", edited);
    assert.deepEqual(plugin.notesFor(date, key), []);
    assert.ok(find(section(), (element) => element.textContent === "No notes yet."));
  }
});

test("task details show nested subtasks after notes and a primary New note button", async () => {
  const { plugin, week } = fixture();
  plugin.notesFor = () => [];
  plugin.taskVisibility = {};
  const category = { id: "work", name: "Work" };
  const root = { id: "root", title: "Plan", allDay: true, start: date, end: date };
  const child = { id: "child", title: "Book", allDay: true, start: "2026-12-14", end: "2026-12-14" };
  const draft = { id: "draft", title: "Write", start: null, end: null };
  plugin.taskStore = { entries: new Map([
    [root.id, { record: root, editableRecord: root, calendar: category, status: "/" }],
    [child.id, { record: child, editableRecord: child, calendar: category, parentId: root.id, inProgress: true }],
    [draft.id, { record: null, editableRecord: draft, calendar: category, parentId: child.id, status: "x" }],
  ]) };
  const day = calendar.civilDate(date);
  const [event] = calendar.visibleShadows([root], day, calendar.addDays(day, 1));
  await plugin.showEventNotes(plugin.decorateLocalEvent(event), date, week);
  const inspector = week.view.eventInspector;
  const [, actions, notes, subtasks] = inspector.context.children;
  assert.equal(actions.attributes["aria-label"], "Event actions");
  assert.equal(notes.attributes["aria-label"], "Event notes");
  assert.equal(notes.children[0].children[1].className, "eventzoid-cta");
  assert.equal(subtasks.attributes["aria-label"], "Subtasks");
  const [first, second] = inspector.subtasks.rows;
  assert.equal(first.event.shadowId, "child");
  assert.equal(second.parent, first);
  assert.equal(first.row.children[0].children[0].indeterminate, true);
  assert.equal(second.row.children[0].children[0].checked, true);
  inspector.renderContext();
  assert.equal(inspector.subtasks.rows.length, 2);
});

test("Inbox resolves completed tasks only while expanded and releases rows on collapse", async () => {
  const plugin = await projectsFixture();
  plugin.taskVisibility = {};
  const category = { id: "work", name: "Work" };
  const entries = new Map();
  for (let n = 0; n < 110; n++) {
    const record = { id: "task-" + n, title: "Task " + n, allDay: true, start: date, end: date };
    entries.set(record.id, { record, editableRecord: record, calendar: category, status: "x", treeDone: true });
  }
  entries.set("open", { record: null, editableRecord: { id: "open", title: "Open" }, status: " ", calendar: category, treeDone: false });
  plugin.taskStore = { entries, calendars: [category] };
  plugin.eventCard = surface => surface.createDiv();
  let resolved = 0;
  const related = plugin.relatedTaskEvent.bind(plugin);
  plugin.relatedTaskEvent = (...args) => { resolved++; return related(...args); };
  const view = plugin.views.get("eventzoid-inbox")({});
  await view.onOpen();
  const { element, list } = view.completed;
  assert.equal(element.open, false);
  assert.equal(element.children[0].textContent, "Completed · 110");
  assert.equal(resolved, 0);
  assert.deepEqual(view.taskRows.rows.map(row => row.event.shadowId), ["open"]);
  view.taskRows.bottomComposer.input.value = "Keep this draft";
  element.open = true;
  element.listeners.get("toggle")();
  assert.equal(resolved, 110);
  assert.equal(list.children.length, 110);
  element.open = false;
  element.listeners.get("toggle")();
  view.render();
  assert.equal(resolved, 110);
  assert.equal(list.children.length, 0);
  assert.equal(view.taskRows.rows.length, 1);
  assert.equal(view.taskRows.bottomComposer.input.value, "Keep this draft");
  category.isPrivate = true;
  view.render();
  assert.equal(element.hidden, true);
  assert.deepEqual(plugin.inboxTasks(), { tasks: [], completedCount: 0 });
});

test("Tags excludes completed trees and checked notes but keeps checked children in active trees", () => {
  const { plugin, day, TaskList } = fixture();
  const visible = { id: "a", name: "Studio" };
  const entry = (id, title, extras = {}) => {
    const editableRecord = { id, title, start: null, end: null, ...extras };
    return [id, { editableRecord, record: editableRecord.start ? editableRecord : null, calendar: visible }];
  };
  const base = { allDay: true, start: date, end: date };
  plugin.taskVisibility = { hidden: false };
  plugin.taskStore = { entries: new Map([
    entry("parent", "Plan #Studio", base),
    entry("draft", "Export #studio #music"),
    entry("sibling", "Listen #mix"),
    entry("series", "Practice #music", { ...base, repeat: { type: "daily", until: "2026-12-14" },
      exceptions: { [date]: { ...base, title: "Practice #lesson" } } }),
    entry("secret", "Secret #private #music"),
    entry("hidden", "Hidden #hidden #music"),
    entry("done", "Done #archive #music", base),
  ]) };
  const entries = plugin.taskStore.entries;
  entries.get("secret").calendar = { id: "b", isPrivate: true };
  entries.get("hidden").calendar = { id: "hidden" };
  entries.get("done").treeDone = true;
  plugin.noteTasks = { events: () => [{ shadowId: "note", tags: ["past", "music"], taskTreeDone: true }] };
  assert.equal(plugin.inboxTasks().completedCount, 2);
  assert.equal(plugin.inboxTasks(true).tasks.filter(event => event.taskTreeDone).length, 2);
  assert.deepEqual(plugin.taskTagNames({ includeCompleted: true }), ["archive", "lesson", "mix", "music", "past", "studio"]);
  entries.get("draft").status = "x";
  entries.get("draft").parentId = "parent";
  entries.get("sibling").parentId = "parent";
  assert.deepEqual(plugin.taskTagNames(), ["lesson", "mix", "music", "studio"]);
  assert.deepEqual(plugin.taggedTasks("STUDIO").map(t => t.shadowId), ["parent", "draft"]);
  assert.deepEqual(plugin.taggedTasks("music").map(t => t.shadowId), ["draft", "series"]);
  assert.equal(plugin.taggedTasks("lesson")[0].occurrence, date);
  assert.equal(plugin.taggedTasks().length, 4);
  assert.equal(plugin.taggedTasks("studio")[1].taskDone, true);
  plugin.notesFor = () => [];
  const list = new Element();
  const rows = new TaskList(day.view, list, () => {}, list, { deferComposer: true, flat: true });
  rows.render(plugin.taggedTasks("studio"));
  assert.equal(list.children.length, 2);
  assert.ok(rows.rows.every(node => !node.parent && !node.children.length));
  assert.equal(find(list, node => node.attributes?.["data-task-branch"]), undefined);
  assert.equal(find(list, node => node.attributes?.title === "Add sub-task"), undefined);
  entries.get("series").history = [{ day: date }];
  assert.deepEqual(plugin.taggedTasks("lesson"), []);
  assert.deepEqual(plugin.taskTagNames(), ["mix", "music", "studio"]);
  const { groups } = plugin.upcomingTasks(calendar.civilDate(date), 2);
  assert.deepEqual(groups.get(date).map(task => task.shadowId), ["parent", "draft", "sibling"]);
  assert.deepEqual(groups.get("2026-12-11").map(task => task.shadowId), ["series"]);
});

test("Day shows a clickable parent and opens a single description editor on demand", async () => {
  const { plugin, day } = fixture();
  plugin.taskVisibility = {};
  plugin.notesFor = () => [];
  const category = { id: "personal", name: "Personal" };
  const parent = { id: "root", title: "Plan", start: null, end: null };
  const child = { id: "child", title: "Record #music", description: "First <take>\nSecond take", start: null, end: null };
  plugin.taskStore = { entries: new Map([
    [parent.id, { editableRecord: parent, calendar: category, bullets: [] }],
    [child.id, { editableRecord: child, calendar: category, parentId: parent.id,
      bullets: child.description.split("\n").map(text => ({ text })) }],
  ]) };
  await plugin.showEventNotes(plugin.unscheduledTaskEvent(plugin.taskStore.entries.get(child.id)), date, day);
  const inspector = day.view.eventInspector;
  const [above, header] = inspector.context.children;
  assert.equal(above.attributes["aria-label"], "Parent task");
  assert.equal(find(above, node => node.attributes?.type === "checkbox"), undefined);
  assert.equal(header.children[0].textContent, "Record");
  const details = find(header, node => node.tag === "dl").children;
  assert.equal(details[details.findIndex(node => node.textContent === "When") + 1].textContent, "Unscheduled");
  assert.ok(details.some(node => node.tag === "dt" && node.textContent === "Description"));
  assert.equal(find(header, node => node.tag === "textarea"), undefined);
  assert.equal(find(header, node => node.className === "eventzoid-description").textContent, child.description);
  const button = name => find(inspector.context, node => node.attributes?.["aria-label"] === name);
  const input = () => find(inspector.context, node => node.tag === "textarea");
  button("Edit description").click();
  assert.equal(input().value, child.description);
  input().value = "Discard this";
  find(inspector.context, node => node.textContent === "Cancel").click();
  assert.equal(input(), undefined);
  assert.equal(find(inspector.context, node => node.className === "eventzoid-description").textContent, child.description);
  await button("Plan").click();
  assert.equal(inspector.event.shadowId, parent.id);
  assert.equal(find(inspector.context, node => node.textContent === "Description"), undefined);
  assert.equal(input(), undefined);
  plugin.taskStore.editDescription = async (record, occurrence, text) => {
    assert.equal(record, parent);
    assert.equal(occurrence, null);
    record.description = text;
  };
  plugin.refreshTaskCalendars = async () => inspector.renderContext();
  button("Add description").click();
  input().value = "Part one\nPart two";
  inspector.renderContext();
  assert.equal(input().value, "Part one\nPart two");
  await find(inspector.context, node => node.textContent === "Save").click();
  assert.equal(input(), undefined);
  assert.equal(find(inspector.context, node => node.className === "eventzoid-description").textContent, "Part one\nPart two");
});

async function projectsFixture(data = {}) {
  const { plugin } = fixture();
  plugin.app.vault = { on() {}, getMarkdownFiles: () => [] };
  plugin.app.metadataCache = { on() {} };
  plugin.loadData = async () => structuredClone(plugin.saved ?? data);
  plugin.saveData = async state => { plugin.saved = structuredClone(state); };
  await plugin.onload();
  return plugin;
}

test("project CRUD, pin limit and links survive queued settings writes and reload", async () => {
  const plugin = await projectsFixture();
  const projects = plugin.projects;
  const fields = { title: " FHIR ", description: "Resources\nProfiles", tracker: "https://example.org/epic/12", pinned: true };
  await Promise.all(["Music", "Scrum", " FHIR "].map(title => projects.save(null, { ...fields, title })));
  const [first] = projects.records;
  assert.equal(first.title, "FHIR");
  await assert.rejects(projects.save(null, { ...fields, title: "Fourth" }), /Unpin/);
  await projects.save(first, { ...fields, pinned: false, title: "FHIR basics" });
  await assert.rejects(projects.remove(first), /changed/);
  await projects.save(null, { ...fields, title: "Fourth" });
  await plugin.saveGoogleVisibility({ primary: false });
  const restored = await projectsFixture(plugin.saved);
  assert.deepEqual(restored.projects.find(first.id), { ...first, title: "FHIR basics", pinned: false });
  assert.equal(restored.projects.records.filter(p => p.pinned).length, 3);
  await restored.projects.remove(restored.projects.find(first.id));
  assert.equal(restored.saved.projects.length, 3);
  assert.equal(restored.projects.find(first.id), undefined);
});

test("project colors stay within the preset palette and survive pinning, reload and reset", async () => {
  const plugin = await projectsFixture({ projects: [
    { id: "studio", title: "Studio" }, { id: "unknown", title: "Unknown", color: "red" },
  ] });
  const project = plugin.projects.find("studio");
  assert.equal(project.color, "");
  assert.equal(plugin.projects.find("unknown").color, "");
  await plugin.projects.save(project, { ...project, color: "#459F9A" });
  const colored = plugin.projects.find("studio");
  await plugin.projects.save(colored, { ...colored, pinned: true });
  const restored = await projectsFixture(plugin.saved);
  const pinned = restored.projects.find("studio");
  assert.equal(pinned.color, "#459F9A");
  assert.equal(pinned.pinned, true);
  const view = restored.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  view.edit(pinned);
  const palette = find(view.scroller, el => el.tag === "fieldset");
  const swatches = palette.children.filter(el => el.attributes?.type === "radio");
  assert.equal(new Set(swatches.map(el => el.attributes.value)).size, 18);
  assert.equal(find(palette, el => el.checked).attributes.title, "Teal");
  assert.equal(find(view.scroller, el => el.attributes?.type === "color"), undefined);
  await restored.projects.save(pinned, { ...pinned, color: "#75D3AC" });
  assert.equal(restored.projects.find("studio").color, "#75D3AC");
  await restored.projects.save(restored.projects.find("studio"), { ...pinned, color: "" });
  assert.equal(restored.projects.find("studio").color, "");
});

test("pinning preserves existing notes without creating activity metadata", async () => {
  const original = { id: "m", title: "Music", nextMove: "Bounce", leftOff: "Mixed" };
  const plugin = await projectsFixture({ projects: [original] });
  const project = plugin.projects.find("m");
  await plugin.projects.save(project, { ...project, pinned: true });
  const saved = plugin.saved.projects[0];
  assert.equal(saved.pinned, true);
  assert.equal(saved.nextMove, original.nextMove);
  assert.equal(saved.leftOff, original.leftOff);
  assert.equal("updatedAt" in saved, false);
});

test("a task's project shortcut opens details and leaves an existing edit form alone", async () => {
  const project = { id: "map", title: "Barcelona sound map" };
  const plugin = await projectsFixture({ projects: [project] });
  const workspace = plugin.app.workspace;
  const type = "eventzoid-projects";
  const makeLeaf = () => {
    const leaf = { getViewState: () => ({ type }), async loadIfDeferred() {} };
    leaf.view = plugin.views.get(type)(leaf);
    leaf.view.scroller = new Element();
    leaf.view.render = () => { leaf.rendered = leaf.view.selected; };
    return leaf;
  };
  const editor = makeLeaf(), details = makeLeaf();
  editor.view.editing = true;
  workspace.getLeavesOfType = () => [editor];
  workspace.getRightLeaf = () => details;
  const opened = [];
  workspace.revealLeaf = async leaf => opened.push([leaf, leaf.rendered]);
  const header = new Element();
  plugin.projects.shortcut(header, project);
  const shortcut = find(header, el => el.attributes?.["aria-label"] === project.title);
  await shortcut.click();
  assert.deepEqual(opened, [[details, project.id]]);
  assert.equal(editor.view.editing, true);
  assert.equal(details.view.editing, false);
  workspace.getLeavesOfType = () => [editor, details];
  workspace.getRightLeaf = () => assert.fail("Should reuse the open details tab");
  await shortcut.click();
  assert.equal(opened[1][0], details);
});

test("existing tracker URLs and Git links open separately and can be cleared independently", async () => {
  const tracker = "https://example.org/repo/issues";
  const gitLink = "https://example.org/repo";
  const plugin = await projectsFixture({ projects: [{ id: "p", title: "Tools", tracker, gitLink: "file:///test" }] });
  const original = plugin.projects.find("p");
  assert.equal(original.tracker, tracker);
  assert.equal(original.gitLink, "");
  await plugin.projects.save(original, { ...original, gitLink });
  const restored = await projectsFixture(plugin.saved);
  const project = restored.projects.find("p");
  const view = restored.views.get("eventzoid-projects")({});
  view.scroller = new Element();
  view.projectHeader(project, true);
  assert.equal(find(view.scroller, el => el.attributes?.href === tracker).children[0].textContent, "Tasks");
  assert.equal(find(view.scroller, el => el.attributes?.href === gitLink).children[0].textContent, "Git");
  await restored.projects.save(project, { ...project, tracker: "" });
  assert.equal(restored.projects.find("p").gitLink, gitLink);
  assert.equal(restored.projects.find("p").tracker, "");
});

test("project site icons match hostnames and subdomains, ignoring lookalikes and paths", async () => {
  const plugin = await projectsFixture();
  const view = plugin.views.get("eventzoid-projects")({});
  for (const [url, expected] of [
    ["https://linear.app/team", "linear"], ["https://studio.atlassian.net/browse/DEV-1", "jira"],
    ["https://app.todoist.com/app", "todoist"], ["https://GitHub.com/repo", "github"],
    ["https://gitlab.com/group", "gitlab"], ["https://github.com.example.org", undefined],
    ["https://notlinear.app/github.com", undefined], ["https://example.org/?url=gitlab.com", undefined],
  ]) {
    view.scroller = new Element();
    view.projectHeader({ title: "Test", tracker: url, state: "Active" }, true);
    const anchor = find(view.scroller, el => el.tag === "a");
    assert.equal(anchor.lastElementChild.dataset.projectSite, expected, url);
  }
});

test("project links accept plain web URLs only and cannot launch local commands", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "p", title: "Music", tracker: "file:///tmp/test" }] });
  const projects = plugin.projects;
  const project = projects.find("p");
  assert.equal(project.tracker, "");
  for (const tracker of ["bad", "javascript:alert(1)", "file:///tmp/test", "https://u:p@example.org/"]) {
    await assert.rejects(projects.save(project, { ...project, tracker }), /tasks link/);
    await assert.rejects(projects.save(project, { ...project, gitLink: tracker }), /Git link/);
  }
  await assert.rejects(projects.save(project, { ...project, title: " " }), /title/);
  plugin.saveData = async () => { throw new Error("Write failed"); };
  await assert.rejects(projects.remove(project), /Write failed/);
  assert.equal(projects.find("p"), project);
});

test("project tasks span dates, omit hidden calendars and stay intact on project deletion", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "music", title: "Music" }] });
  const calendar = { id: "studio", name: "Studio" };
  const entry = (id, projectId, day) => {
    const task = { id, title: id, projectId, start: day, end: day, allDay: !!day };
    return [id, { editableRecord: task, record: day ? task : null, calendar, status: " " }];
  };
  const entries = new Map([entry("Export", "music", "2026-12-16"), entry("Listen", "music"), entry("Other", "code")]);
  plugin.taskStore.entries = entries;
  const projects = plugin.projects;
  assert.deepEqual(projects.tasks("music").map(e => e.title), ["Export", "Listen"]);
  plugin.taskVisibility.studio = false;
  assert.deepEqual(projects.tasks("music"), []);
  plugin.taskVisibility.studio = true;
  calendar.isPrivate = true;
  assert.deepEqual(projects.tasks("music"), []);
  calendar.isPrivate = false;
  await projects.remove(projects.find("music"));
  assert.equal(entries.size, 3);
  assert.equal(plugin.unscheduledTaskEvent(entries.get("Listen")).title, "Listen");
});

test("project headers and task labels follow project colors without overriding the task calendar", async () => {
  const plugin = await projectsFixture({ projects: [
    { id: "music", title: "Music", color: "#459F9A" }, { id: "plain", title: "Notes" },
  ] });
  const project = plugin.projects.find("music");
  const projects = plugin.views.get("eventzoid-projects")({});
  projects.scroller = new Element();
  for (const detail of [false, true]) {
    projects.projectHeader(project, detail);
    assert.equal(projects.scroller.lastElementChild.style["--project-color"], project.color);
  }
  const category = { id: "studio", name: "Studio", color: "#E87873" };
  for (const [id, projectId, day] of [["Mix", "music", date], ["Export", "music"], ["Read", "plain"], ["Other"]]) {
    const task = { id, title: id, projectId, start: day, end: day, allDay: !!day };
    plugin.taskStore.entries.set(id, { editableRecord: task, record: day ? task : null, calendar: category, status: " " });
  }
  plugin.notesForCard = () => [];
  const inbox = plugin.views.get("eventzoid-inbox")({});
  await inbox.onOpen();
  const label = row => find(row, el => el.className === "eventzoid-task-project");
  const [assigned, plain, unassigned] = inbox.taskRows.rows;
  assert.equal(label(assigned.row).textContent, "Music");
  assert.equal(label(assigned.row).style["--project-color"], project.color);
  assert.equal(label(assigned.row).parentElement.style["--eventzoid-event-color"], category.color);
  assert.equal(label(plain.row).textContent, "Notes");
  assert.equal(label(plain.row).classList.contains("has-project-color"), false);
  assert.equal(label(unassigned.row), undefined);
  const { groups } = plugin.upcomingTasks(calendar.civilDate(date), 1);
  const group = inbox.createUpcomingGroup(date);
  group.taskRows.render(groups.get(date), date);
  assert.equal(label(group.element).textContent, "Music");
  inbox.tagRows.render(groups.get(date));
  assert.equal(label(inbox.tagRows.element), undefined);
  await plugin.projects.save(project, { ...project, title: "Tracks", color: "#AC83CF" });
  inbox.render();
  assert.equal(label(inbox.taskRows.element).textContent, "Tracks");
  assert.equal(label(inbox.taskRows.element).style["--project-color"], "#AC83CF");
  await plugin.projects.remove(plugin.projects.find("music"));
  inbox.render();
  assert.equal(label(inbox.taskRows.rows[0].row), undefined);
});

test("project composer keeps its scope on repeat saves, pinning and project switches", async () => {
  const plugin = await projectsFixture({ projects: [
    { id: "music", title: "Music" }, { id: "code", title: "Code" },
    { id: "later", title: "Later", state: "Parked" }, { id: "old", title: "Old", state: "Finished" },
  ] });
  const view = plugin.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  const calendar = { id: "studio", name: "Studio" };
  plugin.taskStore.calendars = [calendar];
  plugin.taskStore.import = async (id, [task]) => {
    assert.equal(id, calendar.id);
    plugin.taskStore.entries.set(task.id, { editableRecord: task, calendar, status: " " });
  };
  plugin.eventCard = surface => surface.createDiv();
  plugin.refreshTaskCalendars = () => view.refresh();
  view.show("music");
  assert.equal(view.rows.element.hidden, true);
  const composer = view.rows.bottomComposer;
  find(view.toolbar, el => el.attributes?.["aria-label"] === "New task").click();
  assert.ok(composer.input.focused);
  assert.equal(composer.options.tools.project.title, "Project · Music");
  assert.equal(composer.options.tools.project.disabled, true);
  composer.input.value = "Record";
  const music = plugin.projects.find("music");
  await plugin.projects.save(music, { ...music, pinned: true });
  view.refresh();
  assert.equal(view.rows.bottomComposer.input.value, "Record");
  await composer.save("studio");
  assert.equal(view.rows.element.hidden, false);
  assert.equal(composer.input.value, "");
  assert.equal(composer.hasDraft, false);
  composer.input.value = "Mix";
  await composer.save("studio");
  assert.deepEqual(plugin.projects.tasks("music").map(task => task.title), ["Record", "Mix"]);
  view.show("code");
  const next = view.rows.bottomComposer;
  assert.equal(next.options.tools.project.title, "Project · Code");
  next.input.value = "Ship";
  await next.save("studio");
  assert.deepEqual(plugin.projects.tasks("code").map(task => task.title), ["Ship"]);
  for (const id of ["old", "later"]) {
    view.show(id);
    assert.equal(view.rows.bottomComposer, undefined);
  }
});

test("projects nest assigned tasks across dates and keep children of outside parents visible", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "music", title: "Music" }] });
  const view = plugin.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  const calendar = { id: "studio", name: "Studio" };
  const add = (id, parentId, projectId = "music", day = null) => {
    const task = { id, title: id, projectId, start: day, end: day, allDay: !!day };
    plugin.taskStore.entries.set(id, { parentId, editableRecord: task, record: day ? task : null, calendar, status: " " });
  };
  add("Album", null, "music", "2026-12-10");
  add("Mix", "Album");
  add("Listen", "Mix", "music", "2026-12-17");
  add("Website", "Album", "code");
  add("Upload", "Website");
  plugin.eventCard = surface => surface.createDiv();
  view.show("music");
  const rows = view.rows;
  assert.deepEqual(rows.rows.map(node => node.event.title), ["Album", "Mix", "Listen", "Upload"]);
  const [album, mix, listen, upload] = rows.rows;
  assert.equal(mix.element.parentElement, album.branch);
  assert.equal(listen.element.parentElement, mix.branch);
  assert.equal(upload.element.parentElement, rows.element);
  assert.equal(find(mix.row, el => el.className === "eventzoid-day-task-meta").textContent, "Inbox");
  rows.collapsedTasks.add(album.event.noteKey);
  view.refresh();
  assert.deepEqual(rows.rows.map(node => node.event.title), ["Album", "Upload"]);
  assert.equal(view.taskHeading.textContent, "Tasks · 4");
});

test("projects move complete trees below the composer and keep the disclosure and draft across refreshes", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "music", title: "Music" }] });
  const view = plugin.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  const calendar = { id: "studio", name: "Studio" };
  for (const id of ["Mix", "Listen", "Upload"]) {
    plugin.taskStore.entries.set(id, { calendar, editableRecord: { id, title: id, projectId: "music" },
      parentId: id === "Listen" ? "Mix" : null, status: id === "Upload" ? " " : "x", treeDone: id !== "Upload" });
  }
  plugin.eventCard = surface => surface.createDiv();
  view.show("music");
  const { rows, completed: { element: completedSection } } = view;
  assert.equal(view.scroller.children.at(-2), rows.composerParent);
  assert.equal(view.scroller.children.at(-1), completedSection);
  assert.equal(completedSection.tag, "details");
  assert.equal(completedSection.open, true);
  assert.equal(view.taskHeading.textContent, "Tasks · 1");
  assert.equal(completedSection.children[0].textContent, "Completed · 2");
  assert.equal(rows.rows[1].element.parentElement, rows.completed);
  assert.equal(rows.rows[2].parent, rows.rows[1]);
  rows.bottomComposer.input.value = "Keep this";
  completedSection.open = false;
  view.render();
  assert.equal(view.completed.element.open, false);
  assert.equal(view.rows.bottomComposer.input.value, "Keep this");
  plugin.taskStore.entries.get("Listen").status = " ";
  for (const entry of plugin.taskStore.entries.values()) entry.treeDone = false;
  view.refresh();
  assert.equal(completedSection.hidden, true);
  assert.equal(rows.rows[0].element.parentElement, rows.element);
  assert.equal(rows.rows[1].parent, rows.rows[0]);
  assert.equal(view.taskHeading.textContent, "Tasks · 3");
});

test("desktop project drag nests an existing task on a center drop", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "music", title: "Music" }] });
  const view = plugin.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  const file = { path: "EventZoid Tasks/Studio.md", basename: "Studio",
    contents: "---\neventzoid-task-calendar: studio\n---\n" };
  Object.assign(plugin.app.vault, {
    getMarkdownFiles: () => [file],
    read: async source => source.contents,
    async process(source, edit) { source.contents = edit(source.contents); },
  });
  await plugin.taskStore.import("studio", [
    { id: "mix", title: "Mix", projectId: "music", start: date, end: date, allDay: true },
    { id: "listen", title: "Listen", projectId: "music", start: null, end: null, allDay: false },
  ]);
  await plugin.refreshTaskCalendars();
  view.show("music");
  const [parent, child] = view.rows.rows;
  const card = find(child.row, el => el.classList.contains("eventzoid-event"));
  const pointer = { dataTransfer: { types: [], setData(type) { this.types.push(type); } },
    preventDefault() {}, stopPropagation() {}, clientY: 10 };
  parent.row.getBoundingClientRect = () => ({ top: 0, height: 20 });
  assert.equal(card.draggable, true);
  card.listeners.get("dragstart")(pointer);
  parent.row.listeners.get("dragover")({ ...pointer, clientY: 1 });
  assert.equal(parent.row.attributes["data-task-drop"], "before");
  parent.row.listeners.get("dragover")({ ...pointer, clientY: 19 });
  assert.equal(parent.row.attributes["data-task-drop"], "after");
  parent.row.listeners.get("dragover")(pointer);
  assert.equal(parent.row.attributes["data-task-drop"], "inside");
  await parent.row.listeners.get("drop")(pointer);
  assert.equal(parent.row.attributes["data-task-drop"], undefined);
  assert.match(file.contents, /^  - \[ \] Listen /m);
  view.refresh();
  assert.equal(view.rows.rows[1].parent, view.rows.rows[0]);
  assert.equal(plugin.taskStore.entries.get("listen").parentId, "mix");
  assert.equal(plugin.taskStore.entries.get("listen").editableRecord.projectId, "music");
  assert.equal(plugin.taskStore.entries.get("mix").editableRecord.start, date);
});

test("the project row action opens one subtask draft in the parent's calendar and active project", async () => {
  const plugin = await projectsFixture({ projects: [
    { id: "music", title: "Music" }, { id: "old", title: "Old", state: "Finished" },
  ] });
  const view = plugin.views.get("eventzoid-projects")({});
  view.toolbar = new Element();
  view.scroller = new Element();
  const calendar = { id: "studio", name: "Studio" };
  plugin.taskStore.calendars = [{ id: "personal", name: "Personal" }, calendar];
  for (const projectId of ["music", "old"]) {
    const editableRecord = { id: projectId, title: "Mix", projectId };
    plugin.taskStore.entries.set(projectId, { editableRecord, calendar, status: " " });
  }
  plugin.eventCard = surface => surface.createDiv();
  const action = () => find(view.rows.element, el => el.attributes?.["aria-label"] === "Add sub-task to Mix");
  view.show("music");
  action().click();
  action().click();
  assert.equal(view.rows.composers.size, 2);
  const draft = [...view.rows.composers].find(c => c !== view.rows.bottomComposer);
  assert.ok(draft.input.focused);
  assert.equal(draft.parentId, "music");
  assert.equal(draft.options.calendarId, "studio");
  assert.equal(draft.options.tools.project.title, "Project · Music");
  view.show("old");
  assert.equal(action(), undefined);
  assert.equal(view.rows.rows[0].row.listeners.has("drop"), false);
});

test("project pies follow assigned checkboxes, visibility and reopening without rebuilding titles", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "p", title: "Music", pinned: true }] });
  const task = (status, props = {}) => ({ editableRecord: { projectId: "p" }, calendar: { id: "a" }, status, ...props });
  plugin.taskStore.entries = new Map([
    ["parent", task("/")],
    ["child", task("X", { parentId: "parent" })],
    ["series", task(" ", { history: [{ day: "2026-12-10" }, { day: "2026-12-11" }] })],
    ["cancelled", task("-")],
    ["hidden", task("x", { calendar: { id: "b" } })],
    ["private", task("x", { calendar: { id: "c", isPrivate: true } })],
    ["unassigned", task("x", { editableRecord: {} })],
  ]);
  plugin.taskVisibility.b = false;
  const pie = {
    dataset: { project: "p" },
    style: { setProperty(name, value) { this[name] = value; } },
    parentElement: { setAttribute(name, value) { this[name] = value; } },
  };
  const container = { querySelectorAll: () => [pie] };
  const refresh = () => plugin.projects.refreshProgress(container);
  refresh();
  assert.equal(pie.title, "33% · 1 of 3 done");
  assert.equal(pie.parentElement["aria-description"], pie.title);
  assert.ok(Math.abs(parseFloat(pie.style["--project-progress"]) - 100 / 3) < 0.001);
  plugin.taskStore.entries.get("child").status = " ";
  refresh();
  assert.equal(pie.title, "0% · 0 of 3 done");
  plugin.taskVisibility.a = false;
  refresh();
  assert.equal(pie.title, "No tasks");
  plugin.taskVisibility.b = true;
  refresh();
  assert.equal(pie.title, "100% · 1 of 1 done");
  plugin.showPrivateTaskCalendars = true;
  refresh();
  assert.equal(pie.title, "100% · 2 of 2 done");
});

test("Zoho events stay read-only even with Google write permissions", async () => {
  const { plugin } = fixture();
  plugin.google = { canCreateEvents: () => true };
  const event = { source: "zoho", eventId: "123", calendarId: "calendar", calendarWritable: true, timeWritable: true, etag: "1" };
  assert.equal(plugin.canReschedule(event), false);
  assert.equal(plugin.canEditGoogleEvent(event), false);
  await assert.rejects(plugin.applyReschedule(event, event, "occurrence"), /read-only/);
});

test("contacts keep their type, details and identity through queued writes, edits and reload", async () => {
  const plugin = await projectsFixture({ projects: [{ id: "p", title: "Work" }] });
  const person = { title: " Ada ", description: " Friend ", phone: " 123 ", email: "ada@example.org" };
  const shop = { title: "Corner shop", kind: "business", website: "https://example.org", color: "#459F9A" };
  await Promise.all([plugin.contacts.save(null, person), plugin.contacts.save(null, shop), plugin.saveGoogleVisibility({ primary: false })]);
  const [ada, business] = plugin.contacts.sorted;
  assert.equal(ada.title, "Ada");
  assert.equal(ada.kind, "person");
  assert.equal(ada.phone, "123");
  assert.equal(ada.description, "Friend");
  assert.equal(business.website, "https://example.org/");
  assert.deepEqual(plugin.projects.records.map(p => p.title), ["Work"]);
  await assert.rejects(plugin.contacts.save(ada, { title: " " }), /name/);
  await assert.rejects(plugin.contacts.save(business, { ...business, website: "file:///tmp/secret" }), /website/);
  await plugin.contacts.save(ada, { ...ada, title: "Ada Soler" });
  await assert.rejects(plugin.contacts.remove(ada), /changed/);
  const restored = await projectsFixture(plugin.saved);
  assert.deepEqual(restored.contacts.find(ada.id), { ...ada, title: "Ada Soler" });
  assert.deepEqual(restored.contacts.find(business.id), business);
  assert.equal(restored.contacts.kindOf(business).icon, "store");
  assert.equal(restored.contacts.kindOf(ada).icon, "user");
  await restored.contacts.remove(restored.contacts.find(business.id));
  assert.equal(restored.saved.contacts.length, 1);
});

test("people and businesses show local icons for website, Instagram and extra links", async () => {
  const links = [
    ["https://www.linkedin.com/in/mira", "linkedin"], ["https://m.facebook.com/studio", "facebook"],
    ["https://youtu.be/clip", "youtube"], ["https://twitter.com/studio", "x"],
    ["https://www.instagram.com/studio/", "instagram"], ["https://bsky.app/profile/studio.test", "bluesky"],
    ["https://linkedin.com.example.org/in/mira", undefined], ["https://example.org/instagram.com", undefined],
  ];
  const contacts = ["person", "business"].map(kind => ({
    id: kind, title: "Mira", kind, website: "https://github.com/mira", instagram: "@mira",
    links: links.map(([href]) => href),
  }));
  const plugin = await projectsFixture({ contacts });
  const view = plugin.views.get("eventzoid-contacts")({});
  for (const contact of plugin.contacts.records) {
    view.scroller = new Element();
    view.renderHeader(contact);
    for (const [href, site] of [[contact.website, "github"], ["https://www.instagram.com/mira/", "instagram"], ...links]) {
      const anchor = find(view.scroller, el => el.attributes?.href === href);
      assert.equal(anchor.lastElementChild.dataset.projectSite, site, href);
    }
  }
});

test("contact tasks retain their own project and survive contact deletion", async () => {
  const plugin = await projectsFixture({
    contacts: [{ id: "c", title: "Shop", kind: "business" }, { id: "a", title: "Ada" }],
    projects: [{ id: "p", title: "Renovation" }],
  });
  const view = plugin.views.get("eventzoid-contacts")({});
  const calendar = { id: "cal", name: "Personal" };
  plugin.taskStore.calendars = [calendar];
  plugin.taskStore.import = async (id, [task]) => {
    plugin.taskStore.entries.set(task.id, { editableRecord: task, calendar, status: " " });
  };
  plugin.eventCard = surface => surface.createDiv();
  plugin.refreshTaskCalendars = () => view.refresh();
  await view.onOpen();
  const search = find(view.scroller, el => el.attributes?.type === "search");
  search.value = "BUSINESS";
  search.listeners.get("input")();
  assert.equal(find(view.scroller, el => el.attributes?.["aria-label"] === "Ada"), undefined);
  find(view.scroller, el => el.attributes?.["aria-label"] === "Shop").click();
  const composer = view.rows.bottomComposer;
  assert.equal(composer.options.tools.contact.title, "Business · Shop");
  assert.equal(composer.options.tools.contact.disabled, true);
  composer.options.open("project");
  find(composer.options.panel, el => el.textContent === "Renovation").parentElement.click();
  composer.input.value = "Order paint";
  await composer.save("cal");
  composer.input.value = "Ask for hours";
  await composer.save("cal");
  assert.equal(plugin.contacts.tasks("c").length, 2);
  assert.equal(plugin.projects.tasks("p").length, 1);
  const card = new Element();
  plugin.projects.renderTaskLabel(card, plugin.projects.tasks("p")[0]);
  assert.match(card.attributes["aria-label"], /Project · Renovation · Business · Shop/);
  plugin.taskVisibility.cal = false;
  assert.equal(plugin.contacts.tasks("c").length, 0);
  plugin.taskVisibility.cal = true;
  await plugin.contacts.remove(plugin.contacts.find("c"));
  assert.equal(plugin.taskStore.entries.size, 2);
  assert.equal(plugin.projects.tasks("p").length, 1);
  await assert.rejects(plugin.createTask({ title: "Stale", contactId: "c" }, { calendarId: "cal" }), /existing contact/);
  const project = plugin.views.get("eventzoid-projects")({});
  project.scroller = new Element();
  project.toolbar = new Element();
  project.show("p");
  const draft = project.rows.bottomComposer;
  draft.options.open("contact");
  find(draft.options.panel, el => el.textContent === "Ada").parentElement.click();
  draft.input.value = "Call";
  await draft.save("cal");
  assert.equal(plugin.contacts.tasks("a").length, 1);
  assert.equal(plugin.projects.tasks("p").length, 2);
  assert.equal(draft.options.contactId, undefined);
});

test("quick entry previews and saves dates, tags and contacts inside a project without changing scope", async () => {
  const plugin = await projectsFixture({
    contacts: [{ id: "c", title: "Friday Studio", kind: "business" }, { id: "p", title: "Ada" },
      { id: "dup1", title: "Jamie" }, { id: "dup2", title: "Jamie" }],
    projects: [{ id: "web", title: "Website" }],
  });
  const calendarId = "work";
  plugin.taskStore.calendars = [{ id: calendarId, name: "Work" }];
  const saved = [];
  plugin.createTask = async (fields, options) => saved.push({ ...fields, ...options });
  const project = plugin.views.get("eventzoid-projects")({});
  project.scroller = new Element();
  project.toolbar = new Element();
  project.show("web");
  const composer = project.rows.bottomComposer;
  const { input, quick, options } = composer;
  input.setSelectionRange = (from, to) => { input.selectionStart = from; input.selectionEnd = to; };
  const enter = value => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.listeners.get("input")({});
  };
  const key = k => composer.onKeyDown({ key: k, preventDefault() {}, stopPropagation() {} });
  enter("Send quote @Friday Studio tomorrow at 9 #client");
  assert.equal(quick.contact.id, "c");
  assert.equal(quick.title, "Send quote #client");
  assert.equal(options.tools.contact.title, "Business · Friday Studio");
  const date = calendar.dateKey(calendar.addDays(new Date(), 1));
  assert.equal(options.date, date);
  await composer.save(calendarId);
  assert.equal(saved[0].title, "Send quote #client");
  assert.equal(saved[0].start, date + "T09:00");
  assert.equal(saved[0].end, date + "T09:30");
  assert.equal(saved[0].contactId, "c");
  assert.equal(saved[0].projectId, "web");
  assert.equal(saved[0].calendarId, calendarId);
  assert.equal(quick.tokens.length, 0);
  assert.equal(options.date, null);
  enter("Ask @Jamie");
  assert.equal(quick.contact, undefined);
  assert.equal(quick.title, "Ask @Jamie");
  assert.equal(quick.items.length, 2);
  key("Escape");
  assert.equal(quick.items.length, 0);
  enter("Ask @ad");
  key("Enter");
  assert.equal(options.contactId, "p");
  assert.equal(input.value, "Ask ");
  key("Backspace");
  assert.equal(options.contactId, undefined);
  assert.equal(input.value, "Ask @ad");
  enter("Read tomorrow");
  quick.preview.children[0].click();
  enter("Read tomorrow at noon");
  assert.equal(quick.title, "Read tomorrow");
  assert.equal(options.date, calendar.dateKey(new Date()));
  enter("Check next");
  key("ArrowDown");
  key("Enter");
  assert.equal(input.value, "Check next weekend ");
  key("Backspace");
  assert.equal(input.value, "Check next");
  enter("Send #new-tag");
  key("Enter");
  assert.equal(input.value, "Send #new-tag ");
  enter("Call tomorrow at 10");
  quick.commit("schedule");
  assert.equal(input.value, "Call");
  assert.equal(options.chosenDate, date);
  assert.equal(options.startTime, "10:00");
  options.chosenDate = "2027-01-03";
  await composer.save(calendarId);
  assert.equal(saved[1].start, "2027-01-03T10:00");
  assert.equal(saved[1].contactId, undefined);
  enter("today");
  await composer.save(calendarId);
  assert.equal(saved.length, 2);
  assert.match(composer.status.textContent, /task name/);
});

test("desktop saves preserve synced changes and reject stale edits on both devices", async () => {
  const data = { projects: [{ id: "map", title: "Map" }], futureSetting: 42 };
  const desktop = await projectsFixture(data);
  const phone = await projectsFixture(data);
  for (const plugin of [desktop, phone]) {
    plugin.loadData = async () => structuredClone(data);
    plugin.saveData = async state => Object.assign(data, structuredClone(state));
  }
  phone.mobile = true;
  const stale = desktop.projects.find("map");
  await phone.contacts.save(null, { title: "Ona" });
  await phone.projects.save(phone.projects.find("map"), { ...stale, title: "Platform 42" });
  data.savedWorkspaces = [{ id: "workspace", name: "Desktop", layout: { main: {} } }];
  await desktop.saveGoogleVisibility({ primary: false });
  assert.equal(data.contacts[0].title, "Ona");
  assert.equal(data.savedWorkspaces[0].name, "Desktop");
  assert.equal(data.futureSetting, 42);
  assert.equal(desktop.projects.find("map").title, "Platform 42");
  await assert.rejects(desktop.projects.remove(stale), /changed/);
  const original = phone.contacts.records[0];
  await desktop.contacts.save(desktop.contacts.records[0], { title: "Ona Vellut" });
  await assert.rejects(phone.contacts.remove(original), /changed/);
  await phone.onExternalSettingsChange();
  assert.equal(phone.contacts.records[0].title, "Ona Vellut");
});

test("disconnecting Google or losing an event clears the open details", async () => {
  const { plugin, week } = fixture();
  plugin.notesFor = () => [];
  plugin.weekViews = () => [week.view];
  plugin.dayViews = plugin.homeViews = () => [];
  plugin.reloadGoogle = async () => {};
  await plugin.showEventNotes(event, date, week);
  const panel = week.view.eventInspector;
  await plugin.clearGoogle();
  assert.equal(panel.event, null);
  assert.equal(panel.panel.hidden, true);
  await plugin.showEventNotes(event, date, week);
  panel.refreshGoogleEvent([]);
  assert.equal(panel.event, null);
});

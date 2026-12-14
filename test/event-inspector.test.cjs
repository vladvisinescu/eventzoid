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
    this.style = { setProperty() {} };
  }
  createEl(tag, options) {
    const element = new Element(options);
    this.children.push(element);
    return element;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  empty() { this.children = []; this.textContent = ""; }
  contains() { return false; }
  append(element) { this.children.push(element); }
  setText(text) { this.textContent = text; }
  focus() { this.focused = true; }
  toggleClass() {}
  addEventListener(event, listener) { this.listeners.set(event, listener); }
  click() { return this.listeners.get("click")?.({ currentTarget: this }); }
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
    registerView() {}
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
  const taskList = { exports: {} };
  new Function("require", "module", "calendar", fs.readFileSync(path.join(__dirname, "../src/task-list.js"), "utf8"))(
    dependencies, taskList, calendar);
  const load = new Function("require", "module", "calendar", "taskList", "day", "google", "scratch", "weather", "habits", "assist", "hours",
    "codexSessionsPrototype", "taskCalendars", "pickers", "workspaces", "inbox", code + "\nreturn EventZoidView;");
  const WeekView = load(dependencies, pluginModule, calendar, taskList.exports,
    { DayView, TYPE_PROPERTY: "eventzoid-type" }, { GoogleCalendar: class {}, openBrowser }, {},
    { Weather: class {}, readWeatherLocation: () => null }, { RoutineStore: class {} }, { LlamaClient: class {} }, {},
    { registerCodexSessions() {} }, require("../src/task-calendars"), {}, { readWorkspaces: () => [], registerWorkspaces() {} }, {});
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
  return { plugin, week, day, file, secondFile, editorActions, actions, makeLeaf, TFile };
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

test("the inline toolbar shows and dispatches only the actions available for each event", async () => {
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
  assert.deepEqual(labels(), ["Join meeting", "Reschedule", "Open in Google Calendar", "Edit Google event", "Delete Google event"]);
  const [join, reschedule, openGoogle, editGoogle, deleteGoogle] = toolbar().children;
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
  assert.deepEqual(labels(), ["Reschedule", "Open task", "Edit task event", "Delete task event"]);
  const [, source, edit, remove] = toolbar().children;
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
  assert.deepEqual(plugin.inboxTasks().map(({ shadowId }) => shadowId), [undated.id, unrelated.id]);
  category.isPrivate = true;
  assert.deepEqual(plugin.inboxTasks(), []);
});

test("Upcoming keeps completed tasks and subtasks in their date groups", () => {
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
    return [id, { record, editableRecord: record, calendar: category, status }];
  });
  entries.push(["draft", {
    record: null, editableRecord: { id: "draft", title: "Draft" }, calendar: personal, status: " ", parentId: "past",
  }]);
  plugin.taskStore = { entries: new Map(entries) };
  plugin.taskVisibility = {};
  const today = calendar.civilDate(date);
  const summarize = ({ overdue, groups }) => [
    overdue.map(({ shadowId }) => shadowId),
    [...groups].map(([key, tasks]) => [key, tasks.map(({ shadowId }) => shadowId)]),
  ];
  const initial = plugin.upcomingTasks(today, 3);
  assert.deepEqual(summarize(initial), [["done", "past", "draft"], [
    [date, ["today"]], ["2026-12-11", ["tomorrow"]], ["2026-12-12", []],
  ]]);
  assert.equal(initial.overdue[0].taskDone, true);

  for (const id of ["past", "today", "draft"]) plugin.taskStore.entries.get(id).status = "x";
  const completed = plugin.upcomingTasks(today, 3);
  assert.deepEqual(summarize(completed), summarize(initial));
  assert.ok(completed.overdue.every(({ taskDone }) => taskDone));
  assert.equal(completed.groups.get(date)[0].taskDone, true);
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

  await find(weekInspector.panel, (element) => element.textContent === "New note").click();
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
    await find(section(), (element) => element.textContent === "+ Note").click();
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

test("task details show nested subtasks after notes and a muted New note button", async () => {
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
  const [, notes, subtasks] = inspector.context.children;
  assert.equal(notes.attributes["aria-label"], "Event notes");
  assert.match(notes.children[0].children[1].className, /eventzoid-cta is-muted/);
  assert.equal(subtasks.attributes["aria-label"], "Subtasks");
  const [first, second] = inspector.subtasks.rows;
  assert.equal(first.event.shadowId, "child");
  assert.equal(second.parent, first);
  assert.equal(first.row.children[0].children[0].indeterminate, true);
  assert.equal(second.row.children[0].children[0].checked, true);
  inspector.renderContext();
  assert.equal(inspector.subtasks.rows.length, 2);
});

test("Inbox places only complete trees in its completed region and retains all dated members without a limit", () => {
  const { plugin } = fixture();
  plugin.taskVisibility = {};
  const category = { id: "work", name: "Work" };
  const entries = new Map();
  for (let n = 0; n < 110; n++) {
    const record = { id: "task-" + n, title: "Task " + n, allDay: true, start: date, end: date };
    entries.set(record.id, { record, editableRecord: record, calendar: category, status: "x", treeDone: true });
  }
  entries.set("open", { record: null, editableRecord: { id: "open", title: "Open" }, status: " ", calendar: category, treeDone: false });
  plugin.taskStore = { entries };
  const tasks = plugin.inboxTasks();
  assert.equal(tasks.filter((event) => event.taskTreeDone).length, 110);
  assert.equal(tasks.at(-1).shadowId, "open");
  category.isPrivate = true;
  assert.deepEqual(plugin.inboxTasks(), []);
});

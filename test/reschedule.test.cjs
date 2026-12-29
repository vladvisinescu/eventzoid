// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");
const habits = require("../src/habits");

class Element {
  constructor(tag = "div", options = {}) {
    this.tag = tag;
    this.options = options;
    this.children = [];
    this.listeners = new Map();
    this.style = { setProperty(key, value) { this[key] = value; } };
    this.isConnected = true;
    const flags = new Set();
    this.classList = { toggle: (value, enabled) => enabled ? flags.add(value) : flags.delete(value), add: (value) => flags.add(value), remove: (value) => flags.delete(value), contains: (value) => flags.has(value) };
  }
  createEl(tag, options) {
    const child = new Element(tag, options);
    child.parent = this;
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    return child;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  get parentElement() { return this.parent; }
  empty() { this.children = []; }
  toggleClass(name, enabled) { this.classList.toggle(name, enabled); }
  setAttribute(name, value) { (this.options.attr ??= {})[name] = value; }
  removeAttribute(name) { if (this.options.attr) delete this.options.attr[name]; }
  addClass(name) { this.classList.add(name); }
  focus() { this.focused = true; }
  setPointerCapture() {}
  hasPointerCapture() { return true; }
  releasePointerCapture() {}
  setText(text) { this.textContent = text; }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  dispatch(name, data = {}) { return this.listeners.get(name)?.({ preventDefault() {}, stopPropagation() {}, ...data }); }
  getBoundingClientRect() { return { top: 0, height: 1440 }; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatch("close"); }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
}

function fixture() {
  const code = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  const module = { exports: {} };
  const requireMock = (name) => name === "obsidian" ? {
    ItemView: class { constructor() { this.contentEl = new Element(); } getState() { return {}; } async setState() {} }, Plugin: class {}, Notice: class {}, setIcon() {},
  } : require(name);
  const pickers = { exports: {} };
  new Function("require", "module", "calendar", fs.readFileSync(path.join(__dirname, "../src/pickers.js"), "utf8"))(
    requireMock, pickers, calendar,
  );
  const dialogs = { exports: {} };
  new Function("require", "module", "pickers", fs.readFileSync(path.join(__dirname, "../src/dialogs.js"), "utf8"))(
    requireMock, dialogs, pickers.exports,
  );
  const hours = { exports: {} };
  new Function("require", "module", "calendar", "habits", "pickers", "dialogs",
    fs.readFileSync(path.join(__dirname, "../src/hours.js"), "utf8"))(
    requireMock, hours, calendar, habits, pickers.exports, dialogs.exports);
  const Week = new Function("require", "module", "calendar", "day", "google", "scratch", "weather", "habits", "hours", "eventLinksPrototype",
    "pickers", "inbox", "dialogs",
    code + "\nreturn EventZoidView;")(requireMock, module, calendar, {},
      { googleCalendarVisible: source => source.selected }, {}, {}, habits, hours.exports,
      { EventLinksPrototype: class {} }, pickers.exports, {}, dialogs.exports);
  const plugin = new module.exports();
  plugin.notesForCard = () => [];
  const week = new Week({}, plugin);
  week.week = calendar.civilDate("2026-12-07");
  week.timeRange = { from: 0, to: 1440 };
  week.columns = Array.from({ length: 7 }, () => ({ timed: new Element() }));
  plugin.weekViews = () => [week];
  return { plugin, week };
}

test("Week and five-day headers place all-day events on each visible date and open that day's notes", () => {
  const { plugin, week } = fixture();
  plugin.showWeekAllDayEvents = true;
  const row = week.allDayRow = new Element();
  const google = calendar.normalizeGoogleEvent({
    id: "trip", summary: "Trip", start: { date: "2026-12-06" }, end: { date: "2026-12-09" },
  }, { id: "holidays", backgroundColor: "#4488cc" });
  const local = calendar.visibleShadows([
    { id: "book", title: "Book tickets", allDay: true, start: "2026-12-08", end: "2026-12-08" },
    { id: "weekend", title: "Weekend", allDay: true, start: "2026-12-12", end: "2026-12-14" },
    { id: "call", title: "Call", start: "2026-12-08T10:00", end: "2026-12-08T11:00" },
  ], week.week, calendar.addDays(week.week, 7));
  local[0].taskCalendarId = "personal";
  week.events = [google, ...local];
  const render = () => {
    week.renderAllDayRow(week.routineDays());
    return row.children.slice(1).map(({ options, style }) => [options.attr["aria-label"], style.gridColumn, style.gridRow]);
  };
  const early = [["Trip", "2", "1"], ["Trip", "3", "1"], ["Book tickets", "3", "2"]];
  assert.deepEqual(render(), [...early, ["Weekend", "7", "1"], ["Weekend", "8", "1"]]);
  assert.equal(row.hidden, false);
  assert.equal(row.children[1].style["--eventzoid-event-color"], "#4488cc");
  assert.equal(row.children[3].classList.contains("is-task-event"), true);
  week.fiveDay = true;
  assert.deepEqual(render(), early);
  const tuesday = row.children[2];
  let opened;
  week.openEventSidebar = (...args) => { opened = args; };
  tuesday.dispatch("click", { currentTarget: tuesday });
  assert.deepEqual(opened, [google, "2026-12-08", tuesday]);
  plugin.showWeekAllDayEvents = false;
  assert.deepEqual(render(), []);
  assert.equal(row.hidden, true);
  plugin.showWeekAllDayEvents = true;
  week.events = local.filter(event => !event.allDay);
  assert.deepEqual(render(), []);
  assert.equal(row.hidden, true);
});

test("Display defaults all-day headers on and persists the choice independently of dimming", async () => {
  const { plugin, week } = fixture();
  plugin.mobile = true; // Skip unrelated desktop integration settings in the fixture.
  const data = { dimPastWeekEvents: false };
  plugin.applySettings(data);
  plugin.stateWrites = Promise.resolve();
  plugin.loadData = async () => ({ ...data });
  plugin.saveData = async next => Object.assign(data, next);
  plugin.redraw = () => {};
  week.openSchedule();
  const display = week.dialog.children.find(child => child.options === "eventzoid-hours-panels").children[0];
  const [toggle] = display.children.find(row => row.children[1]?.options.text === "Show all-day events in Week and 5 days").children;
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  await toggle.dispatch("change");
  assert.deepEqual(data, { dimPastWeekEvents: false, showWeekAllDayEvents: false });
  assert.equal(plugin.showWeekAllDayEvents, false);
});

test("Week lists habit slots by scheduled day and time with their check-in status", () => {
  const { plugin, week } = fixture();
  const row = week.habitRow = new Element();
  const window = { label: "Night", start: "22:00", end: "06:00" };
  week.timeRange = { from: 480, to: 1080 };
  week.weekRoutines = [[
    { kind: "habit", key: "night-slot", title: "Walk", window },
    { kind: "habit", title: "Read", time: "09:00" },
    { kind: "habit", key: "morning-slot", title: "Walk", time: "07:00", checkedAt: "2026-12-07T06:00:00Z" },
  ], [{ kind: "habit", key: "evening-slot", title: "Walk", time: "20:00" }]];
  plugin.weekHabitPlacement = "header";
  const days = week.routineDays();
  assert.equal(days.length, 7);
  assert.equal(days[0], "2026-12-07");

  week.renderHabitRow();
  const [label, early, habit, night, next] = row.children;
  assert.equal(label.options.text, "Habits");
  assert.equal(row.hidden, false);
  assert.deepEqual([early, habit, night, next].map(({ children }) => children.slice(1).map(({ options }) => options.text)),
    [["Walk", "07:00"], ["Read", "09:00"], ["Walk", "Night"], ["Walk", "20:00"]]);
  assert.deepEqual([early, habit, night, next].map(({ style }) => [style.gridColumn, style.gridRow]),
    [["2", "1"], ["2", "2"], ["2", "3"], ["3", "1"]]);
  assert.match(early.options.attr.title, /Checked in$/);
  assert.match(night.options.attr.title, /22:00–06:00 next day/);
  assert.equal(habit.tag, "div");
  week.weekRoutines[0].push({ kind: "habit", title: "Anytime habit", time: null });
  plugin.weekHabitPlacement = "inline";
  week.renderHabitRow();
  assert.deepEqual(row.children.slice(1).map(({ children }) => children[1].options.text), ["Anytime habit"]);
  plugin.weekHabitPlacement = "hidden";
  week.renderHabitRow();
  assert.equal(row.hidden, true);
  assert.equal(row.children.length, 0);
});

test("Week and manually paged 5 days reload habits at midnight without moving the date range", () => {
  for (const fiveDay of [false, true]) {
    const { week } = fixture();
    week.fiveDay = fiveDay;
    week.browseFrom = fiveDay ? "2026-12-07" : null;
    const days = week.routineDays();
    week.routinesAsOf = days[0];
    week.updateToday = () => {};
    let loads = 0;
    week.reloadRoutines = () => { loads++; };
    week.tick(calendar.civilDate(days[0]));
    assert.equal(loads, 0);
    week.tick(calendar.civilDate(days[1]));
    assert.equal(loads, 1);
    assert.deepEqual(week.routineDays(), days);
  }
});

test("Week places inline habit chips over event spans without changing their lanes", () => {
  const { week } = fixture();
  const { timed } = week.columns[0];
  week.timeRange = { from: 480, to: 1080 };
  const entries = [
    { title: "Fresh air", window: { label: "Morning", start: "06:00", end: "12:00" } },
    { title: "Read", time: "09:00" },
    { title: "Stretch", time: "09:00" },
    { title: "Walk", time: "15:00" },
    { title: "Evening", time: "17:59" },
    { title: "Outside hours", time: "06:00" },
    { title: "Early window", window: { label: "Early", start: "06:00", end: "08:00" } },
    { title: "Any time" },
  ];
  const eventSpans = calendar.placeTimed([
    { event: { source: "google" }, start: 540, end: 555 },
    { event: { source: "shadow" }, start: 540, end: 600 },
  ]);
  const original = structuredClone(eventSpans);
  week.renderInlineHabits(timed, entries, eventSpans, 1);
  assert.deepEqual(eventSpans, original);
  assert.deepEqual(timed.children.map(({ children, style }) =>
    [children[1].options.text, style.top, style.left, style.width]), [
    ["Fresh air", "0px", "calc(0% + 3px)", "calc(100% - 6px)"],
    ["Read", "70px", "calc(12.5% + 3px)", "calc(37.5% - 6px)"],
    ["Stretch", "70px", "calc(62.5% + 3px)", "calc(37.5% - 6px)"],
    ["Walk", "420px", "calc(0% + 3px)", "calc(100% - 6px)"],
    ["Evening", "582px", "calc(0% + 3px)", "calc(100% - 6px)"],
  ]);
});

test("Week dims only ended events when dimming is enabled", () => {
  const { plugin, week } = fixture();
  week.columns = [];
  const card = () => ({
    dimmed: null,
    toggleClass(name, on) { assert.equal(name, "is-past"); this.dimmed = on; },
  });
  const ended = card();
  const ongoing = card();
  week.weekEventCards.set(ended, Date.parse("2026-12-11T09:30:00+01:00"));
  week.weekEventCards.set(ongoing, Date.parse("2026-12-11T10:30:00+01:00"));
  const now = new Date("2026-12-11T09:30:00+01:00");
  plugin.dimPastWeekEvents = false;
  week.updateToday(now);
  assert.deepEqual([ended.dimmed, ongoing.dimmed], [false, false]);
  plugin.dimPastWeekEvents = true;
  week.updateToday(now);
  assert.deepEqual([ended.dimmed, ongoing.dimmed], [true, false]);
  week.updateToday(new Date("2026-12-11T10:30:00+01:00"));
  assert.deepEqual([ended.dimmed, ongoing.dimmed], [true, true]);
});

test("Week updates the highlighted date from open Day dashboards", () => {
  const { plugin, week } = fixture();
  const day = { loadedDay: "2026-12-10" };
  plugin.dayViews = () => [day];
  week.dateLabels = week.routineDays().map(() => {
    const descriptions = new Map();
    const button = {
      setAttribute: (name, value) => descriptions.set(name, value),
      removeAttribute: (name) => descriptions.delete(name),
    };
    return {
      descriptions,
      selected: false,
      querySelector: () => button,
      toggleClass(name, selected) { assert.equal(name, "is-open-in-day"); this.selected = selected; },
    };
  });
  const highlightedDates = () => week.dateLabels.flatMap(({ selected }, index) =>
    selected ? [week.routineDays()[index]] : []);

  plugin.refreshDayHighlights();
  assert.deepEqual(highlightedDates(), ["2026-12-10"]);
  assert.equal(week.dateLabels[3].descriptions.get("aria-description"), "Open in the Day dashboard");
  day.loadedDay = "2026-12-11";
  plugin.refreshDayHighlights();
  assert.deepEqual(highlightedDates(), ["2026-12-11"]);
  assert.equal(week.dateLabels[3].descriptions.size, 0);
  day.loadedDay = null;
  plugin.refreshDayHighlights();
  assert.deepEqual(highlightedDates(), []);
});

test("double-clicking a visible Week slot prefills the creation form at that date and time", async () => {
  const { plugin, week } = fixture();
  plugin.taskStore = { calendars: [{ id: "personal", name: "Personal" }] };
  plugin.schedule = calendar.readSchedule({ visible: { mode: "custom", start: "06:00", end: "24:00" } });
  week.render = () => { week.timeRange = calendar.visibleTimeRange(plugin.schedule); };
  week.reloadRoutines = week.reloadGoogle = week.reloadWeather = week.registerEvent = () => {};
  week.app = { vault: { on() {} } };
  week.contentEl.ownerDocument = { defaultView: { ResizeObserver: class { observe() {} }, setInterval() {} } };
  await week.onOpen();
  const { timed } = week.columns[4];
  const bounds = { top: 122.25, height: 755 };
  timed.getBoundingClientRect = () => bounds;
  const { from, to } = week.timeRange;
  const dateFields = (form) => form.children.find(({ options }) => options === "eventzoid-form-dates")
    .children.map(({ children }) => children[1].children[0]);
  const dateValues = (form) => dateFields(form).map(({ value }) => value);
  const openSlot = (minute) => {
    const clientY = Math.round(bounds.top + bounds.height * (minute - from) / (to - from));
    timed.dispatch("dblclick", { target: timed, clientY });
    return dateValues(week.dialog.children.find(({ tag }) => tag === "form"));
  };

  assert.deepEqual(openSlot(10 * 60), ["2026-12-11", "10:00", "2026-12-11", "10:30"]);
  plugin.schedule.defaultEventDuration = 15;
  assert.deepEqual(openSlot(10 * 60 + 37), ["2026-12-11", "10:30", "2026-12-11", "10:45"]);
  plugin.schedule.defaultEventDuration = 60;
  assert.deepEqual(openSlot(23 * 60 + 55), ["2026-12-11", "23:45", "2026-12-12", "00:45"]);
  assert.deepEqual(openSlot(to - 0.1), ["2026-12-11", "23:45", "2026-12-12", "00:45"]);

  plugin.schedule.defaultEventDuration = 15;
  const newForm = new Element("form");
  plugin.eventEditorFor(week).eventFields(newForm);
  const [startDate] = dateValues(newForm);
  assert.deepEqual(dateValues(newForm), [startDate, "09:00", startDate, "09:15"]);
  const editForm = new Element("form");
  plugin.eventEditorFor(week).eventFields(editForm, { start: "2026-12-11T13:00", end: "2026-12-11T14:30" });
  assert.deepEqual(dateValues(editForm), ["2026-12-11", "13:00", "2026-12-11", "14:30"]);

  plugin.schedule.defaultEventDuration = 30;
  const [, startTime] = dateFields(editForm);
  startTime.value = "23:45";
  startTime.dispatch("change");
  assert.deepEqual(dateValues(editForm), ["2026-12-11", "23:45", "2026-12-12", "00:15"]);
});

test("dragging a timed card on the Week grid previews a snapped move and saves only after confirmation", async () => {
  const { plugin, week } = fixture();
  const { timed: element } = week.columns[4];
  const { timed: saturday } = week.columns[5];
  week.registerRescheduleDrop(element, 4, false);
  week.registerRescheduleDrop(saturday, 5, false);
  const event = { source: "shadow", ...calendar.readShadowFields({ title: "Focus", start: "2026-12-10T09:00", end: "2026-12-10T10:00" }) };
  const card = plugin.eventCard(new Element(), event, "2026-12-10", () => {}, 60, { start: 540, minuteHeight: 1 });
  const calls = [];
  plugin.saveShadow = async (...args) => { calls.push(args); };
  assert.equal(card.draggable, true);
  card.dispatch("dragstart", { clientY: 15, dataTransfer: { setData() {} } });
  element.dispatch("dragover", { clientY: 1425, dataTransfer: {} });
  assert.equal(element.children[0].children[0].options.text, "23:30–00:30");
  assert.equal(saturday.children[0].style.top, "0%");
  assert.equal(saturday.children[0].style.height, element.children[0].style.height);
  element.dispatch("dragover", { clientY: 638, dataTransfer: {} });
  assert.equal(element.children[0].children[0].options.text, "10:30–11:30");
  assert.equal(saturday.children.length, 0);
  saturday.dispatch("dragover", { clientY: 663, dataTransfer: {} });
  assert.equal(element.children.length, 0);
  assert.equal(saturday.children[0].children[0].options.text, "10:45–11:45");
  saturday.dispatch("dragleave");
  assert.equal(saturday.children.length, 0);
  element.dispatch("dragover", { clientY: 663, dataTransfer: {} });
  assert.equal(element.classList.contains("is-eventzoid-drop-target"), true);
  const [slot] = element.children;
  assert.equal(slot.options.cls, "eventzoid-drop-slot");
  assert.equal(slot.style.top, `${645 * 100 / 1440}%`);
  assert.equal(slot.style.height, `${60 * 100 / 1440}%`);
  assert.equal(slot.children[0].options.text, "10:45–11:45");
  assert.equal(plugin.reschedulePreview, undefined);
  element.dispatch("drop", { clientY: 663 });
  assert.equal(element.children.length, 0);
  assert.equal(element.classList.contains("is-eventzoid-drop-target"), false);
  assert.equal(calls.length, 0);
  const dialog = week.contentEl.children[0];
  const form = dialog.children.find((child) => child.tag === "form");
  assert.equal(plugin.reschedulePreview.next.start, "2026-12-11T10:45");
  assert.equal(plugin.previewEvents([event], false)[0].isReschedulePreview, true);
  assert.equal(dialog.open, true);
  await form.dispatch("submit");
  assert.equal(calls[0][1], "series");
  assert.equal(calls[0][2].end, "2026-12-11T11:45");
  assert.equal(dialog.open, false);
  assert.equal(plugin.reschedulePreview, null);
});

test("dragging a recurring all-day card from Day onto a Week heading moves just that date", async () => {
  const { plugin, week } = fixture();
  const header = new Element();
  week.registerRescheduleDrop(header, 5, true);
  const event = {
    ...calendar.readShadowFields({ title: "Leave", start: "2026-12-10", end: "2026-12-11", allDay: true }),
    source: "shadow", series: true, occurrence: "2026-12-10", noteKey: '["shadow","leave","2026-12-10"]',
  };
  plugin.shadows = [];
  const card = plugin.eventCard(new Element(), event, "2026-12-11", () => {});
  const calls = [];
  plugin.saveShadow = async (...args) => { calls.push(args); };
  card.dispatch("dragstart", { dataTransfer: { setData() {} } });
  header.dispatch("dragover", { dataTransfer: {} });
  assert.equal(header.children[0].options.text, "Leave");
  assert.equal(header.children[0].options.cls, "eventzoid-pending-day");
  card.dispatch("dragend");
  assert.equal(header.children.length, 0);
  assert.equal(header.classList.contains("is-eventzoid-drop-target"), false);
  card.dispatch("dragstart", { dataTransfer: { setData() {} } });
  header.dispatch("drop");
  const form = week.contentEl.children[0].children.find((child) => child.tag === "form");
  assert.equal(plugin.reschedulePreview.dropDay, "2026-12-12");
  assert.equal(plugin.reschedulePreview.next.start, "2026-12-11");
  await form.dispatch("submit");
  assert.equal(calls[0][1], "occurrence");
  assert.equal(calls[0][0].occurrence, "2026-12-10");
  assert.equal(calls[0][2].start, "2026-12-11");
  assert.equal(calls[0][2].end, "2026-12-12");
});

test("whole local series updates one guarded master and Escape discards its pending preview", async () => {
  const { plugin, week } = fixture();
  const master = { id: "series", title: "Focus", start: "2026-12-03T09:00", end: "2026-12-03T10:00",
    repeat: { type: "weekly", weekdays: [4], until: "2026-12-31" }, exceptions: {} };
  const day = calendar.civilDate("2026-12-10");
  const [event] = calendar.visibleShadows([master], day, calendar.addDays(day, 1));
  const next = calendar.moveEventToDay(event, "2026-12-10", "2026-12-11", 600);
  plugin.shadows = [master];
  let writes = 0;
  plugin.queueSave = async (change) => {
    const state = { shadows: structuredClone(plugin.shadows) };
    change(state);
    plugin.shadows = state.shadows;
    writes++;
  };
  const open = () => {
    plugin.openRescheduleDialog(week.contentEl, event, next, { position: { x: 1, y: 1 } });
    return plugin.rescheduleDialog;
  };
  let dialog = open();
  assert.equal(plugin.reschedulePreview.next.start, "2026-12-11T10:00");
  dialog.dispatch("keydown", { key: "Escape" });
  assert.equal(plugin.reschedulePreview, null);
  assert.equal(writes, 0);
  dialog = open();
  const form = dialog.children.find((child) => child.tag === "form");
  const all = form.children.at(-1).children.find((child) => child.options.text === "All events in series");
  assert.equal(all.disabled, false);
  await all.dispatch("click");
  assert.equal(writes, 1);
  assert.equal(plugin.shadows[0].start, "2026-12-04T10:00");
  assert.equal(plugin.shadows[0].end, "2026-12-04T11:00");
  assert.equal(plugin.shadows[0].repeat.until, "2027-01-01");
  assert.deepEqual(plugin.shadows[0].repeat.weekdays, [5]);
  assert.deepEqual(plugin.shadows[0].exceptions, {});
  plugin.shadows = [{ ...master, exceptions: { "2026-12-10": null } }];
  assert.match(plugin.shadowSeriesChange(event, next).reason, /skipped/);
  plugin.shadows = [master];
  plugin.notes = new Map([["a", { eventKey: event.noteKey }]]);
  assert.match(plugin.shadowSeriesChange(event, next).reason, /notes/);
  const extended = calendar.resizeTimedEvent(event, "end", 15);
  assert.equal(plugin.shadowSeriesChange(event, extended).anchorsChange, false);
});

test("resizing either edge preserves the other and enforces a 15-minute minimum", () => {
  const event = { source: "shadow", ...calendar.readShadowFields({
    title: "Focus", start: "2026-12-10T09:00", end: "2026-12-10T10:00",
  }) };
  const top = calendar.resizeTimedEvent(event, "start", 18);
  assert.equal(top.start, "2026-12-10T09:15");
  assert.equal(top.end, "2026-12-10T10:00");
  const bottom = calendar.resizeTimedEvent(event, "end", 29);
  assert.equal(bottom.start, "2026-12-10T09:00");
  assert.equal(bottom.end, "2026-12-10T10:30");
  assert.equal(calendar.resizeTimedEvent(event, "start", 51).start, "2026-12-10T09:45");
  assert.equal(calendar.resizeTimedEvent(event, "start", 55), null);
  assert.equal(calendar.resizeTimedEvent(event, "end", -55), null);
});

test("rolling view follows local midnight until paged, with yesterday as context only", async () => {
  const { week } = fixture();
  let today = calendar.civilDate("2026-12-30");
  week.app = { workspace: { requestSaveLayout() {} } };
  week.leaf = {
    getViewState: () => ({ state: week.getState() }),
    setViewState: ({ state }) => week.applyRange(state, today),
  };
  week.updateToday = () => {};
  week.applyRange({ fiveDay: true }, today);
  assert.deepEqual(week.routineDays(), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  await week.go(calendar.civilDate("2027-01-02"));
  assert.equal(week.routineDays()[0], "2026-12-30");
  assert.equal(week.getState().browseFrom, null);
  today = calendar.addDays(today, 1);
  week.tick(today);
  assert.equal(week.routineDays()[0], "2026-12-31");
  await week.navigate(week.anchor, { showYesterday: true });
  assert.equal(week.dayCount, 6);
  assert.equal(week.routineDays()[0], "2026-12-30");
  assert.equal(week.routineDays().at(-1), "2027-01-04");
  await week.page(1);
  assert.equal(week.routineDays()[0], "2027-01-04");
  assert.equal(week.getState().browseFrom, "2027-01-05");
  const saved = week.getState();
  today = calendar.addDays(today, 1);
  week.tick(today);
  assert.deepEqual(week.getState(), saved);
  const restored = fixture().week;
  restored.applyRange(saved, today);
  assert.deepEqual(restored.routineDays(), week.routineDays());
  await week.page(-1);
  assert.equal(week.routineDays()[0], "2026-12-30");
  await week.navigate(today, { browseFrom: null });
  assert.equal(week.routineDays()[1], "2027-01-01");
  week.tick(calendar.addDays(today, 1));
  assert.equal(week.routineDays()[1], "2027-01-02");
  await week.navigate(week.anchor, { fiveDay: false });
  assert.equal(week.dayCount, 7);
  assert.equal(week.routineDays()[0], "2026-12-28");
  await week.page(1);
  assert.equal(week.routineDays()[0], "2027-01-04");
});

test("five-day grid rebuilds date, load and timed rows and uses the visible dates for data and creation", async () => {
  const { plugin, week } = fixture();
  plugin.schedule = calendar.readSchedule({});
  plugin.taskStore = { calendars: [{ id: "one", name: "One" }] };
  week.registerEvent = week.reloadWeather = week.render = () => {};
  week.app = { vault: { on() {} } };
  week.contentEl.ownerDocument = { defaultView: { ResizeObserver: class { observe() {} }, setInterval() {} } };
  const requests = [];
  plugin.google = { connected: () => true, listCalendars: async () => [] };
  plugin.fetchGoogleGroups = async (first, after) => { requests.push(["google", first, after]); return []; };
  plugin.loadZoho = (view, first, after) => { requests.push(["zoho", first, after]); };
  let routines;
  plugin.habits = { forDates: async days => { routines = days; return days.map(() => []); } };
  await week.onOpen();
  await Promise.resolve();
  const toolbar = week.contentEl.children[0].children[0];
  const actions = toolbar.children.at(-1);
  assert.deepEqual(actions.children.map(button => button.options.attr["aria-label"] ?? button.children.at(-1).options.text),
    ["Add event", "Calendars", "Calendar settings"]);
  assert.ok(actions.children.every(button => button.options.attr["aria-haspopup"] === "dialog"));
  requests.length = 0;
  const today = calendar.civilDate("2026-03-29");
  week.applyRange({ fiveDay: true, showYesterday: true }, today);
  await Promise.resolve();
  assert.deepEqual(requests.map(([source, first, after]) => [source, calendar.dateKey(first), calendar.dateKey(after)]),
    [["zoho", "2026-03-28", "2026-04-03"], ["google", "2026-03-27", "2026-04-04"]]);
  assert.deepEqual(routines, week.routineDays());
  assert.equal(week.columns.length, 6);
  assert.equal(week.dateLabels.length, 6);
  assert.equal(week.loads.length, 6);
  assert.equal(week.table.style["--eventzoid-days"], "6");
  assert.equal(week.includesDay(calendar.civilDate("2026-04-03")), false);
  const workdays = [];
  for (const { column } of week.columns) column.toggleClass = (_, active) => workdays.push(active);
  week.updateSchedule();
  assert.deepEqual(workdays, [false, false, true, true, true, true]);
  let creation;
  plugin.eventEditorFor = () => ({ editEvent: (_, scope, draft) => { creation = draft; } });
  const timed = week.columns[5].timed;
  timed.dispatch("dblclick", { target: timed, clientY: 700 });
  assert.match(creation.start, /^2026-04-02T/);
  week.applyRange({ fiveDay: true }, today);
  assert.equal(week.headers.children.length, 6); // corner plus five dates
  assert.equal(week.loadRow.children.length, 6);
  assert.equal(week.body.children.length, 7); // clock, times and five dates
  assert.equal(week.routineDays()[0], "2026-03-29");
});

test("task deletion opens a compact confirmation with Cancel focused and accepts Escape", () => {
  const { plugin, week } = fixture();
  plugin.isTaskHidden = () => false;
  const editor = plugin.eventEditorFor(week);
  editor.confirmDelete({ title: "Keep me", taskCalendarId: "test" }, "series");
  const dialog = week.dialog;
  assert.ok(dialog.classList.contains("is-compact"));
  assert.equal(dialog.options.attr["aria-label"], "Delete task event?");
  assert.equal(dialog.children[0].children[1].options.attr["aria-label"], "Close");
  const footer = dialog.children.at(-1);
  assert.deepEqual(footer.children.map(child => child.options.text), ["Cancel", "Delete"]);
  assert.equal(footer.children[0].focused, true);
  dialog.dispatch("keydown", { key: "Escape" });
  assert.equal(dialog.open, false);
});

test("Calendars applies only changed Google selections and keeps other sources independent", async () => {
  const { plugin, week } = fixture();
  const saved = [];
  plugin.zoho = { account: () => null };
  plugin.google = { connected: () => true };
  plugin.googleVisibility = {};
  plugin.saveGoogleVisibility = async changes => saved.push(changes);
  plugin.reloadGoogle = () => {};
  week.googleCalendars = [{ id: "one", summary: "One", selected: true }, { id: "two", summary: "Two", selected: true }];
  week.renderTaskCalendars = panel => { panel.querySelectorAll = () => []; };
  await week.openCalendars();
  const [heading, nav, panels] = week.dialog.children;
  const [tasks, google] = panels.children[0].children;
  const [visibility, accounts] = nav.children;
  assert.deepEqual(nav.children.map(tab => tab.options.text), ["Visibility", "Accounts"]);
  assert.equal(heading.children[0].options.text, "Calendars");
  assert.equal(tasks.tag, "section");
  const form = google.children.at(-1);
  const [list, actions] = form.children;
  const [close, undo, apply] = actions.children;
  assert.equal(close.options.text, "Close");
  assert.equal(apply.options.text, "Apply Google changes");
  assert.equal(apply.disabled, true);
  const checkbox = list.children[1].children[0];
  const change = () => { checkbox.checked = false; list.dispatch("change"); };
  change();
  assert.equal(accounts.disabled, true);
  visibility.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(panels.children[1].hidden, true);
  undo.dispatch("click");
  assert.equal(checkbox.checked, true);
  assert.equal(accounts.disabled, false);
  assert.equal(saved.length, 0);
  change();
  await form.dispatch("submit");
  assert.deepEqual(saved, [{ two: false }]);
});

test("Calendars toggles session privacy and routes account management to the same dialog", async () => {
  const { plugin, week } = fixture();
  plugin.taskStore = { calendars: [] };
  plugin.shadows = [];
  plugin.google = { connected: () => false };
  plugin.zoho = { account: () => null };
  week.calendarsButton = new Element("button");
  plugin.redraw = () => week.updateCalendarsButton();
  await week.openCalendars();
  const dialog = week.dialog;
  const [, nav, panels] = dialog.children;
  const [visibility, accounts] = panels.children;
  const privacy = visibility.children[0].children[2].children[0];
  assert.equal(privacy.checked, false);
  for (const shown of [true, false]) {
    privacy.checked = shown;
    privacy.dispatch("change");
    assert.equal(plugin.showPrivateTaskCalendars, shown);
    assert.equal(week.calendarsButton.classList.contains("is-private-visible"), shown);
  }
  nav.children[0].dispatch("keydown", { key: "ArrowRight" });
  assert.equal(accounts.hidden, false);
  assert.equal(accounts.children[0].children[1].options.text, "Connect Zoho");
  assert.equal(accounts.children[1].children.at(-1).children.at(-1).options.text, "Sign in with Google");
  nav.children[1].dispatch("click");
  assert.equal(accounts.children.length, 2);
  assert.equal(week.dialog, dialog);
});

test("Accounts provides Google refresh and permission controls without loading visibility", () => {
  const { plugin, week } = fixture();
  plugin.google = { connected: () => true, canCreateEvents: () => false };
  plugin.zoho = { account: () => null };
  let refreshed = false;
  plugin.reloadGoogle = () => { refreshed = true; };
  week.openCalendars("accounts");
  const dialog = week.dialog;
  const [visibility, accounts] = dialog.children[2].children;
  assert.equal(visibility.children.length, 0);
  const google = accounts.children[1];
  assert.deepEqual(google.children.at(-2).children.map(b => b.options.text), ["Enable Google write access", "Disconnect Google"]);
  google.children.at(-1).children.at(-1).dispatch("click");
  assert.equal(refreshed, true);
  assert.equal(dialog.open, false);
});

test("Weather in calendar settings still finds, saves and clears a city", async () => {
  const { plugin, week } = fixture();
  plugin.schedule = calendar.readSchedule({});
  const place = { label: "Barcelona", latitude: 41.39, longitude: 2.16 };
  plugin.weather = { searchPlaces: async query => query === "Barcelona" ? [place] : [] };
  plugin.saveWeatherLocation = async location => { plugin.weatherLocation = location; };
  function openWeather() {
    week.openSchedule();
    const [, nav, panels] = week.dialog.children;
    nav.children.at(-1).dispatch("click");
    assert.equal(panels.children.at(-1).hidden, false);
    return panels.children.at(-1).children.at(-1);
  }
  const form = openWeather();
  const [field, results] = form.children;
  results.querySelectorAll = () => results.children;
  field.children[1].value = " Barcelona ";
  await form.dispatch("submit");
  await results.children[0].dispatch("click");
  assert.equal(plugin.weatherLocation, place);
  const actions = openWeather().children.at(-1);
  await actions.children.find(b => b.options.text === "Turn off weather").dispatch("click");
  assert.equal(plugin.weatherLocation, null);
});

test("calendar settings keep display preferences and time windows separate from schedule saves", async () => {
  const { plugin, week } = fixture();
  plugin.schedule = calendar.readSchedule({});
  let saved;
  plugin.habits = {
    getWindows: async () => [{ id: "night", label: "Night", start: "22:00", end: "06:00" }],
    setWindows: async windows => { saved = windows; },
  };
  week.openSchedule();
  const dialog = week.dialog;
  const [, nav, panels] = dialog.children;
  assert.deepEqual(nav.children.map(tab => tab.options.text), ["Display", "Schedule", "Time windows", "Habits", "Weather"]);
  assert.deepEqual(panels.children.map(panel => panel.hidden), [true, false, true, true, true]);
  nav.children[1].dispatch("keydown", { key: "ArrowLeft" });
  assert.equal(panels.children[0].hidden, false);
  assert.ok(panels.children[0].children.some(row => row.children[1]?.options.text === "Dim past events"));
  nav.children[2].dispatch("click");
  await Promise.resolve();
  const form = panels.children[2].children[0];
  assert.equal(form.children.at(-1).children.at(-1).options.text, "Save windows");
  await form.dispatch("submit");
  assert.deepEqual(saved, { night: { start: "22:00", end: "06:00" } });
  assert.equal(dialog.open, false);
});

test("full editor protects exceptions and linked notes but allows compatible changes", async () => {
  const { plugin } = fixture();
  const series = { id: "series", title: "Focus", start: "2026-12-03", end: "2026-12-03", allDay: true,
    repeat: { type: "weekly", weekdays: [4], until: "" }, exceptions: { "2026-12-10": null } };
  const event = { shadowId: series.id, series: true };
  plugin.updateLocalEvent = async (_, __, change) => change(series);
  const save = repeat => plugin.saveShadow(event, "series", { ...series, title: "Plan" }, repeat, { snapshot: series });
  await assert.rejects(save(calendar.readRepeat(null)), /skipped/);
  await assert.rejects(save({ ...series.repeat, weekdays: [5] }), /skipped/);
  plugin.notes = new Map([["journal", { eventKey: JSON.stringify(["shadow", series.id, "2026-12-17"]) }]]);
  await assert.rejects(save({ ...series.repeat, until: "2026-12-11" }), /linked notes/);
  assert.equal((await save({ ...series.repeat, until: "2026-12-24" })).title, "Plan");
});

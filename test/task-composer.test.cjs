// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/task-composer.js"), "utf8");
const composerModule = { exports: {} };
new Function("require", "module", "taskOptions", source)(
  name => name === "obsidian" ? {} : require(name), composerModule, {},
);
const { TaskComposer } = composerModule.exports;

test("calendar defaults follow the project without replacing a manual choice or a parent's calendar", () => {
  const optionsModule = { exports: {} };
  new Function("require", "module", "calendar", fs.readFileSync(path.join(__dirname, "../src/task-options.js"), "utf8"))(
    name => name === "obsidian" ? {} : require(name), optionsModule, require("../src/calendar"),
  );
  const options = Object.create(optionsModule.exports.TaskOptions.prototype);
  const calendars = [{ id: "inbox" }, { id: "work" }, { id: "personal" }];
  options.plugin = { taskStore: { calendars }, isTaskCalendarVisible: () => true };
  options.composer = {};
  const project = { calendarId: "work" };
  assert.equal(options.resolveCalendar(), "inbox");
  assert.equal(options.resolveCalendar(project), "work");
  assert.equal(options.resolveCalendar({ calendarId: "personal" }), "personal");
  assert.equal(options.resolveCalendar({ calendarId: "missing" }), "inbox");
  assert.equal(options.resolveCalendar(), "inbox");
  options.chosenCalendarId = "personal";
  assert.equal(options.resolveCalendar(project), "personal");
  options.composer.anchor = { event: { taskCalendarId: "inbox" } };
  assert.equal(options.resolveCalendar(project), "inbox");
});

function draft() {
  const above = { event: { shadowId: "parent", noteKey: "parent" } };
  const composer = Object.create(TaskComposer.prototype);
  composer.options = {};
  composer.list = { rows: [above] };
  Object.defineProperty(composer, "rowGap", { get: () => composer.list.rows.length });
  composer.move = (anchor, position) => {
    composer.anchor = anchor;
    composer.placement = { key: anchor.event.noteKey, position };
  };
  return composer;
}

function press(composer, options = {}) {
  const event = { key: "Tab", ...options,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
  };
  composer.onKeyDown(event);
  assert.equal(event.prevented, event.stopped);
  return Boolean(event.prevented);
}

test("Tab nests a task draft and Shift+Tab outdents, leaving focus navigation at the limits", () => {
  const composer = draft();
  assert.equal(press(composer, { shiftKey: true }), false);
  assert.equal(press(composer), true);
  assert.equal(composer.parentId, "parent");
  assert.equal(press(composer), false);
  assert.equal(press(composer, { shiftKey: true }), true);
  assert.deepEqual(composer.placement, { key: "parent", position: "after" });
  assert.equal(press(composer, { shiftKey: true }), false);
});

test("ineligible tasks and modified keys keep their native keyboard behavior", () => {
  const composer = draft();
  for (const options of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true },
    { key: "ArrowRight", altKey: true }, { key: "ArrowLeft", altKey: true }]) {
    assert.equal(press(composer, options), false);
  }
  assert.equal(composer.placement, undefined);
  composer.options.repeat = { type: "daily" };
  assert.equal(press(composer), false);
  composer.options.repeat = null;
  composer.list.rows[0].event.series = true;
  assert.equal(press(composer), false);
  composer.list.rows[0].event = { noteTask: {} };
  assert.equal(press(composer), false);
  composer.list.rows = [];
  assert.equal(press(composer), false);
});

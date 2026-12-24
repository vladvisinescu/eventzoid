// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");

test("loading across a clock gap and saving a setting preserves shadow records and overrides", async () => {
  const priorZone = process.env.TZ;
  try {
    const shadow = { id: "one", title: "At 02:15", start: "2026-03-29T02:15", end: "2026-03-29T02:45" };
    const series = {
      ...shadow, id: "series", repeat: { type: "daily", weekdays: [], until: "" },
      exceptions: { "2026-03-30": { ...shadow, start: "2026-03-29T02:20", end: "2026-03-29T02:50" } },
    };
    const records = [shadow, series];
    const visible = (items) => calendar.visibleShadows(items, calendar.civilDate("2026-03-29"), calendar.civilDate("2026-04-02"));
    process.env.TZ = "Europe/London";
    assert.ok(visible(records).some(({ shadowId }) => shadowId === shadow.id));
    process.env.TZ = "Europe/Madrid";
    assert.deepEqual(visible(records).map(({ occurrence }) => occurrence), ["2026-03-31", "2026-04-01"]);
    const code = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
    const result = { exports: {} };
    class Plugin {
      constructor() {
        this.app = {
          workspace: { on() {}, onLayoutReady() {}, getLeavesOfType: () => [] },
          metadataCache: { on() {} }, vault: { on() {}, getMarkdownFiles: () => [] },
        };
      }
      registerView() {}
      addCommand() {}
      addRibbonIcon() {}
      registerEvent() {}
      async loadData() { return { shadows: structuredClone(records) }; }
      async saveData(data) { this.saved = data; }
    }
    const dependencies = (name) => name === "obsidian" ? { ItemView: class {}, Plugin, addIcon() {} } : require(name);
    new Function("require", "module", "calendar", "google", "scratch", "weather", "day", "habits", "assist", "hours",
      "codexSessionsPrototype", "taskCalendars", "pickers", "workspaces", "inbox", "noteTasks", "projects", "contacts", "brainDump", "home", "integrations", code)(
      dependencies, result, calendar, { GoogleCalendar: class {} }, {}, { Weather: class {}, readWeatherLocation: () => null },
      {}, { RoutineStore: class {} }, { LlamaClient: class {} }, {}, { registerCodexSessions() {} },
      require("../src/task-calendars"), {}, { readWorkspaces: () => [], registerWorkspaces() {} }, {}, require("../src/note-tasks"),
      { Projects: class { refresh() {} } }, { Contacts: class { refresh() {} } }, { register() {} }, { register() {} }, { register() {} },
    );
    const plugin = new result.exports();
    await plugin.onload();
    await plugin.saveAssistModel("test-model");
    assert.deepEqual(plugin.saved.shadows, records);
    process.env.TZ = "Europe/London";
    assert.ok(visible(plugin.saved.shadows).some(({ shadowId }) => shadowId === shadow.id));
    assert.ok(visible(plugin.saved.shadows).some(({ occurrence }) => occurrence === "2026-03-30"));
  } finally {
    if (priorZone === undefined) delete process.env.TZ;
    else process.env.TZ = priorZone;
  }
});

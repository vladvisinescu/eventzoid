// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const { runInNewContext } = require("node:vm");
const bundle = require("../scripts/build.cjs");

async function mobile() {
  const files = new Map(), views = new Map(), commands = new Map();
  const data = { projects: [{ id: "p" }], savedWorkspaces: [{ name: "Desktop" }], contacts: [{ id: "c", title: "Studio", kind: "business" }, { id: "a", title: "Alex" }] };
  const vault = {
    on() {},
    getMarkdownFiles: () => [...files.values()].filter(f => f.extension === "md"),
    getAbstractFileByPath: path => files.get(path),
    getFileByPath: path => files.get(path),
    async read(file) { return file.data; },
    async createFolder() {},
    async create(path, text) {
      assert(!files.has(path));
      const file = { path, extension: path.split(".").pop(), basename: path.split("/").pop().split(".")[0], data: text };
      files.set(path, file);
      return file;
    },
    async process(file, edit) { file.data = edit(file.data); },
  };
  class Plugin {
    app = { vault, metadataCache: { on() {} }, workspace: {
      onLayoutReady(start) { this.ready = start; }, detachLeavesOfType() {}, getLeavesOfType: () => [],
    } };
    registerView(id, create) { views.set(id, create); }
    addCommand(command) { commands.set(command.id, command); }
    addRibbonIcon() {}
    registerEvent() {}
    async loadData() { return structuredClone(data); }
    async saveData(value) { Object.assign(data, structuredClone(value)); }
  }
  const module = { exports: {} };
  runInNewContext(bundle, {
    module, TextEncoder, TextDecoder, structuredClone, setTimeout, clearTimeout,
    crypto: { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) },
    require(name) {
      assert.equal(name, "obsidian", "Mobile imported " + name);
      return { Platform: { isMobile: true }, ItemView: class {}, MarkdownView: class {}, Plugin };
    },
  });
  const plugin = new module.exports();
  await plugin.onload();
  return { plugin, views, commands, vault, data, files };
}

test("the mobile bundle starts with only Obsidian, exposes Inbox and Day and waits for the workspace before opening Day", async () => {
  assert.equal(require("../manifest.json").isDesktopOnly, false);
  const { plugin, views, commands, files } = await mobile();
  assert.deepEqual([...views.keys()].sort(), ["eventzoid-day", "eventzoid-inbox"]);
  assert.deepEqual([...commands.keys()].sort(), ["day", "inbox", "task-new"]);
  assert.equal(files.size, 0);
  assert.equal(plugin.google, undefined);
  assert.equal(plugin.llama, undefined);
  plugin.onunload();
});

test("mobile creates the first task list, edits and checks tasks, and records habits", async () => {
  const { plugin } = await mobile();
  const calendarId = await plugin.taskStore.create("Work", "#459F9A");
  await plugin.refreshTaskCalendars();
  await plugin.createTask({ title: "Test #phone", start: null, end: null, allDay: false }, { calendarId });
  const [event] = plugin.inboxTasks().tasks;
  assert.equal(event.taskLabel, "Test");
  assert.equal(plugin.taggedTasks("phone").length, 1);
  await plugin.updateLocalEvent(event, null, record => ({ ...record, projectId: "p", contactId: "c" }));
  const day = "2026-12-07";
  await plugin.saveShadow(event, "series", { title: "Scheduled", start: day, end: day, allDay: true },
    { type: "none", weekdays: [], until: "" }, { calendarId, snapshot: plugin.taskStore.entries.get(event.shadowId).editableRecord });
  const saved = plugin.taskStore.entries.get(event.shadowId).editableRecord;
  assert.equal(saved.projectId, "p");
  assert.equal(saved.contactId, "c");
  assert.equal(plugin.upcomingTasks(new Date(2026, 11, 7), 7).groups.get(day)[0].title, "Scheduled");
  await plugin.setTaskChecked(event.shadowId, true);
  assert.equal(plugin.inboxTasks().completedCount, 1);
  await plugin.habits.add({ name: "Read", weekdays: [0], day, slots: [{ time: null }] });
  const [habit] = await plugin.habits.forDate(day);
  await plugin.habits.setChecked(day, habit, day + "T12:00:00Z");
  assert.ok((await plugin.habits.forDate(day))[0].checkedAt);
  plugin.onunload();
});

test("note completion uses desktop SHA-256 keys and retains settings synced after launch", async () => {
  const { plugin, data, vault } = await mobile();
  data.savedWorkspaces.push({ name: "New" });
  const prior = structuredClone(data);
  const file = await vault.create("Notes.md", "- [ ] Café");
  const cache = { listItems: [{ task: " ", position: { start: { line: 0 } } }] };
  await plugin.noteTasks.index(file, cache, file.data);
  const [event] = plugin.inboxTasks().tasks;
  await plugin.setNoteChecked(event, true);
  assert.equal(file.data, "- [x] Café");
  const key = createHash("sha256").update(JSON.stringify([file.path, 0, "Café"])).digest("hex");
  const { noteCompletions, ...rest } = data;
  assert.deepEqual(Object.keys(noteCompletions), [key]);
  assert.deepEqual(rest, prior);
  plugin.onunload();
});

test("mobile startup opens today once without replacing an unrelated tab or focusing the journal", async () => {
  const { plugin } = await mobile();
  const workspace = plugin.app.workspace;
  const leaf = { async setViewState(state) { this.state = state; } };
  workspace.getLeaf = mode => { assert.equal(mode, "tab"); return leaf; };
  workspace.revealLeaf = async current => { assert.equal(current, leaf); };
  workspace.setActiveLeaf = (current, options) => {
    assert.equal(current, leaf);
    assert.equal(options.focus, false);
  };
  await workspace.ready();
  assert.equal(leaf.state.type, "eventzoid-day");
  assert.equal(leaf.state.state.day, require("../src/calendar").dateKey(new Date()));
  plugin.onunload();
});

test("mobile reuses a restored Day tab, then preserves the date when returning from Inbox", async () => {
  const { plugin, views, commands } = await mobile();
  const workspace = plugin.app.workspace;
  const leaf = { async loadIfDeferred() {} };
  const view = leaf.view = views.get("eventzoid-day")(leaf);
  const visits = [];
  view.key = "2001-01-01";
  view.showDay = async key => { visits.push(key); view.key = key; };
  workspace.getLeavesOfType = type => type === "eventzoid-day" ? [leaf] : [];
  workspace.revealLeaf = async current => { assert.equal(current, leaf); };
  workspace.setActiveLeaf = () => {};
  await workspace.ready();
  assert.deepEqual(visits, [require("../src/calendar").dateKey(new Date())]);
  view.key = "2025-11-03";
  await commands.get("day").callback();
  assert.equal(view.key, "2025-11-03");
  assert.equal(visits.length, 1);
  plugin.onunload();
});

test("unloading before mobile layout restoration does not open a journal", async () => {
  const { plugin } = await mobile();
  plugin.onunload();
  plugin.openDay = () => assert.fail("Plugin already unloaded");
  await plugin.app.workspace.ready();
});

test("mobile can assign a saved contact without opening a desktop directory or writing plugin settings", async () => {
  const { plugin, data } = await mobile();
  const prior = structuredClone(data);
  assert.equal(plugin.contacts.sorted[0].title, "Alex");
  assert.equal(plugin.contacts.kindOf(plugin.contacts.find("a")).icon, "user");
  assert.equal(plugin.contacts.kindOf(plugin.contacts.find("c")).icon, "store");
  const calendarId = await plugin.taskStore.create("Work", "#459F9A");
  await plugin.refreshTaskCalendars();
  await plugin.createTask({ title: "Send quote", contactId: "c", start: null, end: null, allDay: false }, { calendarId });
  assert.equal([...plugin.taskStore.entries.values()][0].editableRecord.contactId, "c");
  assert.deepEqual(data, prior);
  plugin.onunload();
});

test("a stale full editor cannot overwrite Markdown changes or move a task back", async () => {
  const { plugin } = await mobile();
  const work = await plugin.taskStore.create("Work", "#459F9A");
  const home = await plugin.taskStore.create("Home", "#459F9A");
  await plugin.createTask({ title: "Call", description: "First", start: null, end: null, allDay: false }, { calendarId: work });
  const [event] = plugin.inboxTasks().tasks;
  const entry = plugin.taskStore.entries.get(event.shadowId);
  const snapshot = entry.editableRecord;
  const save = () => plugin.saveShadow(event, "series", { ...snapshot, title: "Later" }, snapshot.repeat, { calendarId: work, snapshot });
  entry.calendar.file.data = entry.calendar.file.data.replace("First", "Synced");
  await assert.rejects(save(), /changed/);
  assert.match(entry.calendar.file.data, /Synced/);
  await plugin.taskStore.update(event.shadowId, home, task => task);
  await assert.rejects(save(), /moved/);
  plugin.onunload();
});

// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const { runInNewContext } = require("node:vm");
const bundle = require("../scripts/build.cjs");

async function mobile() {
  const files = new Map(), views = new Map(), commands = new Map();
  const data = { projects: [{ id: "p", title: "Website", desktopOnly: true }], savedWorkspaces: [{ name: "Desktop" }], contacts: [{ id: "c", title: "Studio", kind: "business" }, { id: "a", title: "Alex" }] };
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
      on() {}, onLayoutReady(start) { this.ready = start; }, detachLeavesOfType() {}, getLeavesOfType: () => [],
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
    module, TextEncoder, TextDecoder, structuredClone, setTimeout, clearTimeout, URL,
    crypto: { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) },
    require(name) {
      assert.equal(name, "obsidian", "Mobile imported " + name);
      return { Platform: { isMobile: true }, ItemView: class { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; } }, MarkdownView: class {}, Plugin };
    },
  });
  const plugin = new module.exports();
  await plugin.onload();
  return { plugin, views, commands, vault, data, files };
}

test("the mobile bundle starts with only Obsidian, exposes Inbox and Day and waits for the workspace before opening Day", async () => {
  assert.equal(require("../manifest.json").isDesktopOnly, false);
  const { plugin, views, commands, files } = await mobile();
  assert.deepEqual([...views.keys()].sort(), ["eventzoid-contacts", "eventzoid-day", "eventzoid-inbox", "eventzoid-projects", "eventzoid-scratch", "eventzoid-week"]);
  assert.deepEqual([...commands.keys()].sort(), ["contacts", "day", "inbox", "open", "projects", "scratch", "scratch-new", "task-new"]);
  assert.equal(files.size, 0);
  assert.equal(plugin.google, undefined);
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
  plugin.habits.today = () => day;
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

test("note completion checks the desktop fingerprint without writing plugin data", async () => {
  const { plugin, data, vault } = await mobile();
  data.savedWorkspaces.push({ name: "New" });
  data.noteCompletions = { legacy: "2026-12-01" };
  const prior = structuredClone(data);
  plugin.saveData = () => assert.fail("Unrelated settings write");
  const file = await vault.create("Notes.md", "- [ ] Café");
  const cache = { listItems: [{ task: " ", position: { start: { line: 0 } } }] };
  await plugin.noteTasks.index(file, cache, file.data);
  const [event] = plugin.inboxTasks().tasks;
  assert.equal(event.noteTask.revision, createHash("sha256").update(file.data).digest("hex"));
  await plugin.setNoteChecked(event, true);
  assert.equal(file.data, "- [x] Café");
  assert.deepEqual(data, prior);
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
  view.showDay = async key => { visits.push(key); view.key = view.loadedDay = key; };
  workspace.getLeavesOfType = type => type === "eventzoid-day" ? [leaf] : [];
  workspace.revealLeaf = async current => { assert.equal(current, leaf); };
  workspace.setActiveLeaf = () => {};
  await workspace.ready();
  assert.deepEqual(visits, [require("../src/calendar").dateKey(new Date())]);
  view.key = view.loadedDay = "2025-11-03";
  await commands.get("day").callback();
  assert.equal(view.key, "2025-11-03");
  assert.equal(visits.length, 1);
  view.loadedDay = null;
  await commands.get("day").callback();
  assert.equal(visits[1], "2025-11-03");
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

test("mobile Memo lists only Markdown memos and opens new files in the native editor", async () => {
  const { plugin, views, vault } = await mobile();
  const leaf = { app: plugin.app, async openFile(file, options) { this.opened = { file, options }; } };
  const memo = leaf.view = views.get("eventzoid-scratch")(leaf);
  memo.newButton = { disabled: false };
  await vault.create("Elsewhere.md", "Outside");
  await vault.create("EventZoid Scratch/Plan.canvas", "{}");
  const old = await vault.create("EventZoid Scratch/Untitled memo.md", "Keep");
  old.stat = { mtime: 1 };
  await memo.createNote();
  const { file, options } = leaf.opened;
  file.stat = { mtime: 2 };
  assert.equal(file.path, "EventZoid Scratch/Untitled memo 2.md");
  assert.match(file.data, /eventzoid-type: Memo/);
  assert.equal(old.data, "Keep");
  assert.equal(options.state.mode, "source");
  assert.deepEqual(memo.files(), [file, old]);
  plugin.onunload();
});

test("mobile Projects can create, delete, pin and update while respecting concurrent edits", async () => {
  const { plugin, data } = await mobile();
  const project = plugin.projects.find("p");
  await plugin.projects.save(null, { title: "New", description: "", tracker: "" });
  const added = plugin.projects.active.find(p => p.title === "New");
  assert.ok(added.id);
  await plugin.projects.remove(added);
  assert.equal(plugin.projects.find(added.id), undefined);
  data.projects.push({ id: "other", title: "Other", opaque: 12 });
  await plugin.projects.save(project, { ...project, pinned: true });
  assert.equal(plugin.projects.find("p").pinned, true);
  assert.equal(data.projects[0].desktopOnly, true);
  assert.deepEqual(data.projects[1], { id: "other", title: "Other", opaque: 12 });
  data.projects[0].title = "Desktop edit";
  await assert.rejects(plugin.projects.save(plugin.projects.find("p"), project), /another device/);
  assert.equal(data.projects[0].title, "Desktop edit");
  plugin.onunload();
});

test("project calendar preferences survive pinning and sync, and can be cleared", async () => {
  const { plugin, data } = await mobile();
  const project = () => plugin.projects.find("p");
  assert.equal(project().calendarId, "");
  const calendarId = await plugin.taskStore.create("Work", "#459F9A");
  await plugin.refreshTaskCalendars();
  await plugin.projects.save(project(), { ...project(), calendarId });
  assert.equal(data.projects[0].calendarId, calendarId);
  await plugin.projects.save(project(), { ...project(), pinned: true });
  assert.equal(project().calendarId, calendarId);
  const previous = project();
  data.projects[0].calendarId = "pending-sync";
  await assert.rejects(plugin.projects.save(previous, previous), /another device/);
  await plugin.onExternalSettingsChange();
  assert.equal(project().calendarId, "pending-sync");
  await plugin.projects.save(project(), { ...project(), calendarId: "" });
  assert.equal(data.projects[0].calendarId, "");
  plugin.onunload();
});

test("mobile rejects ambiguous duplicate project IDs without changing the saved records", async () => {
  const { plugin, data } = await mobile();
  const project = plugin.projects.find("p");
  data.projects.push({ id: "p", title: "Another copy" });
  const prior = structuredClone(data);
  await assert.rejects(plugin.projects.save(project, { ...project, pinned: true }), /another device/);
  assert.deepEqual(data, prior);
  plugin.onunload();
});

test("mobile contact writes preserve synced siblings, desktop settings and task assignments", async () => {
  const { plugin, data } = await mobile();
  const prior = structuredClone(data);
  await plugin.contacts.save(null, { title: "Mira", phone: "123", kind: "person" });
  const mira = plugin.contacts.sorted.find(item => item.title === "Mira");
  assert.equal(mira.phone, "123");
  data.contacts[0].description = "Desktop notes";
  data.contacts[2].extra = "preserved";
  await plugin.contacts.save(mira, { ...mira, kind: "business", website: "https://example.org" });
  const edited = plugin.contacts.find(mira.id);
  assert.equal(edited.website, "https://example.org/");
  assert.equal(plugin.contacts.kindOf(edited).icon, "store");
  assert.equal(data.contacts[2].extra, "preserved");
  await assert.rejects(plugin.contacts.remove(mira), /another device/);
  const calendarId = await plugin.taskStore.create("Work", "#459F9A");
  await plugin.refreshTaskCalendars();
  await plugin.createTask({ title: "Call", contactId: mira.id, projectId: "p", start: null, end: null, allDay: false }, { calendarId });
  assert.equal(plugin.contacts.tasks(mira.id).length, 1);
  await plugin.contacts.remove(edited);
  assert.equal(plugin.contacts.find(mira.id), undefined);
  assert.equal(data.contacts[0].description, "Desktop notes");
  assert.equal(plugin.projects.tasks("p").length, 1);
  assert.deepEqual(data.projects, prior.projects);
  assert.deepEqual(data.savedWorkspaces, prior.savedWorkspaces);
  plugin.onunload();
});

test("Instagram handles and profile links round trip independently of contact websites", async () => {
  const { plugin, data } = await mobile();
  const studio = () => plugin.contacts.find("c");
  const save = instagram => plugin.contacts.save(studio(), { ...studio(), instagram });
  assert.equal(studio().instagram, "");
  await save(" @studio_42 ");
  assert.equal(studio().instagram, "studio_42");
  await save("https://www.instagram.com/Studio.42/?igsh=discard#fragment");
  assert.equal(data.contacts[0].instagram, "Studio.42");
  for (const invalid of ["https://instagram.com.example.org/test", "https://instagram.com/p/post/", "@..", "bad name"]) {
    await assert.rejects(save(invalid), /Instagram/);
  }
  data.contacts[0].website = "invalid";
  data.contacts[1].website = "https://example.org/";
  data.contacts[1].instagram = "javascript:alert(1)";
  await plugin.onExternalSettingsChange();
  assert.equal(studio().instagram, "Studio.42");
  assert.equal(studio().website, "");
  assert.equal(plugin.contacts.find("a").instagram, "");
  assert.equal(plugin.contacts.find("a").website, "https://example.org/");
  await save("");
  assert.equal(data.contacts[0].instagram, "");
  await plugin.contacts.save(null, { title: "Mira", instagram: "mira_42" });
  assert.equal(data.contacts.at(-1).instagram, "mira_42");
  plugin.onunload();
});

test("people and businesses keep additional links in order, independently of their website", async () => {
  const { plugin, data } = await mobile();
  for (const id of ["a", "c"]) {
    const contact = () => plugin.contacts.find(id);
    const save = links => plugin.contacts.save(contact(), { ...contact(), website: "https://example.org/", links });
    const first = "https://example.org/team";
    const second = "https://example.org/press?lang=en";
    await save([" " + first + " ", "", second]);
    assert.deepEqual([...contact().links], [first, second]);
    await assert.rejects(save([first, "javascript:alert(1)"]), /https/);
    await assert.rejects(save(["https://name:password@example.org"]), /credentials/);
    const record = data.contacts.find(item => item.id === id);
    assert.deepEqual(record.links, [first, second]);
    record.links.unshift("broken");
    await plugin.onExternalSettingsChange();
    assert.deepEqual([...contact().links], [first, second]);
    await save([second]);
    assert.deepEqual([...contact().links], [second]);
    await save([]);
    assert.equal(contact().links.length, 0);
    assert.equal(contact().website, "https://example.org/");
  }
  plugin.onunload();
});

test("mobile contact creation handles an empty work directory", async () => {
  const { plugin, data } = await mobile();
  delete data.contacts;
  await plugin.contacts.save(null, { title: "First" });
  assert.equal(data.contacts.length, 1);
  assert.equal(plugin.contacts.sorted[0].title, "First");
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

test("Week combines scheduled local tasks with habit slots, respecting visibility, repeats and midnight", async () => {
  const { plugin, views, files } = await mobile();
  const day = "2026-12-07";
  plugin.habits.today = () => day;
  const calendarId = await plugin.taskStore.create("Work", "#459F9A");
  await plugin.refreshTaskCalendars();
  await plugin.createTask({ title: "Overnight", start: day + "T23:45", end: "2026-12-08T01:00", allDay: false }, { calendarId });
  await plugin.createTask({ title: "Report", start: day, end: day, allDay: true },
    { calendarId, repeat: { type: "daily", until: "2026-12-09", weekdays: [] } });
  await plugin.createTask({ title: "Inbox", start: null, end: null, allDay: false }, { calendarId });
  await plugin.habits.add({ name: "Read", weekdays: [0], day, slots: [{ time: "15:00" }, { window: "morning" }] });
  await plugin.habits.add({ name: "Walk", weekdays: [0, 1], day, slots: [{ time: null }] });
  const view = views.get("eventzoid-week")({ app: plugin.app });
  // Exercise the packaged view's range calculation independently of Obsidian UI.
  view.center = new Date(2026, 11, 7);
  const read = async () => {
    view.days = view.schedule();
    view.render = () => { view.days = view.schedule(); };
    await view.loadHabits();
    return view.days.filter(d => d.key >= day).slice(0, 3).map(d => d.rows);
  };
  const [mon, tue] = await read();
  assert.equal(view.days.length, 35);
  assert.deepEqual(Array.from(mon, row => row.title), ["Report", "Read", "Read", "Overnight", "Walk"]);
  assert.equal(mon[1].timing, "Morning");
  assert.equal(tue[1].event.noteKey, mon[3].event.noteKey);
  assert.equal(tue[1].timing, "Continues – 01:00");
  assert.equal(tue.some(row => row.habit), false);
  plugin.habits.today = () => "2026-12-08";
  assert.equal((await read())[1].at(-1).title, "Walk");
  await plugin.setTaskChecked(tue[0].event.shadowId, true, tue[0].event.occurrence);
  await plugin.habits.setChecked(day, mon[2].habit, "2026-12-07T15:00:00Z");
  const [first, second, third] = await read();
  assert.deepEqual([first[0].done, second[0].done, third[0].done], [false, true, false]);
  assert.deepEqual([first[1].done, first[2].done], [false, true]);
  plugin.taskVisibility[calendarId] = false;
  assert.ok((await read()).every(rows => rows.every(row => row.habit)));
  plugin.taskVisibility[calendarId] = true;
  plugin.taskStore.calendars[0].isPrivate = true;
  assert.ok((await read()).every(rows => rows.every(row => row.habit)));
  assert.equal([...files.keys()].some(path => path.startsWith("EventZoid Days/")), false);
  plugin.onunload();
});

test("mobile Inbox keeps the current tab on return and explicitly focuses new task capture", async () => {
  const { plugin, views } = await mobile();
  const workspace = plugin.app.workspace;
  const leaf = { app: plugin.app, getViewState: () => ({ type: "eventzoid-inbox" }), async loadIfDeferred() {} };
  const view = leaf.view = views.get("eventzoid-inbox")(leaf);
  view.tab = "tags";
  view.selectTab = tab => { view.tab = tab; };
  workspace.getLeavesOfType = () => [leaf];
  workspace.revealLeaf = async () => {};
  workspace.setActiveLeaf = () => {};
  await plugin.openInbox();
  assert.equal(view.tab, "tags");
  await plugin.openInbox({ focusTask: true });
  assert.equal(view.tab, "inbox");
  plugin.onunload();
});

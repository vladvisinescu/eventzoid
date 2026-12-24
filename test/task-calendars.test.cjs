// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const calendar = require("../src/calendar");
const { TaskCalendarStore, TASK_COLORS } = require("../src/task-calendars");

const task = {
  id: "original-id", title: "Pick up the parcel", start: "2026-12-12T23:30", end: "2026-12-13T00:15",
  allDay: false, location: "", description: "Studio <!-- instructions -->",
  repeat: { type: "none", weekdays: [], until: "" }, exceptions: {},
};

function fixture(settings = {}) {
  const files = new Map();
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: (path) => files.get(path),
    getAbstractFileByPath: (path) => files.get(path),
    read: async (file) => file.contents,
    async process(file, change) { file.contents = change(file.contents); },
    async create(filename, contents) {
      const file = { path: filename, basename: path.basename(filename, ".md"), contents };
      files.set(filename, file);
      return file;
    },
  };
  return { files, store: new TaskCalendarStore(vault, async () => {}, calendar, async () => settings), vault };
}

test("Tasks can edit a Dataview checkbox while EventZoid preserves time, duration and identity", async () => {
  const { files, store } = fixture({ taskFormat: "dataview", globalFilter: "#task" });
  const calendarId = await store.create("Personal", TASK_COLORS[0][1]);
  await store.import(calendarId, [task]);
  const source = files.get("EventZoid Tasks/Personal.md");
  assert.match(source.contents, /^- \[ \] Pick up the parcel #task \[scheduled:: 2026-12-12\] \^eventzoid-original-id$/m);
  source.contents = source.contents
    .replace("- [ ] Pick up the parcel", "- [x] Pick up both parcels")
    .replace("[scheduled:: 2026-12-12]", "[priority:: high] (scheduled:: 2026-12-15) [done:: 2026-12-16]");
  await store.refresh();
  const { record, status } = store.entries.get(task.id);
  assert.deepEqual(record, { ...task, title: "Pick up both parcels", start: "2026-12-15T23:30", end: "2026-12-16T00:15" });
  assert.equal(status, "x");
  await store.update(task.id, null, (current) => ({ ...current, title: "Pick up three parcels" }));
  assert.match(source.contents, /^- \[x\] Pick up three parcels #task \[priority:: high\] \(scheduled:: 2026-12-15\) \[done:: 2026-12-16\] \^eventzoid-original-id$/m);
});

test("calendar moves retain the task block ID and note links, and renames retain the calendar ID and color", async () => {
  const { files, store } = fixture();
  const personal = await store.create("Personal", TASK_COLORS[0][1]);
  const work = await store.create("Work", TASK_COLORS[7][1]);
  const series = { ...task, repeat: { type: "daily", weekdays: [], until: "2026-12-19" },
    exceptions: { "2026-12-13": null, "2026-12-14": { ...task, start: "2026-12-15T10:00", end: "2026-12-15T10:30" } } };
  const events = (record) => calendar.visibleShadows([record], calendar.civilDate("2026-12-12"), calendar.civilDate("2026-12-20"));
  await store.import(personal, [series]);
  await store.import(personal, [series]);
  await store.update(task.id, work, (current) => current);
  assert.doesNotMatch(files.get("EventZoid Tasks/Personal.md").contents, /eventzoid-original-id/);
  const destination = files.get("EventZoid Tasks/Work.md");
  assert.equal(destination.contents.match(/\^eventzoid-original-id/g).length, 1);
  files.delete(destination.path);
  destination.path = "EventZoid Tasks/Studio.md";
  destination.basename = "Studio";
  destination.contents = destination.contents.replace(/"(#[A-F0-9]+)"/, "'$1'");
  files.set(destination.path, destination);
  await store.refresh();
  const entry = store.entries.get(task.id);
  assert.equal(entry.calendar.id, work);
  assert.equal(entry.calendar.name, "Studio");
  assert.equal(entry.calendar.color, TASK_COLORS[7][1]);
  assert.deepEqual(events(entry.record), events(series));
});

test("Day completion writes the native task status and preserves neighbouring Markdown", async () => {
  const { files, store } = fixture();
  const id = await store.create("Work", TASK_COLORS[1][1]);
  await store.import(id, [task]);
  const file = files.get("EventZoid Tasks/Work.md");
  file.contents += "\nProject notes\n\n- [ ] An unrelated task\n";
  await store.setChecked(task.id, true, (line, filePath) => {
    assert.equal(filePath, file.path);
    return line.replace("[ ]", "[x]").replace(" ^eventzoid", " ✅ 2026-12-12 ^eventzoid");
  });
  assert.match(file.contents, /- \[x\].*⏳ 2026-12-12 ✅ 2026-12-12 \^eventzoid-original-id/);
  await store.refresh();
  assert.equal(store.entries.get(task.id).status, "x");
  await store.setChecked(task.id, false, (line) => line.replace("[x]", "[ ]").replace(" ✅ 2026-12-12", ""));
  assert.match(file.contents, /- \[ \].*⏳ 2026-12-12 \^eventzoid-original-id/);
  assert.match(file.contents, /Project notes\n\n- \[ \] An unrelated task/);
});

test("the private flag is stored on the calendar and leaves native task lines intact", async () => {
  const { files, store } = fixture();
  const id = await store.create("Personal", TASK_COLORS[0][1]);
  await store.import(id, [task]);
  await store.refresh();
  assert.equal(store.calendar(id).isPrivate, false);
  const source = files.get("EventZoid Tasks/Personal.md");
  const taskLine = store.entries.get(task.id).line;
  await store.setPrivate(id, true);
  await store.refresh();
  assert.equal(store.calendar(id).isPrivate, true);
  assert.match(source.contents, /^eventzoid-private: true$/m);
  assert.equal(store.entries.get(task.id).line, taskLine);
  await store.setPrivate(id, false);
  await store.refresh();
  assert.equal(store.calendar(id).isPrivate, false);
});

test("nested native tasks can be checked, moved as a branch, and promoted when a parent is deleted", async () => {
  const { files, store } = fixture();
  const personal = await store.create("Personal", TASK_COLORS[0][1]);
  const work = await store.create("Work", TASK_COLORS[1][1]);
  const parent = { ...task, id: "parent", title: "Parent" };
  const child = { ...task, id: "child", title: "Child" };
  const grandchild = { ...task, id: "grandchild", title: "Grandchild" };
  await store.import(personal, [parent, task]);
  await store.import(personal, [child], parent.id);
  await store.import(personal, [grandchild], child.id);
  await store.setChecked(child.id, true);
  await store.refresh();
  assert.equal(store.entries.get(child.id).parentId, parent.id);
  assert.equal(store.entries.get(grandchild.id).parentId, child.id);
  assert.equal(store.entries.get(child.id).status, "x");
  assert.deepEqual(store.parentOptions(child.id).map(({ editableRecord }) => editableRecord.id), [parent.id, task.id]);
  await assert.rejects(() => store.setParent(parent.id, grandchild.id), /cannot be nested/);
  await store.setParent(child.id, task.id);
  await store.refresh();
  assert.equal(store.entries.get(child.id).parentId, task.id);
  await store.update(task.id, work, (current) => ({ ...current, title: "Moved branch" }));
  await store.refresh();
  const source = files.get("EventZoid Tasks/Personal.md").contents;
  const destination = files.get("EventZoid Tasks/Work.md").contents;
  assert.doesNotMatch(source, /eventzoid-(original-id|child|grandchild)/);
  assert.match(destination, /^- \[\/\] Moved branch.*\n  - Studio .*\n  - \[x\] Child.*\n    - Studio .*\n    - \[ \] Grandchild/m);
  assert.equal(store.entries.get(child.id).calendar.id, work);
  await store.update(task.id, null, () => null);
  await store.refresh();
  assert.equal(store.entries.get(child.id).parentId, null);
  assert.equal(store.entries.get(grandchild.id).parentId, child.id);
  await store.setParent(grandchild.id, null);
  await store.refresh();
  assert.equal(store.entries.get(grandchild.id).parentId, null);
});

test("positioned task creation and dragging preserve branch order and reject invalid destinations", async () => {
  const { files, store } = fixture();
  const personal = await store.create("Personal", TASK_COLORS[0][1]);
  const work = await store.create("Work", TASK_COLORS[1][1]);
  await store.import(personal, ["a", "b", "c"].map((id) => ({ ...task, id, title: id })));
  await store.import(personal, [{ ...task, id: "child", title: "Child" }], "b");
  await store.import(work, [{ ...task, id: "work", title: "Work" }]);
  await store.moveTask("b", "a", "inside");
  await store.refresh();
  assert.equal(store.entries.get("b").parentId, "a");
  assert.equal(store.entries.get("child").parentId, "b");
  await assert.rejects(store.moveTask("a", "child", "before"), /itself or its subtasks/);
  await assert.rejects(store.moveTask("b", "work", "inside"), /same calendar/);

  const draft = { ...task, id: "inserted", title: "Inserted" };
  await store.import(personal, [draft], null, { anchorId: "b", position: "before" });
  await store.import(personal, [draft], null, { anchorId: "b", position: "before" });
  await store.refresh();
  assert.equal(store.entries.get("inserted").parentId, "a");
  assert.deepEqual([...store.calendar(personal).entries.keys()], ["a", "inserted", "b", "child", "c"]);

  await store.moveTask("b", "c", "after");
  await store.refresh();
  assert.equal(store.entries.get("b").parentId, null);
  assert.equal(store.entries.get("child").parentId, "b");
  assert.deepEqual([...store.calendar(personal).entries.keys()], ["a", "inserted", "c", "b", "child"]);
  const markdown = files.get("EventZoid Tasks/Personal.md").contents;
  assert.match(markdown, /^- \[ \] b .*\^eventzoid-b\n  - Studio .*\n  - \[ \] Child .*\^eventzoid-child$/m);
  assert.equal(markdown.match(/\^eventzoid-inserted/g).length, 1);
});

test("an unscheduled subtask stays in its native checklist and can be scheduled or unscheduled again", async () => {
  const { files, store } = fixture({ taskFormat: "dataview" });
  const calendarId = await store.create("Personal", TASK_COLORS[0][1]);
  const child = { ...task, id: "inbox-child", title: "Inbox child", start: null, end: null };
  await store.import(calendarId, [task]);
  await store.import(calendarId, [child], task.id);
  const source = files.get("EventZoid Tasks/Personal.md");
  assert.match(source.contents, /^  - \[ \] Inbox child \^eventzoid-inbox-child$/m);
  await store.refresh();
  assert.equal(store.entries.get(child.id).record, null);
  assert.equal(store.entries.get(child.id).parentId, task.id);
  source.contents = source.contents.replace("Inbox child ^", "Inbox child [scheduled:: 2026-12-15] ^");
  await store.refresh();
  assert.equal(store.entries.get(child.id).record.start, "2026-12-15");
  assert.equal(store.entries.get(child.id).record.allDay, true);
  await store.update(child.id, null, (current) => ({ ...current, start: null, end: null, allDay: false }));
  await store.refresh();
  assert.equal(store.entries.get(child.id).record, null);
  assert.equal(store.entries.get(child.id).parentId, task.id);
  assert.match(source.contents, /^  - \[ \] Inbox child \^eventzoid-inbox-child$/m);
});

test("an interrupted calendar move preserves the source and rolls back an untouched destination copy", async () => {
  const { files, store, vault } = fixture();
  const personal = await store.create("Personal", TASK_COLORS[0][1]);
  const work = await store.create("Work", TASK_COLORS[1][1]);
  await store.import(personal, [task]);
  const process = vault.process;
  vault.process = async (file, change) => {
    if (file.basename === "Personal") file.contents = file.contents.replace(task.title, "Edited from Tasks");
    await process(file, change);
  };
  await assert.rejects(() => store.update(task.id, work, (current) => current), /task changed/i);
  assert.match(files.get("EventZoid Tasks/Personal.md").contents, /Edited from Tasks/);
  assert.doesNotMatch(files.get("EventZoid Tasks/Work.md").contents, /eventzoid-original-id/);
});

test("parent progress rolls up to the root, while completion requires every task including scheduled descendants", async () => {
  const { store, files } = fixture({ taskFormat: "dataview" });
  const calendarId = await store.create("Work", TASK_COLORS[0][1]);
  const root = { ...task, id: "root", start: null, end: null };
  await store.import(calendarId, [root]);
  await store.import(calendarId, [{ ...root, id: "middle" }], root.id);
  await store.import(calendarId, [task], "middle");
  const file = files.get("EventZoid Tasks/Work.md");
  const states = async () => {
    await store.refresh();
    return [...store.entries.values()].map(({ status, treeDone }) => [status, treeDone]);
  };
  await store.setChecked(task.id, true, (line) => line.replace("[ ]", "[x]").replace(" ^", " [completion:: 2026-12-14] ^"));
  assert.deepEqual(await states(), [["/", false], ["/", false], ["x", false]]);
  assert.equal(store.entries.get(task.id).record.title, task.title);
  assert.equal(store.entries.get(task.id).record.start, task.start);
  assert.match(file.contents, /\[completion:: 2026-12-14\]/);
  await store.setChecked("root", true);
  assert.deepEqual(await states(), [["x", false], ["/", false], ["x", false]]);
  await store.setChecked("middle", true);
  assert.deepEqual(await states(), [["x", true], ["x", true], ["x", true]]);
  await store.setChecked("middle", false);
  assert.deepEqual(await states(), [["x", false], ["/", false], ["x", false]]);
  await store.setChecked("root", false);
  await store.setChecked(task.id, false);
  assert.deepEqual(await states(), [[" ", false], [" ", false], [" ", false]]);
  assert.doesNotMatch(file.contents, /autoProgress/);
});

test("manual progress survives moving a started child out of a branch and reads do not modify Markdown", async () => {
  const { store, files } = fixture();
  const id = await store.create("Work", TASK_COLORS[1][1]);
  await store.import(id, [{ ...task, id: "first" }, { ...task, id: "second" }]);
  await store.import(id, [task], "first");
  const file = files.get("EventZoid Tasks/Work.md");
  const manual = file.contents.replace("  - [ ]", "  - [/]");
  file.contents = manual;
  await store.refresh();
  assert.equal(store.entries.get("first").inProgress, true);
  assert.equal(file.contents, manual);
  await store.setParent(task.id, "second");
  await store.refresh();
  assert.equal(store.entries.get("second").status, "/");
  await store.setParent(task.id, null);
  await store.refresh();
  assert.deepEqual([...store.entries.values()].map(({ status }) => status), [" ", " ", "/"]);
});

test("inline tag search prefers exact hits, excludes selected tags and creates only on a miss", () => {
  const { tagChoices, taskText, taggedTitle } = require("../src/task-calendars");
  const names = ["remix", "mixing", "Mix", "studio/drums"];
  assert.deepEqual(tagChoices("#mix", names, []), { matches: ["Mix", "mixing", "remix"] });
  assert.deepEqual(tagChoices("mi", names, ["mix"]), { matches: ["mixing", "remix"] });
  assert.deepEqual(tagChoices("field work", names, []), { matches: ["field-work"], create: true });
  assert.deepEqual(tagChoices("123", names, []).matches, []);
  assert.deepEqual(tagChoices("studio/drums", names, ["Studio/Drums"]).matches, []);
  const title = "Mix #Studio/Drums take #12 and C# #música";
  assert.deepEqual(taskText(title), { text: "Mix take #12 and C#", tags: ["Studio/Drums", "música"] });
  assert.equal(taggedTitle(title, ["studio/drums", "work"]), title + " #work");
});

test("native checkbox tags and multiline descriptions survive refresh and completion", async () => {
  const { store, files } = fixture({ globalFilter: "#task" });
  const calendarId = await store.create("Studio", TASK_COLORS[0][1]);
  const description = "First <take>\n\nSecond take #notes";
  const record = { ...task, title: "Record #studio #music", description };
  await store.import(calendarId, [record, { ...record, id: "inbox", start: null, end: null }]);
  await store.setChecked("inbox", true);
  await store.refresh();
  const source = files.get("EventZoid Tasks/Studio.md").contents;
  assert.match(source, /Record #studio #music #task ⏳ 2026-12-12/);
  assert.match(source, /- \[x\] Record #studio #music #task \^eventzoid-inbox/);
  for (const { editableRecord } of store.entries.values()) {
    assert.equal(editableRecord.title, record.title);
    assert.equal(editableRecord.description, description);
  }
});

const independent = { automaticDates: true, taskFormat: "dataview" };
test("sidebar edits preserve interleaved tasks, reject stale changes and protect nested content", async () => {
  const { store, files } = fixture(independent);
  const id = await store.create("Studio", TASK_COLORS[3][1]);
  const source = files.get("EventZoid Tasks/Studio.md");
  await store.import(id, [{ ...task, description: "First" }]);
  await store.import(id, [{ ...task, id: "child", description: "Inner" }], task.id);
  source.contents = source.contents.replace("    - Inner", "    - Inner\n  - Second\n    - Nested");
  await store.refresh();
  assert.equal(store.entries.get(task.id).record.description, "First\nSecond");
  assert.equal(store.entries.get("child").record.description, "Inner");
  const original = store.entries.get(task.id).editableRecord;
  await store.editDescription(original, null, "First\nLast");
  assert.match(source.contents, /    - Inner\n  - Last\n    - Nested/);
  await assert.rejects(store.editDescription(original, null, "Lost"), /changed/);
  await store.refresh();
  const updated = store.entries.get(task.id).editableRecord;
  await assert.rejects(store.editDescription(updated, null, ""), /nested/);
  await store.editDescription(updated, null, "Start\nLast\nExtra");
  assert.match(source.contents, /  - Start\n  - \[ \] Pick up/);
  assert.match(source.contents, /  - Last\n    - Nested\n  - Extra/);
  await store.setChecked(task.id, true);
  assert.match(source.contents, /\[created:: \d{4}-\d\d-\d\d\] \[completion:: /);
  await store.setChecked(task.id, false);
  assert.doesNotMatch(source.contents, /completion::/);
  await store.setCancelled(task.id, true);
  assert.match(source.contents, /\[-\].*\[cancelled:: /);
  await store.setCancelled(task.id, false);
  assert.doesNotMatch(source.contents, /cancelled::/);
});

test("editing a description leaves a manually removed schedule and checkbox untouched", async () => {
  const { store, files } = fixture(independent);
  const id = await store.create("Studio", TASK_COLORS[3][1]);
  await store.import(id, [task]);
  const source = files.get("EventZoid Tasks/Studio.md");
  source.contents = source.contents.replace(" [scheduled:: 2026-12-12]", "");
  const before = source.contents;
  await store.editDescription(task, null, "New text");
  assert.equal(source.contents, before.replace(task.description, "New text"));
});

test("description edits keep the series and its exceptions separate and allow clearing text", async () => {
  const { store } = fixture(independent);
  const id = await store.create("Studio", TASK_COLORS[3][1]);
  const date = "2026-12-19";
  const series = { ...task, repeat: { type: "weekly", weekdays: [6], until: "" },
    exceptions: { [date]: { title: "Special", start: date, end: date, allDay: true, description: "Once" } } };
  await store.import(id, [series]);
  await store.editDescription(series, "2026-12-12", "Default\nSecond line");
  await store.editDescription(series, date, "");
  await store.refresh();
  const saved = store.entries.get(task.id).editableRecord;
  assert.equal(saved.description, "Default\nSecond line");
  assert.deepEqual(saved.exceptions[date], { ...series.exceptions[date], description: "" });
  await store.editDescription(saved, "2026-12-12", "");
  await store.refresh();
  assert.equal(store.entries.get(task.id).editableRecord.description, "");
});

test("recurrence has one checkbox, durable per-date history and a fixed end date", async () => {
  const { store, files } = fixture(independent);
  const id = await store.create("Studio", TASK_COLORS[3][1]);
  const series = { ...task, repeat: { type: "weekly", weekdays: [6], until: "2026-12-26" },
    exceptions: { "2026-12-19": null } };
  await store.import(id, [series]);
  const complete = day => store.setChecked(task.id, true, null, day);
  await Promise.all([complete("2026-12-12"), complete("2026-12-12")]);
  await store.refresh();
  const entry = store.entries.get(task.id);
  assert.equal(entry.history.length, 1);
  assert.equal(entry.pending.date, "2026-12-26");
  assert.equal(entry.record.repeat.until, series.repeat.until);
  assert.equal(entry.record.description, task.description);
  assert.equal(entry.status, " ");
  assert.match(entry.line, /scheduled:: 2026-12-26/);
  assert.equal(files.get("EventZoid Tasks/Studio.md").contents.match(/\^eventzoid-/g).length, 1);
  await complete("2026-12-26");
  await store.refresh();
  assert.equal(store.entries.get(task.id).status, "x");
  assert.equal(store.entries.get(task.id).history.length, 2);
  await store.setChecked(task.id, false, null, "2026-12-12");
  await store.refresh();
  assert.equal(store.entries.get(task.id).pending.date, "2026-12-12");
  assert.equal(store.entries.get(task.id).history.length, 1);
});

test("recurrence cannot be introduced through import, edit or moving a task", async () => {
  const { store } = fixture(independent);
  const id = await store.create("Studio", TASK_COLORS[3][1]);
  const series = { ...task, id: "weekly", repeat: { type: "daily", until: "", weekdays: [] } };
  await store.import(id, [task, series]);
  await assert.rejects(store.import(id, [{ ...task, id: "bad" }], series.id), /stand alone/);
  await assert.rejects(store.setParent(series.id, task.id), /stand alone/);
  await assert.rejects(store.setParent(task.id, series.id), /stand alone/);
  await store.import(id, [{ ...task, id: "child" }], task.id);
  await assert.rejects(store.moveTask(series.id, "child", "before"), /stand alone/);
  for (const key of [task.id, "child"]) {
    await assert.rejects(store.update(key, null, current => ({ ...current, repeat: series.repeat })), /stand alone/);
  }
});

test("project and contact IDs round trip through planning, completion, recurrence, moving and clearing", async () => {
  const { store } = fixture({ automaticDates: true });
  const first = await store.create("Studio", TASK_COLORS[0][1]);
  const second = await store.create("Work", TASK_COLORS[1][1]);
  await store.import(first, [{ ...task, projectId: "music", contactId: "ada", start: null, end: null }]);
  const current = async () => {
    await store.refresh();
    return store.entries.get(task.id).editableRecord;
  };
  assert.equal((await current()).projectId, "music");
  await store.update(task.id, second, () => ({ ...task, repeat: { type: "daily", weekdays: [], until: "" } }));
  assert.equal((await current()).projectId, "music");
  await store.setChecked(task.id, true);
  assert.equal((await current()).projectId, "music");
  await store.update(task.id, null, value => ({ ...value, projectId: "code" }));
  assert.equal((await current()).projectId, "code");
  await store.update(task.id, null, value => ({ ...value, projectId: "" }));
  assert.equal((await current()).projectId, undefined);
  assert.equal((await current()).contactId, "ada");
  await store.update(task.id, null, value => ({ ...value, projectId: "music", contactId: "" }));
  assert.equal((await current()).contactId, undefined);
  assert.equal((await current()).projectId, "music");
  assert.equal(store.entries.get(task.id).history.length, 1);
});

test("an unfinished code block cannot swallow a new task or a moved branch", async () => {
  const { store, files } = fixture(independent);
  const from = await store.create("From", TASK_COLORS[0][1]);
  const to = await store.create("To", TASK_COLORS[0][1]);
  await store.import(from, [task]);
  await store.import(from, [{ ...task, id: "child" }], task.id);
  const dest = files.get("EventZoid Tasks/To.md");
  dest.contents += "~~~\n";
  const before = [...files.values()].map(file => file.contents);
  await assert.rejects(store.import(to, [{ ...task, id: "other" }]), /code block/);
  await assert.rejects(store.update(task.id, to, record => record), /code block/);
  assert.deepEqual([...files.values()].map(file => file.contents), before);
  dest.contents += "~~~\n";
  await store.update(task.id, to, record => record);
  await store.refresh();
  assert.equal(store.entries.get("child").calendar.id, to);
  assert.equal(store.entries.get("child").parentId, task.id);
});

test("corrupt recurrence history stays intact without blocking other calendars", async () => {
  const { store, files } = fixture(independent);
  const broken = await store.create("Broken", TASK_COLORS[0][1]);
  const other = await store.create("Other", TASK_COLORS[1][1]);
  await store.import(broken, [{ ...task, repeat: { type: "daily" } }]);
  const file = files.get("EventZoid Tasks/Broken.md");
  const damaged = file.contents = file.contents.replace('"exceptions":{}', '"exceptions":{},"history":null');
  await store.refresh();
  assert.ok(store.calendar(broken).invalidIds.has(task.id));
  await assert.rejects(store.import(broken, [{ ...task, id: "new" }]), /metadata/);
  await store.import(other, [{ ...task, id: "new" }]);
  await store.refresh();
  assert.equal(store.entries.get("new").calendar.id, other);
  assert.equal(file.contents, damaged);
});

test("extending a finished series reopens its checkbox and retains its history", async () => {
  const { store } = fixture(independent);
  const id = await store.create("Work", TASK_COLORS[0][1]);
  await store.import(id, [{ ...task, repeat: { type: "daily", until: "2026-12-12" } }]);
  await store.setChecked(task.id, true);
  await store.update(task.id, null, record => ({ ...record, repeat: { ...record.repeat, until: "2026-12-14" } }));
  await store.refresh();
  const entry = store.entries.get(task.id);
  assert.equal(entry.pending.day, "2026-12-13");
  assert.equal(entry.status, " ");
  assert.equal(entry.treeDone, false);
  assert.equal(entry.history.length, 1);
  assert.doesNotMatch(entry.fields, /completion::/);
});

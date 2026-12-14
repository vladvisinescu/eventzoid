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
  assert.match(destination, /^- \[\/\] Moved branch.*\n  - \[x\] Child.*\n    - \[ \] Grandchild/m);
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
  assert.match(markdown, /^- \[ \] b .*\^eventzoid-b\n  - \[ \] Child .*\^eventzoid-child$/m);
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

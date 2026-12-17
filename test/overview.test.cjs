const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");
const { schedule, duration, completed, noteIdentity } = require("../src/overview");
const taskCalendars = require("../src/task-calendars");

function load(name) {
  const mod = { exports: {} };
  const requireMock = name => name === "obsidian" ? { ItemView: class {}, Modal: class {} } : name === "electron" ? {} : require(name);
  new Function("require", "module", "calendar", "taskCalendars", fs.readFileSync(path.join(__dirname, "../src/" + name + ".js"), "utf8"))(
    requireMock, mod, calendar, taskCalendars);
  return mod.exports;
}
const { parseDump, capture, changeIndent, backspaceIndent, alignPaste, insertIndentedLine, register } = load("brain-dump");
const { Projects, stateOf } = load("projects");

test("capture skips blank lines, accepts spaces and tabs, and never creates missing levels", () => {
  const rows = parseDump("  a\r\n\r\n    b\n\t    c\n   d\n  e\n   f\ng");
  assert.deepEqual(rows.map(row => row.depth), [0,1,2,1,0,1,0]);
  assert.deepEqual(rows.map(row => row.title), [..."abcdefg"]);
  const plugin = { addCommand(command) { this.command = command; } };
  register(plugin);
  assert.deepEqual(plugin.command.hotkeys, [{ modifiers: ["Mod", "Shift"], key: "B" }]);
});

function draftField(value, selectionStart = value.length, selectionEnd = selectionStart) {
  return {
    value, selectionStart, selectionEnd, selectionDirection: "backward",
    setRangeText(text, start, end) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.setSelectionRange(start + text.length, start + text.length);
    },
    setSelectionRange(start, end, direction) {
      this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
    },
  };
}

test("the first line stays flush left with Tab and block selections", () => {
  for (const value of ["", "Plan"]) {
    const field = draftField(value);
    changeIndent(field, false);
    assert.equal(field.value, value);
    assert.equal(field.selectionStart, value.length);
  }
  const field = draftField("Plan\nA\nB", 0, 8);
  changeIndent(field, false);
  assert.equal(field.value, "Plan\n    A\n    B");
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, 16]);
  changeIndent(field, true);
  assert.equal(field.value, "Plan\nA\nB");
});

test("Backspace removes only the preceding indentation level, including on blank lines", () => {
  for (const prefix of ["    ", "\t", "  "]) {
    for (const title of ["", "Task"]) {
      const field = draftField("Root\n\t" + prefix + title, 6 + prefix.length);
      assert.equal(backspaceIndent(field), true);
      assert.equal(field.value, "Root\n\t" + title);
      assert.equal(field.selectionStart, 6);
      assert.equal(backspaceIndent(field), true);
      assert.equal(field.value, "Root\n" + title);
      assert.equal(field.selectionStart, 5);
      assert.equal(backspaceIndent(field), false);
    }
  }
});

test("Backspace leaves text, selections and column zero to the editor", () => {
  const text = "Root\n    Task name";
  for (const field of [draftField(text, 5), draftField(text, 14), draftField(text, 8, 10), draftField(text)]) {
    assert.equal(backspaceIndent(field), false);
    assert.equal(field.value, text);
  }
});

test("pasted outlines can start flush left without turning siblings into children", () => {
  const text = alignPaste("    Root\r\n        A\r\n    Next");
  assert.equal(text, "Root\n    A\nNext");
  assert.deepEqual(parseDump(text).map(row => row.depth), [0, 1, 0]);
  assert.equal(alignPaste("\tA\n\t\tB"), "A\n\tB");
  assert.equal(alignPaste("Plan\n    Task"), "Plan\n    Task");
});

test("Tab and Shift+Tab move just the selected lines", () => {
  const input = draftField("one\ntwo\nthree\nfour", 4, 14);
  changeIndent(input, false);
  assert.equal(input.value, "one\n    two\n    three\nfour");
  assert.equal(input.selectionDirection, "backward");
  assert.deepEqual([input.selectionStart, input.selectionEnd], [8, 22]);
  changeIndent(input, true);
  assert.equal(input.value, "one\ntwo\nthree\nfour");
  assert.deepEqual([input.selectionStart, input.selectionEnd], [4, 14]);
});

test("Tab moves the whole task from the middle or end of its title", () => {
  for (const cursor of [5, 7, 10]) {
    const field = draftField("Plan\nDraft", cursor);
    changeIndent(field, false);
    assert.equal(field.value, "Plan\n    Draft");
    assert.equal(field.selectionStart, cursor + 4);
    assert.equal(field.selectionEnd, cursor + 4);
    changeIndent(field, true);
    changeIndent(field, true);
    assert.equal(field.value, "Plan\nDraft");
    assert.equal(field.selectionStart, cursor);
  }
});

test("Enter keeps tabs and spaces and replaces the selection at the cursor", () => {
  for (const prefix of ["", "  ", "\t", "    ", "\t    "]) {
    const field = draftField("Root\n" + prefix + "ABCD", 6 + prefix.length, 8 + prefix.length);
    insertIndentedLine(field);
    assert.equal(field.value, "Root\n" + prefix + "A\n" + prefix + "D");
    assert.equal(field.selectionStart, field.value.length - 1);
    assert.equal(field.selectionEnd, field.selectionStart);
  }
});

test("repeated Enter and outdent on a blank line keep the intended Inbox hierarchy", () => {
  const field = draftField("Plan\n    Write\n        Detail");
  insertIndentedLine(field);
  insertIndentedLine(field);
  changeIndent(field, true);
  assert.ok(field.value.endsWith("\n        \n    "));
  assert.equal(field.selectionStart, field.value.length);
  assert.deepEqual(parseDump(field.value + "Review").map(row => row.depth), [0, 1, 2, 1]);
});

test("outdent clamps both ends inside partial indentation to their own line", () => {
  const field = draftField("  first\n    next", 1, 10);
  changeIndent(field, true);
  assert.equal(field.value, "first\nnext");
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, 6]);
});

test("one capture writes one unscheduled tree, never routes to private calendars and retries are safe", async () => {
  let writes = 0;
  const files = new Map();
  const vault = {
    getMarkdownFiles: () => [...files.values()],
    getFileByPath: path => files.get(path), getAbstractFileByPath: path => files.get(path),
    read: async file => file.contents,
    create: async (name, contents) => files.set(name, { path: name, basename: path.basename(name,".md"), contents }),
    async process(file, change) { writes++; file.contents = change(file.contents); },
  };
  const store = new taskCalendars.TaskCalendarStore(vault, async () => {}, calendar, async () => ({ automaticDates: true }));
  const privateId = await store.create("Inbox", taskCalendars.TASK_COLORS[0][1]);
  await store.setPrivate(privateId, true);
  const original = files.get("EventZoid Tasks/Inbox.md").contents;
  const plugin = { taskStore: store, app: { vault }, isTaskCalendarVisible: () => true, refreshTaskCalendars: () => store.refresh() };
  const draft = { rows: parseDump("Start\n  Listen\n    Listen\n  End\nReview ⏳ 2026-12-19").map((row,i) => ({...row, id:"d"+i})) };
  const before = writes;
  await capture(plugin,draft);
  assert.equal(writes, before + 1);
  assert.deepEqual([...store.entries.values()].map(e => e.parentId), [null,"d0","d1","d0",null]);
  assert.ok([...store.entries.values()].every(e => !e.record && !e.editableRecord.projectId));
  assert.equal(store.entries.get("d4").editableRecord.title, "Review ⏳ 2026-12-19");
  await capture(plugin,draft);
  assert.equal(store.entries.size,5);
  assert.equal(files.get("EventZoid Tasks/Inbox.md").contents,original);
  await store.setChecked("d2",true);
  await store.refresh();
  assert.equal(store.entries.get("d0").inProgress,true);
  assert.equal(completed({ ...plugin, isTaskCalendarVisible: () => true }, calendar.dateKey(new Date())).length, 1);
});

test("daily workload clips midnight, merges overlaps, excludes all-day and cancelled events and reveals gaps", () => {
  const date = calendar.civilDate("2026-12-16"), at = (h,m=0) => new Date(2026,11,16,h,m).getTime();
  const event = (a,b,extra) => ({ startMs: at(a), endMs: at(b), title: "Work", ...extra });
  const result = schedule([event(9,11), event(10,12), event(12,13), event(14,15), event(23,25), event(-2,1),
    event(1,7,{taskCancelled:true}),event(0,24,{allDay:true})],date,at(12,30));
  assert.equal(duration(result.minutes),"7h");
  assert.deepEqual(result.gaps.map(gap => gap.minutes), [480,60,480]);
  assert.equal(result.current.endMs, at(13));
  assert.equal(result.next.startMs, at(14));
  assert.equal(schedule([],date).minutes,0);
});

test("Done today follows the check-in date independently of the scheduled occurrence or Inbox date", () => {
  const date = "2026-12-16";
  const entry = (id, fields, status, extra) => ({editableRecord:{id,title:id},calendar:{name:"Work"}, fields,status,...extra});
  const entries = [
    entry("done","[completion:: 2026-12-16]","x"), entry("open","[completion:: 2026-12-16]"," "),
    entry("hidden","[completion:: 2026-12-16]","x",{calendar:{hidden:true}}),
    entry("cancelled","[cancelled:: 2026-12-16]","-"),
    entry("repeat","[completion:: 2026-12-16]","x",{history:[{day:"2026-12-11",checkedAt:new Date(2026,11,16,10).toISOString()}]}),
  ];
  const note = { noteTask:{file:{path:"Music.md"},line:4},title:"Sample",taskLabel:"Sample",taskDone:true };
  const host = {taskStore:{entries},isTaskCalendarVisible:c=>!c.hidden,noteTasks:{events:()=>[note]},noteCompletions:{[noteIdentity(note)]:date}};
  assert.deepEqual(completed(host,date).map(r=>r.title),["repeat","done","Sample"]);
  assert.deepEqual(completed(host,"2026-12-11"),[]);
});

test("parked projects return on their chosen day without using activity timestamps", () => {
  const plugin = { registerView(){}, addCommand(){}, addRibbonIcon(){} };
  const manager = new Projects(plugin, [
    { id: "a", title: "Study", pinned: true, updatedAt: 1 },
    { id: "b", title: "Music", pinned: true, state: "Parked", resurface: "2026-12-17" },
    { id: "c", title: "Archive", pinned: true, state: "Finished" },
  ]);
  assert.equal(manager.find("a").pinned, true);
  assert.equal("updatedAt" in manager.find("a"), false);
  assert.equal(manager.find("b").pinned, false);
  assert.equal(stateOf(manager.find("b"), "2026-12-16"), "Parked");
  assert.equal(stateOf(manager.find("b"), "2026-12-17"), "Active");
  assert.equal(manager.find("c").pinned, false);
  assert.equal(stateOf(manager.find("c"), "2026-12-17"), "Finished");
});

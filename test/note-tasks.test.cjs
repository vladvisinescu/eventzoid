// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { NoteTasks, extract, checkedText } = require("../src/note-tasks");
const { taskText } = require("../src/task-calendars");

const file = { path: "Sessions/First.md", basename: "First" };
const item = (line, task = " ") => ({ position: { start: { line } }, task });

test("Inbox uses cached checkboxes, skips examples and changes only the requested marker", () => {
  const text = ["## Samples", "- [ ] Export #music", "- [ ] Export #music", "  - Listen", "> 1. [x] Mix", "```", "- [ ] Ignore", "```"].join("\r\n");
  const rows = extract(file, text, [item(1), item(2), item(3, null), item(4, "x")], taskText);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1].tags, ["music"]);
  assert.notEqual(rows[0].shadowId, rows[1].shadowId);
  assert.equal(rows[2].taskDone, true);
  assert.equal(checkedText(rows[1].noteTask, text, true), text.replace("] Export #music\r\n- [ ]", "] Export #music\r\n- [x]"));
  assert.equal(checkedText(rows[2].noteTask, text, false), text.replace("[x]", "[ ]"));
  assert.throws(() => checkedText(rows[0].noteTask, "New\n" + text, true), /changed/);
});

test("note index skips managed calendars and tracks renames, deleted tasks and stale async reads", async () => {
  let finish;
  const source = { ...file };
  const index = new NoteTasks({ vault: { cachedRead: () => new Promise(resolve => { finish = resolve; }) } }, taskText, () => {});
  const cache = { listItems: [item(0)] };
  const pending = index.index(source, cache);
  await index.index(source, cache, "- [ ] Updated");
  finish("- [ ] Old");
  await pending;
  assert.equal([...index.events()][0].title, "Updated");
  index.forget(source);
  source.path = "Moved.md";
  await index.index(source, cache, "- [ ] Moved");
  assert.equal([...index.events()].length, 1);
  await index.index(source, { ...cache, frontmatter: { "eventzoid-task-calendar": "studio" } }, "- [ ] Managed");
  assert.equal([...index.events()].length, 0);
});

test("Inbox edits the live editor without overwriting an unsaved note", async () => {
  let value = "Before\n- [ ] Test\nAfter";
  const editor = { getValue: () => value, replaceRange: (mark, from, to) => {
    assert.deepEqual(from, { line: 1, ch: 3 });
    assert.deepEqual(to, { line: 1, ch: 4 });
    value = value.replace(/\[.\]/, "[" + mark + "]");
  } };
  const workspace = { getLeavesOfType: () => [{ view: { file, getMode: () => "source", editor } }] };
  const index = new NoteTasks({ workspace }, taskText, () => {});
  await index.index(file, { listItems: [item(1)] }, value);
  const event = [...index.events()][0];
  await index.toggle(event.noteTask, true);
  assert.equal(value, "Before\n- [x] Test\nAfter");
  await index.toggle(event.noteTask, false);
  assert.equal(value, "Before\n- [ ] Test\nAfter");
});

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const calendar = require("../src/calendar");
const habits = require("../src/habits");
const journal = require("../src/journal");

const source = fs.readFileSync(path.join(__dirname, "../src/day.js"), "utf8");
const day = { exports: {} };
class TFile {
  constructor(path, data) { this.path = path; this.data = data; }
}
class MarkdownView {
  constructor(leaf) { this.app = leaf.app; }
}
const obsidian = () => ({ MarkdownView, TFile });
new Function("require", "module", "calendar", "habits", "journal", source)(obsidian, day, calendar, habits, journal);
const { DayView, DAY_KEYS_PROPERTY, ensureDayDashboard } = day.exports;

test("existing Day Bases get event-only links without rewriting custom views", async () => {
  const base = new TFile(journal.DAY_BASE,
    "filters:\n  and:\n    - 'note[\"eventzoid-date\"] != null && note[\"eventzoid-date\"] == this.note[\"eventzoid-date\"]'\nviews:\n  - name: My view\n");
  const files = new Map([[base.path, base]]);
  const vault = {
    getAbstractFileByPath: (path) => files.get(path),
    read: async (file) => file.data,
    async process(file, change) { file.data = change(file.data); },
    async create(path, data) {
      const file = new TFile(path, data);
      files.set(path, file);
      return file;
    },
  };
  const plugin = { app: { vault }, async ensureNoteFolder() {} };
  const note = await ensureDayDashboard(plugin, "2026-12-09");
  assert.match(base.data, /note\["eventzoid-event"\] == null && note\["eventzoid-date"\]/);
  assert.match(base.data, /name: My view/);
  assert.ok(note.data.includes(journal.BASE_EMBED));
  const migrated = base.data;
  assert.equal(await ensureDayDashboard(plugin, "2026-12-09"), note);
  assert.equal(base.data, migrated);
});

test("an open Day updates event-linked notes and ignores an older refresh result", async () => {
  const file = new TFile("EventZoid Days/2026-12-09.md", "");
  const properties = { [DAY_KEYS_PROPERTY]: [] };
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter: properties }) },
    fileManager: { async processFrontMatter(target, change) { assert.equal(target, file); change(properties); } },
  };
  const pending = [];
  const plugin = { noteEventKeysForDay: () => new Promise((resolve) => pending.push(resolve)) };
  const view = new DayView({ app }, plugin);
  view.status = { textContent: "" };
  view.file = file;
  view.key = view.loadedDay = "2026-12-09";
  const old = view.refreshEventKeys();
  const recent = view.refreshEventKeys();
  pending[1](["series-note"]);
  await recent;
  pending[0]([]);
  await old;
  assert.deepEqual(properties[DAY_KEYS_PROPERTY], ["series-note"]);
  const removed = view.refreshEventKeys();
  pending[2]([]);
  await removed;
  assert.deepEqual(properties[DAY_KEYS_PROPERTY], []);
});

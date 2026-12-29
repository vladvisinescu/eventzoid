// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const bundle = require("../scripts/build.cjs");

async function desktop() {
  const commands = new Set(), views = new Set();
  class MarkdownView {}
  class Plugin {
    app = {
      workspace: { onLayoutReady() {}, getLeavesOfType: () => [] },
      vault: { on() {}, getMarkdownFiles: () => [] },
      metadataCache: { on() {} },
      secretStorage: { getSecret: () => null },
    };
    registerView(id) { assert.ok(!views.has(id)); views.add(id); }
    addCommand({ id }) { assert.ok(!commands.has(id)); commands.add(id); }
    registerEvent() {}
    registerInterval() {}
    addRibbonIcon() {}
    async loadData() { return null; }
    async saveData() { assert.fail("Unexpected settings write"); }
  }
  const module = { exports: {} };
  runInNewContext(bundle, {
    module, window: { setInterval: () => 1 }, URL, TextEncoder, TextDecoder, clearTimeout, setTimeout, structuredClone,
    require(name) {
      if (name === "obsidian") return {
        Platform: { isMobile: false, isDesktop: true }, ItemView: class {}, Modal: class {},
        MarkdownView, Plugin, addIcon() {},
        requestUrl() { assert.fail("Unexpected network request"); },
      };
      if (name === "electron") return { shell: {} };
      if (name === "node:http") return {};
      assert.equal(name, "node:crypto");
      return require(name);
    },
  });
  const plugin = new module.exports();
  await plugin.onload();
  return { plugin, commands, views, MarkdownView };
}

test("desktop bundle registers planner and optional commands without connecting or writing on startup", async () => {
  const { plugin, commands, views } = await desktop();
  for (const id of ["open", "inbox", "day", "scratch", "google", "todoist", "zoho", "manage-workspaces"]) {
    assert.ok(commands.has(id), id);
  }
  assert.ok(views.has("eventzoid-week"));
  assert.ok(views.has("eventzoid-day"));
  assert.ok(views.has("eventzoid-todoist"));
  plugin.onunload();
});

test("Properties collapses once per loaded note in each pane, including delayed Memo loads", async () => {
  const { plugin, MarkdownView } = await desktop();
  const events = new Map(), calls = [];
  const first = {}, second = {};
  const pane = (name, data) => ({ view: Object.assign(new MarkdownView(), {
    file: first, data, metadataEditor: { setCollapse(value) { calls.push([name, value]); } },
  }) });
  const note = pane("note", "loaded"), memo = pane("memo", null);
  const panes = { markdown: [note], "eventzoid-scratch": [memo] };
  const workspace = plugin.app.workspace;
  workspace.on = (name, callback) => events.set(name, callback);
  workspace.getLeavesOfType = type => panes[type] ?? [];
  plugin.collapsePropertiesOnOpen();
  assert.deepEqual(calls, [["note", true]]);
  events.get("file-open")(first);
  memo.view.data = "loaded";
  events.get("layout-change")();
  events.get("layout-change")();
  assert.deepEqual(calls.splice(0), [["note", true], ["memo", true]]);
  note.view.file = second;
  events.get("file-open")(second);
  panes.markdown.push(pane("split", "loaded"));
  events.get("layout-change")();
  note.view.file = first;
  events.get("file-open")(first);
  assert.deepEqual(calls, [["note", true], ["split", true], ["note", true]]);
  plugin.onunload();
});

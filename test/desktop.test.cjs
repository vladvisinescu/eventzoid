// SPDX-License-Identifier: MPL-2.0
const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const bundle = require("../scripts/build.cjs");

test("desktop bundle registers planner and optional commands without connecting or writing on startup", async () => {
  const commands = new Set(), views = new Set();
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
        MarkdownView: class {}, Plugin, addIcon() {},
        requestUrl() { assert.fail("Unexpected network request"); },
      };
      if (name === "electron") return { shell: {} };
      if (name === "node:http" || name === "node:child_process") return {};
      assert.equal(name, "node:crypto");
      return require(name);
    },
  });
  const plugin = new module.exports();
  await plugin.onload();
  for (const id of ["open", "inbox", "day", "scratch", "google", "todoist", "zoho", "manage-workspaces"]) {
    assert.ok(commands.has(id), id);
  }
  assert.ok(views.has("eventzoid-week"));
  assert.ok(views.has("eventzoid-day"));
  assert.ok(plugin.llama);
  plugin.onunload();
});

// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { register } = require("../src/opentodo");

async function fixture(url, enabled = true) {
  const tabs = [], notices = [], shown = [], actions = {};
  const adapter = {
    exists: async path => path === "plugins/eventzoid/opentodo.json" && url !== undefined,
    read: async () => JSON.stringify({ url }),
  };
  const workspace = {
    getLeavesOfType: type => tabs.filter(t => t.getViewState().type === type),
    getLeaf(mode) {
      assert.equal(mode, "tab");
      let state = { type: "empty" };
      const leaf = {
        getViewState: () => state,
        async setViewState(next) { state = enabled ? next : { type: "unknown" }; },
        detach() { tabs.splice(tabs.indexOf(leaf), 1); },
      };
      tabs.push(leaf);
      return leaf;
    },
    revealLeaf: leaf => shown.push(leaf),
  };
  await register({
    manifest: { dir: "plugins/eventzoid" },
    app: { workspace, vault: { adapter } },
    addCommand: command => { actions[command.id] = command.callback; },
    addRibbonIcon: (_, __, action) => { actions.ribbon = action; },
  }, class { constructor(message) { notices.push(message); } });
  return { tabs, actions, notices, shown, workspace };
}

test("OpenTodo opens a single core Web Viewer and preserves the current task on reuse", async () => {
  const { tabs, actions, notices, shown, workspace } = await fixture("https://todo.example.com");
  const other = workspace.getLeaf("tab");
  await other.setViewState({ type: "webviewer", state: { url: "https://todo.example.com.fake/" } });
  await Promise.all([actions.opentodo(), actions.ribbon()]);
  assert.equal(tabs.length, 2);
  assert.deepEqual(tabs[1].getViewState(), { type: "webviewer", active: true, state: { url: "https://todo.example.com/" } });
  const task = { type: "webviewer", state: { url: "https://todo.example.com/?task=123" } };
  await tabs[1].setViewState(task);
  await actions.ribbon();
  assert.equal(tabs.length, 2);
  assert.deepEqual(tabs[1].getViewState(), task);
  assert.deepEqual(shown, [tabs[1], tabs[1]]);
  assert.deepEqual(notices, []);
});

test("OpenTodo only registers for an opted-in vault with a plain HTTPS origin", async () => {
  assert.deepEqual((await fixture()).notices, []);
  for (const url of [undefined, "http://example.org", "https://foo@example.org", "https://example.org/?token=test", "bad"]) {
    assert.deepEqual((await fixture(url)).actions, {});
  }
});

test("missing Web Viewer shows a notice and cleans up the new empty tab", async () => {
  const { actions, tabs, notices } = await fixture("https://example.org/", false);
  await actions.opentodo();
  assert.equal(tabs.length, 0);
  assert.match(notices[0], /Web viewer/);
});

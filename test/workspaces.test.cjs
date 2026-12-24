// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/workspaces.js"), "utf8");
const mod = { exports: {} };
new Function("require", "module", source)((name) => name === "obsidian" ? { Modal: class {} } : require(name), mod);
const { readWorkspaces, registerWorkspaces } = mod.exports;

function fixture() {
  let current = {
    main: { type: "split", children: [{ type: "tabs", children: [{ type: "leaf", state: { type: "markdown", state: { file: "Today.md" } } }] }] },
    left: { type: "split", collapsed: true }, right: { type: "split", collapsed: false },
    floating: { type: "floating", children: [] }, active: "active-id",
    "left-ribbon": { hiddenItems: {} }, lastOpenFiles: ["Recent.md"], unrelated: "ignore",
  };
  const loads = [];
  let saves = 0;
  const workspace = {
    layoutReady: true,
    getLayout: () => current,
    async changeLayout(layout) { loads.push(structuredClone(layout)); current = layout; },
    requestSaveLayout() { saves++; },
  };
  const plugin = {
    app: { workspace },
    savedWorkspaces: [],
    addRibbonIcon() {},
    addCommand() {},
    async queueSave(update) {
      const state = { savedWorkspaces: this.savedWorkspaces };
      update(state);
      this.savedWorkspaces = state.savedWorkspaces;
    },
  };
  return { manager: registerWorkspaces(plugin), workspace, loads, saves: () => saves };
}

const identity = { name: "Writing", icon: "book-open", color: "#E87873" };

test("workspace create, edit, restore and delete operate on snapshots and preserve the current ribbon", async () => {
  const { manager, workspace, loads, saves } = fixture();
  await manager.save(null, identity, false);
  const [record] = manager.records;
  assert.equal(record.name, identity.name);
  assert.equal(record.icon, identity.icon);
  assert.equal(record.color, identity.color);
  assert.deepEqual(Object.keys(record.layout), ["main", "left", "right", "floating", "active"]);
  const live = workspace.getLayout();
  const leaf = live.main.children[0].children[0];
  leaf.state.state.file = "Another.md";
  live["left-ribbon"] = { hiddenItems: { different: true } };
  await manager.save(record.id, { ...identity, name: "Drafting" }, false);
  assert.equal(manager.records[0].layout.main.children[0].children[0].state.state.file, "Today.md");
  await manager.load(record.id);
  assert.equal(loads[0].main.children[0].children[0].state.state.file, "Today.md");
  assert.deepEqual(loads[0]["left-ribbon"], { hiddenItems: { different: true } });
  assert.equal(saves(), 1);
  workspace.getLayout().main.children[0].children[0].state.state.file = "Revised.md";
  await manager.save(record.id, identity, true);
  assert.equal(manager.records[0].layout.main.children[0].children[0].state.state.file, "Revised.md");
  await manager.delete(record.id);
  assert.deepEqual(manager.records, []);
  assert.equal(loads.length, 1);
});

test("a failed workspace load restores the previous layout and clears the switch guard", async () => {
  const { manager, workspace } = fixture();
  assert.deepEqual(readWorkspaces(null), []);
  await manager.save(null, identity, false);
  const before = workspace.getLayout();
  let attempts = 0;
  workspace.changeLayout = async (target) => {
    attempts++;
    if (attempts === 1) throw new Error("Failed to load");
    assert.deepEqual(target, before);
  };
  await assert.rejects(() => manager.load(manager.records[0].id), /previous layout was restored/);
  assert.equal(attempts, 2);
  assert.equal(manager.switching, false);
});

test("restoring an older workspace replaces only the retired tab on a copy", async () => {
  const { manager, workspace, loads } = fixture();
  const tabs = { type: "tabs", children: [
    { type: "leaf", id: "one", state: { type: "eventzoid-codex-sessions" } },
    { type: "leaf", id: "two", state: { type: "eventzoid-projects" } },
  ] };
  workspace.getLayout().right.children = [tabs];
  await manager.save(null, identity, false);
  const [record] = manager.records;
  await manager.load(record.id);
  const restored = loads[0].right.children[0].children;
  assert.equal(restored[0].state.type, "empty");
  assert.deepEqual(restored[1], tabs.children[1]);
  assert.deepEqual(record.layout.right.children[0], tabs);
});

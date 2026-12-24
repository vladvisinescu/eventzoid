// SPDX-License-Identifier: MPL-2.0
// The core Web Viewer owns the session and the tab, including workspace restore.
function serverOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.href !== url.origin + "/") {
    throw new Error("Expected an HTTPS server address");
  }
  return url.origin;
}

async function showServer(workspace, origin) {
  const existing = workspace.getLeavesOfType("webviewer").find(leaf => {
    const url = leaf.getViewState().state?.url;
    return typeof url === "string" && (url === origin || url.startsWith(origin + "/"));
  });
  if (existing) return workspace.revealLeaf(existing);

  const leaf = workspace.getLeaf("tab");
  try {
    await leaf.setViewState({ type: "webviewer", active: true, state: { url: origin + "/" } });
    if (leaf.getViewState().type !== "webviewer") throw new Error("Web Viewer unavailable");
  } catch (error) {
    if (["empty", "unknown"].includes(leaf.getViewState().type)) leaf.detach();
    throw error;
  }
  await workspace.revealLeaf(leaf);
}

async function register(plugin, Notice) {
  const dir = plugin.manifest?.dir;
  if (!dir) return;
  const file = dir + "/opentodo.json";
  const { adapter } = plugin.app.vault;
  let origin;
  try {
    if (!await adapter.exists(file)) return;
    origin = serverOrigin(JSON.parse(await adapter.read(file)).url);
  } catch {
    new Notice("Check the HTTPS server URL in EventZoid’s opentodo.json.");
    return;
  }
  let pending;
  const open = () => {
    pending ??= showServer(plugin.app.workspace, origin)
      .catch(() => new Notice("Could not open OpenTodo. Enable Web viewer under Settings → Core plugins."))
      .finally(() => { pending = null; });
    return pending;
  };
  plugin.addRibbonIcon("globe-2", "Open OpenTodo", open);
  plugin.addCommand({ id: "opentodo", name: "Open OpenTodo", callback: open });
}

module.exports = { register };

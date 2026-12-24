// SPDX-License-Identifier: MPL-2.0
const { getIconIds, Menu, Modal, Notice, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");

const DEFAULT_ICON = "panels-top-left";
const DEFAULT_COLOR = "#7297E5";
const SUGGESTED_ICONS = [
  DEFAULT_ICON, "calendar-days", "notebook-pen", "briefcase-business", "book-open", "code-xml",
  "graduation-cap", "house", "heart", "gamepad-2", "music-2", "pen-tool", "flask-conical", "folder",
];
const LAYOUT_FIELDS = ["main", "left", "right", "floating", "active"];

function readWorkspaces(value) {
  return Array.isArray(value) ? value.filter((item) =>
    typeof item?.id === "string" && typeof item.name === "string" && item.name.trim() && item.layout?.main
  ).map(({ id, name, icon, color, layout }) => ({
    id, name, icon: typeof icon === "string" ? icon : DEFAULT_ICON,
    color: /^#[a-f\d]{6}$/i.test(color) ? color : DEFAULT_COLOR, layout,
  })) : [];
}

function captureLayout(workspace) {
  if (workspace.layoutReady === false) throw new Error("Wait for Obsidian’s layout to finish loading.");
  const layout = workspace.getLayout();
  if (!layout?.main) throw new Error("Could not read the current layout.");
  // Keep the ribbon configuration and recently opened files out of saved workspaces.
  return structuredClone(Object.fromEntries(LAYOUT_FIELDS.filter((key) => Object.hasOwn(layout, key)).map((key) => [key, layout[key]])));
}

// Retired views may still be in a saved layout. Only adjust the disposable
// restore copy, preserving leaf IDs, sibling tabs and split geometry.
function restoreTabs(node) {
  if (node?.type === "leaf" && node.state?.type === "eventzoid-codex-sessions") {
    node.state = { type: "empty", state: {} };
  }
  for (const child of node?.children ?? []) restoreTabs(child);
}

class WorkspaceManager {
  constructor(plugin) {
    this.plugin = plugin;
    this.workspace = plugin.app.workspace;
  }

  get records() { return this.plugin.savedWorkspaces; }

  save(id, { name, icon, color }, capture) {
    name = name.trim();
    if (!name) throw new Error("Enter a workspace name.");
    const layout = !id || capture ? captureLayout(this.workspace) : null;
    const savedId = id ?? randomUUID();
    return this.plugin.queueSave((state) => {
      state.savedWorkspaces ??= [];
      const previous = state.savedWorkspaces.find((item) => item.id === savedId);
      if (id && !previous) throw new Error("This workspace was deleted.");
      const record = { id: savedId, name, icon, color, layout: layout ?? previous.layout };
      state.savedWorkspaces = previous ? state.savedWorkspaces.map((item) => item.id === savedId ? record : item) :
        [...state.savedWorkspaces, record];
    });
  }

  delete(id) {
    return this.plugin.queueSave((state) => {
      state.savedWorkspaces = (state.savedWorkspaces ?? []).filter((item) => item.id !== id);
    });
  }

  async load(id) {
    if (this.switching) return;
    const saved = this.records.find((record) => record.id === id);
    if (!saved) throw new Error("This workspace was deleted.");
    if (this.workspace.layoutReady === false) throw new Error("Wait for Obsidian’s layout to finish loading.");
    const current = structuredClone(this.workspace.getLayout());
    const next = structuredClone(saved.layout);
    for (const key of ["main", "left", "right", "floating"]) restoreTabs(next[key]);
    for (const key of ["left-ribbon", "lastOpenFiles"]) {
      if (Object.hasOwn(current, key)) next[key] = current[key];
    }
    this.switching = true;
    try {
      await this.workspace.changeLayout(next);
      this.workspace.requestSaveLayout();
    } catch (error) {
      try {
        await this.workspace.changeLayout(current);
      } catch {
        throw new Error("Could not load the saved workspace or restore the previous layout.");
      }
      throw new Error("Could not load the saved workspace. The previous layout was restored.", { cause: error });
    } finally {
      this.switching = false;
    }
  }

  open() {
    this.modal?.close();
    this.modal = new WorkspaceModal(this.plugin.app, this);
    this.modal.open();
  }

  switchTo(id) {
    this.load(id).catch((error) => new Notice(error.message));
  }

  openMenu(event) {
    this.menu?.hide();
    const menu = new Menu().setUseNativeMenu(false);
    this.menu = menu;
    const document = event.currentTarget.ownerDocument;
    for (const record of this.records) {
      const fragment = document.createDocumentFragment();
      const title = document.createElement("span");
      title.className = "eventzoid-workspace-menu-title";
      const icon = document.createElement("span");
      icon.className = "eventzoid-workspace-glyph";
      icon.setAttribute("aria-hidden", "true");
      icon.style.setProperty("--eventzoid-workspace-color", record.color);
      setIcon(icon, getIconIds().includes(record.icon) ? record.icon : DEFAULT_ICON);
      title.append(icon, document.createTextNode(record.name));
      fragment.append(title);
      menu.addItem((item) => item.setTitle(fragment).setDisabled(Boolean(this.switching)).onClick(() => this.switchTo(record.id)));
    }
    if (this.records.length) menu.addSeparator();
    menu.addItem((item) => item.setTitle("Manage EventZoid workspaces").setIcon("settings-2").onClick(() => this.open()));
    menu.onHide(() => { if (this.menu === menu) this.menu = null; });
    const anchor = event.currentTarget.getBoundingClientRect();
    menu.showAtPosition({ x: anchor.left, y: anchor.top, width: anchor.width }, document);
  }

  dispose() {
    this.menu?.hide();
    this.modal?.close();
  }
}

function button(parent, label, action, cls = "") {
  const element = parent.createEl("button", { text: label, cls, attr: { type: "button" } });
  element.addEventListener("click", action);
  return element;
}

function workspaceIcon(parent, record) {
  const icon = parent.createSpan({ cls: "eventzoid-workspace-glyph", attr: { "aria-hidden": "true" } });
  icon.style.setProperty("--eventzoid-workspace-color", record.color);
  setIcon(icon, getIconIds().includes(record.icon) ? record.icon : DEFAULT_ICON);
  return icon;
}

class WorkspaceModal extends Modal {
  constructor(app, manager) {
    super(app);
    this.manager = manager;
  }

  onOpen() {
    this.modalEl.addClass("eventzoid-workspace-modal");
    this.modalEl.addClass("eventzoid-native-dialog");
    this.renderList();
  }

  onClose() {
    this.contentEl.empty();
    if (this.manager.modal === this) this.manager.modal = null;
  }

  renderList(focusId) {
    this.modalEl.removeClass("is-compact");
    this.setTitle("EventZoid workspaces");
    this.contentEl.empty();
    const list = this.contentEl.createDiv("eventzoid-workspace-list");
    let focus;
    for (const record of this.manager.records) {
      const row = list.createDiv("eventzoid-workspace-row");
      const load = button(row, "", () => {
        this.close();
        this.manager.switchTo(record.id);
      }, "eventzoid-workspace-load");
      load.setAttribute("aria-label", "Switch to " + record.name);
      workspaceIcon(load, record);
      load.createSpan({ text: record.name, cls: "eventzoid-workspace-name" });
      const edit = button(row, "Edit", () => this.renderEditor(record));
      edit.setAttribute("aria-label", "Edit " + record.name);
      const remove = button(row, "", () => this.renderDelete(record), "eventzoid-icon-button");
      remove.setAttribute("aria-label", "Delete " + record.name);
      remove.title = "Delete " + record.name;
      setIcon(remove, "trash-2");
      if (record.id === focusId) focus = edit;
    }
    if (!this.manager.records.length) list.createEl("p", { cls: "eventzoid-muted", text: "No workspaces saved." });
    const actions = this.contentEl.createDiv("eventzoid-dialog-actions");
    const add = button(actions, "New workspace", () => this.renderEditor(), "eventzoid-cta");
    (focus ?? add).focus();
  }

  renderEditor(record) {
    this.setTitle(record ? "Edit workspace" : "New workspace");
    this.contentEl.empty();
    const form = this.contentEl.createEl("form", { cls: "eventzoid-workspace-form" });
    const preview = form.createDiv("eventzoid-workspace-preview");
    const glyph = workspaceIcon(preview, record ?? { icon: DEFAULT_ICON, color: DEFAULT_COLOR });
    const nameLabel = preview.createEl("label", { text: "Name" });
    const name = nameLabel.createEl("input", { attr: { type: "text", required: "" } });
    name.value = record?.name ?? "";

    const palette = form.createEl("fieldset", { cls: "eventzoid-workspace-palette" });
    palette.createEl("legend", { text: "Color" });
    const color = palette.createEl("input", { attr: { type: "color", "aria-label": "Custom workspace color", title: "Custom color" } });
    color.value = record?.color ?? DEFAULT_COLOR;
    const swatches = taskCalendars.TASK_COLORS.map(([label, value]) => {
      const swatch = button(palette, "", () => { color.value = value; updateColor(); }, "eventzoid-workspace-swatch");
      swatch.setAttribute("aria-label", label);
      swatch.style.setProperty("--eventzoid-workspace-color", value);
      return [swatch, value.toLowerCase()];
    });
    function updateColor() {
      glyph.style.setProperty("--eventzoid-workspace-color", color.value);
      for (const [swatch, value] of swatches) swatch.setAttribute("aria-pressed", String(value === color.value));
    }
    color.addEventListener("input", updateColor);
    updateColor();

    const available = getIconIds();
    let icon = available.includes(record?.icon) ? record.icon : DEFAULT_ICON;
    const icons = form.createEl("fieldset");
    icons.createEl("legend", { text: "Icon" });
    const search = icons.createEl("input", { attr: { type: "search", placeholder: "Find an icon", "aria-label": "Find a workspace icon" } });
    const grid = icons.createDiv("eventzoid-workspace-icons");
    const renderIcons = () => {
      const query = search.value.toLowerCase().trim().replace(/\s+/g, "-");
      const results = query ? available.filter((candidate) => candidate.includes(query)).slice(0, 40) :
        [...new Set([icon, ...SUGGESTED_ICONS])].filter((candidate) => available.includes(candidate));
      grid.empty();
      if (!results.length) grid.createEl("p", { cls: "eventzoid-muted", text: "No matching icons." });
      for (const candidate of results) {
        const option = button(grid, "", () => {
          icon = candidate;
          setIcon(glyph, icon);
          for (const choice of grid.querySelectorAll("button")) {
            choice.setAttribute("aria-pressed", String(choice.dataset.icon === icon));
          }
        }, "eventzoid-icon-button");
        option.title = candidate;
        option.dataset.icon = candidate;
        option.setAttribute("aria-label", candidate);
        option.setAttribute("aria-pressed", String(candidate === icon));
        setIcon(option, candidate);
      }
    };
    search.addEventListener("input", renderIcons);
    renderIcons();
    let replace;
    if (record) {
      const label = form.createEl("label", { cls: "eventzoid-workspace-replace" });
      replace = label.createEl("input", { attr: { type: "checkbox" } });
      label.createSpan({ text: "Replace saved layout with the current layout" });
    } else {
      form.createEl("p", { cls: "eventzoid-muted", text: "Saves the current layout and open tabs." });
    }
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const actions = form.createDiv("eventzoid-dialog-actions");
    const cancel = button(actions, "Cancel", () => this.renderList(record?.id));
    const save = actions.createEl("button", {
      cls: "eventzoid-cta", text: record ? "Save changes" : "Save workspace", attr: { type: "submit" },
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = cancel.disabled = true;
      try {
        await this.manager.save(record?.id, { name: name.value, icon, color: color.value }, replace?.checked);
        if (this.manager.modal === this) this.renderList(record?.id);
      } catch (error) {
        status.setText(error.message || "Could not save your workspace.");
        save.disabled = cancel.disabled = false;
      }
    });
    name.focus();
  }

  renderDelete(record) {
    this.modalEl.addClass("is-compact");
    this.setTitle("Delete workspace?");
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: record.name });
    const status = this.contentEl.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const actions = this.contentEl.createDiv("eventzoid-dialog-actions");
    const cancel = button(actions, "Cancel", () => this.renderList(record.id));
    const remove = button(actions, "Delete workspace", async () => {
      remove.disabled = cancel.disabled = true;
      try {
        await this.manager.delete(record.id);
        if (this.manager.modal === this) this.renderList();
      } catch (error) {
        status.setText(error.message || "Could not delete the workspace.");
        remove.disabled = cancel.disabled = false;
      }
    }, "mod-warning");
    cancel.focus();
  }
}

function registerWorkspaces(plugin) {
  const manager = new WorkspaceManager(plugin);
  plugin.addRibbonIcon(DEFAULT_ICON, "Switch EventZoid workspace", (event) => manager.openMenu(event));
  plugin.addCommand({ id: "manage-workspaces", name: "Manage workspaces", callback: () => manager.open() });
  return manager;
}

module.exports = { readWorkspaces, registerWorkspaces };

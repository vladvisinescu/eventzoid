// SPDX-License-Identifier: MPL-2.0
const { ItemView, MarkdownView, Notice, Platform, setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { dateKey } = calendar;

const SCRATCH_VIEW_TYPE = "eventzoid-scratch";
const SCRATCH_FOLDER = "EventZoid Scratch";
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function inScratch(path) {
  return path === SCRATCH_FOLDER || path.startsWith(SCRATCH_FOLDER + "/");
}

function isScratchFile(file) {
  return file && inScratch(file.path) && ["md", "canvas"].includes(file.extension);
}

async function waitForSave(view) {
  while (view.saving) await new Promise((resolve) => view.contentEl.ownerDocument.defaultView.setTimeout(resolve, 20));
}

class ScratchView extends MarkdownView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = true;
    this.navigation = false;
    this.openTabs = [];
    this.tabSessions = new WeakMap();
    this.canvasStates = new WeakMap();
    this.mapFiles = new Set();
    this.mapSessions = new WeakMap();
    this.selectedFile = null;
    this.noteOpen = Promise.resolve();
    this.creating = false;
  }

  getViewType() { return SCRATCH_VIEW_TYPE; }
  getDisplayText() { return "Memo"; }
  getIcon() { return "notebook-pen"; }

  async onOpen() {
    this.closing = false;
    await super.onOpen();
    this.contentEl.addClass("eventzoid-scratch");

    const toolbar = this.contentEl.createDiv("eventzoid-scratch-toolbar");
    toolbar.createEl("h2", { cls: "eventzoid-view-title", text: this.getDisplayText() });
    this.mapButton = toolbar.createEl("button", {
      cls: "eventzoid-cta is-secondary eventzoid-map-toggle",
      attr: { type: "button", title: "Toggle live mind map for this memo", "aria-pressed": "false" },
    });
    setIcon(this.mapButton.createSpan({ attr: { "aria-hidden": "true" } }), "network");
    this.mapButton.createSpan({ text: "Mind map" });
    this.mapButton.hidden = true;
    this.mapButton.addEventListener("click", () => {
      const file = this.selectedFile;
      if (file?.extension !== "md") return;
      if (this.mapFiles.has(file)) this.mapFiles.delete(file);
      else this.mapFiles.add(file);
      this.syncMap();
      this.app.workspace.requestSaveLayout();
    });
    this.mapPanel = this.contentEl.createDiv({
      cls: "eventzoid-memo-map", attr: { role: "region", "aria-label": "Mind map preview" },
    });
    this.mapPanel.hidden = true;
    const actions = toolbar.createDiv("eventzoid-scratch-actions");
    // Keep Obsidian's native Reading / Editing toggle available without the pane header.
    if (this.modeButtonEl) actions.appendChild(this.modeButtonEl);
    this.newCanvasButton = actions.createEl("button", {
      cls: "eventzoid-cta is-secondary", attr: { type: "button" },
    });
    setIcon(this.newCanvasButton.createSpan({ attr: { "aria-hidden": "true" } }), "layout-dashboard");
    this.newCanvasButton.createSpan({ text: "New canvas" });
    this.newCanvasButton.addEventListener("click", () => this.createCanvas());
    this.newButton = actions.createEl("button", {
      cls: "eventzoid-cta", attr: { type: "button" },
    });
    setIcon(this.newButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newButton.createSpan({ text: "New memo" });
    this.newButton.addEventListener("click", () => this.createNote());

    const scroll = this.contentEl.createEl("nav", {
      cls: "eventzoid-scratch-scroll", attr: { "aria-label": "Memos and canvases, most recently edited first" },
    });
    this.empty = scroll.createEl("p", { cls: "eventzoid-muted", text: "No memos or canvases yet." });
    this.groups = scroll.createDiv("eventzoid-scratch-groups");
    this.tabs = this.contentEl.createDiv({
      cls: "eventzoid-scratch-tabs", attr: { role: "tablist", "aria-label": "Open memos and canvases" },
    });
    const panelId = "eventzoid-scratch-editor-" + randomUUID();
    this.canvasPanel = this.contentEl.createDiv({
      cls: "eventzoid-scratch-canvas", attr: { id: panelId + "-canvas", role: "tabpanel" },
    });
    this.canvasPanel.hidden = true;
    this.canvasStatus = this.canvasPanel.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.canvasStatus.hidden = true;
    this.canvasPanel.addEventListener("focusin", () => this.setCanvasFocus(true));
    this.canvasPanel.addEventListener("focusout", (event) => {
      if (!this.canvasPanel.contains(event.relatedTarget)) this.setCanvasFocus(false);
    });
    this.editorPanels = new Map([
      ["source", this.contentEl.querySelector(":scope > .markdown-source-view")],
      ["preview", this.contentEl.querySelector(":scope > .markdown-reading-view")],
    ]);
    for (const [mode, panel] of this.editorPanels) {
      if (!panel) continue;
      panel.id = panelId + "-" + mode;
      panel.setAttribute("role", "tabpanel");
    }
    this.emptyEditor = this.contentEl.createEl("p", {
      cls: "eventzoid-scratch-empty-editor eventzoid-muted", text: "Select a memo or canvas to open a tab.",
    });
    this.renderNotes();
    this.renderTabs();

    const { vault, workspace } = this.app;
    this.registerEvent(workspace.on("editor-change", (editor) => {
      if (editor === this.editor) this.scheduleMap();
    }));
    this.registerEvent(workspace.on("css-change", () => this.scheduleMap()));
    const update = (file) => {
      if (inScratch(file.path)) this.renderNotes();
      if (file === this.selectedFile) this.scheduleMap();
    };
    this.registerEvent(vault.on("create", update));
    this.registerEvent(vault.on("modify", update));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      if (!inScratch(oldPath) && !inScratch(file.path)) return;
      const changedEditor = file === this.selectedFile && (file.extension === "canvas") !== !this.canvasPanel.hidden;
      if ((!isScratchFile(file) || changedEditor) && this.openTabs.includes(file)) this.closeTab(file, false);
      else if (file === this.selectedFile) this.scheduleMap();
      this.renderNotes();
      this.renderTabs();
    }));
  }

  mapContent() {
    const text = this.getMode() === "source" ? this.editor.getValue() : this.getViewData();
    return [text, this.selectedFile.basename];
  }

  scheduleMap() {
    this.map?.schedule(() => this.mapContent());
  }

  syncMap() {
    const file = this.selectedFile;
    const visible = file?.extension === "md" && this.mapFiles.has(file);
    this.mapButton.hidden = file?.extension !== "md";
    this.mapButton.setAttribute("aria-pressed", String(visible));
    this.mapPanel.hidden = !visible;
    this.contentEl.toggleClass("has-memo-map", visible);
    if (this.map && (!visible || file !== this.mapFile)) {
      this.map.destroy();
      this.map = null;
      this.contentEl.removeClass("is-map-only");
    }
    if (!visible) return;
    this.mapFile = file;
    if (!this.map) {
      if (!this.mapSessions.has(file)) this.mapSessions.set(file, memoMap.createSession());
      this.map = memoMap.mount(this.mapPanel, this.mapSessions.get(file), setIcon);
      const expand = this.mapPanel.createEl("button", {
        cls: "eventzoid-map-expand clickable-icon", attr: { type: "button" },
      });
      const setExpanded = (expanded) => {
        this.contentEl.toggleClass("is-map-only", expanded);
        expand.title = expanded ? "Show memo beside map" : "Expand map";
        expand.setAttribute("aria-label", expand.title);
        setIcon(expand, expanded ? "columns-2" : "maximize-2");
      };
      setExpanded(false);
      expand.addEventListener("click", () => setExpanded(!this.contentEl.classList.contains("is-map-only")));
    }
    this.map.render(...this.mapContent());
  }

  files() {
    return this.app.vault.getFiles().filter(isScratchFile)
      .sort((a, b) => b.stat.mtime - a.stat.mtime || b.stat.ctime - a.stat.ctime || a.path.localeCompare(b.path));
  }

  getState() {
    return {
      ...super.getState(), file: this.selectedFile?.path ?? null,
      scratchTabs: this.openTabs.map(({ path }) => path),
      scratchMaps: [...this.mapFiles].map(({ path }) => path),
    };
  }

  async setState(state, result) {
    const readFile = (path) => {
      if (typeof path !== "string" || !inScratch(path)) return null;
      const file = this.app.vault.getFileByPath(path);
      return isScratchFile(file) ? file : null;
    };
    const hasTabs = Array.isArray(state.scratchTabs);
    const tabs = hasTabs ? [...new Set(state.scratchTabs.map(readFile).filter(Boolean))] : [];
    const files = hasTabs ? [] : this.files();
    const file = readFile(state.file) ?? tabs[0] ?? files.find(({ extension }) => extension === "md") ?? files[0] ?? null;
    if (file && !tabs.includes(file)) tabs.push(file);
    const isCanvas = file?.extension === "canvas";
    if (this.canvasView && (!isCanvas || this.canvasView.file !== file)) await this.closeCanvas();
    await super.setState({ ...state, file: isCanvas ? null : file?.path ?? null, mode: state.mode ?? "source" }, result);
    this.selectedFile = file;
    this.openTabs = tabs;
    const maps = new Set(Array.isArray(state.scratchMaps) ? state.scratchMaps : []);
    this.mapFiles = new Set(tabs.filter((tab) => tab.extension === "md" && maps.has(tab.path)));
    this.syncMap();
    this.canvasPanel.hidden = !isCanvas;
    this.contentEl.toggleClass("is-canvas", isCanvas);
    if (isCanvas && !this.canvasView) await this.mountCanvas(file);
    this.renderNotes();
    this.renderTabs();
  }

  async onLoadFile(file) {
    await super.onLoadFile(file);
    this.contentEl.querySelector(".inline-title")?.setText(file.basename);
  }

  async onDelete(file) {
    await super.onDelete(file);
    if (!inScratch(file.path)) return;
    if (this.openTabs.includes(file)) await this.closeTab(file, false);
    this.renderNotes();
  }

  async onClose() {
    this.closing = true;
    this.map?.destroy();
    this.map = null;
    this.trashDialog?.close();
    try {
      await this.closeCanvas();
    } finally {
      await super.onClose();
    }
  }

  async mountCanvas(file) {
    if (this.closing) return;
    this.canvasStatus.hidden = true;
    let view;
    try {
      this.plugin.requireCanvas();
      const create = this.app.viewRegistry.getViewCreatorByType("canvas");
      if (!create) throw new Error("The Canvas editor is unavailable.");
      // Share Memo's owning leaf so Obsidian keeps its workspace tab and history.
      view = create(this.leaf);
      view.allowNoFile = true;
      await view.open(this.canvasPanel);
      await view.setState({ file: file.path, viewState: this.canvasStates.get(file) }, {});
      if (view.file !== file) throw new Error("Could not load this canvas.");
      if (this.closing) {
        await view.close();
        return;
      }
      view.onResize();
      this.canvasView = view;
    } catch (error) {
      if (view) await view.close().catch(() => {});
      this.canvasStatus.setText(error.message || "Could not open this canvas.");
      this.canvasStatus.hidden = false;
    }
  }

  async closeCanvas() {
    const view = this.canvasView;
    if (!view) return;
    this.setCanvasFocus(false);
    this.canvasView = null;
    if (view.file) this.canvasStates.set(view.file, view.getState().viewState);
    // Let an in-flight native autosave finish before close flushes pending edits.
    await waitForSave(view);
    await view.close();
  }

  setCanvasFocus(focused) {
    const scope = this.canvasView?.scope;
    if (!scope) return;
    if (focused && this.scope !== scope) {
      this.markdownScope = this.scope;
      this.scope = scope;
    } else if (!focused && this.scope === scope) {
      this.scope = this.markdownScope;
    }
  }

  onResize() {
    super.onResize();
    this.canvasView?.onResize();
  }

  setEphemeralState(state) {
    if (this.canvasView) this.canvasView.setEphemeralState(state);
    else super.setEphemeralState(state);
  }

  handleCut(event) {
    if (this.canvasView) this.canvasView.handleCut(event);
    else super.handleCut(event);
  }

  handleCopy(event) {
    if (this.canvasView) this.canvasView.handleCopy(event);
    else super.handleCopy(event);
  }

  handlePaste(event) {
    if (this.canvasView) this.canvasView.handlePaste(event);
    else super.handlePaste(event);
  }

  renderTabs() {
    if (!this.tabs) return;
    this.tabs.empty();
    this.tabs.hidden = this.openTabs.length === 0;
    this.emptyEditor.hidden = Boolean(this.selectedFile) || !this.empty.hidden;
    for (const [index, file] of this.openTabs.entries()) {
      const selected = file === this.selectedFile;
      const panel = file.extension === "canvas" ? this.canvasPanel : this.editorPanels.get(this.getMode());
      const tab = this.tabs.createDiv({ cls: "eventzoid-scratch-tab", attr: { role: "presentation" } });
      tab.toggleClass("is-active", selected);
      tab.addEventListener("mousedown", (event) => {
        if (event.button === 1) event.preventDefault();
      });
      tab.addEventListener("auxclick", (event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        this.closeTab(file);
      });
      const choose = tab.createEl("button", {
        cls: "eventzoid-scratch-tab-label", text: file.basename,
        attr: { type: "button", role: "tab", "aria-selected": String(selected), tabindex: selected ? "0" : "-1", title: file.basename },
      });
      if (panel) choose.setAttribute("aria-controls", panel.id);
      if (selected && panel) panel.setAttribute("aria-label", file.basename);
      choose.addEventListener("click", () => this.openNote(file, false, "tab"));
      choose.addEventListener("keydown", (event) => {
        const last = this.openTabs.length - 1;
        const targets = {
          ArrowLeft: index === 0 ? last : index - 1,
          ArrowRight: index === last ? 0 : index + 1,
          Home: 0,
          End: last,
        };
        if (event.altKey || event.metaKey || event.ctrlKey || !Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        this.openNote(this.openTabs[targets[event.key]], false, "tab");
      });
      const label = "Close " + file.basename;
      const close = tab.createEl("button", {
        cls: "eventzoid-scratch-tab-close", attr: { type: "button", "aria-label": label, title: label },
      });
      setIcon(close, "x");
      close.addEventListener("click", () => this.closeTab(file));
    }
    this.tabs.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  renderNotes() {
    if (!this.groups) return;
    const files = this.files();
    this.contentEl.toggleClass("is-empty", !this.selectedFile);
    this.empty.hidden = files.length > 0;
    this.groups.empty();
    let day = "";
    let list;
    for (const file of files) {
      const modified = new Date(file.stat.mtime);
      const key = dateKey(modified);
      if (key !== day) {
        day = key;
        const group = this.groups.createEl("section", { cls: "eventzoid-scratch-day" });
        const heading = group.createEl("h3");
        heading.createEl("time", { text: dayFormat.format(modified), attr: { datetime: day, title: day } });
        list = group.createEl("ul", { cls: "eventzoid-scratch-list" });
      }
      const row = list.createEl("li");
      const button = row.createEl("button", {
        cls: "eventzoid-scratch-open", attr: { type: "button", title: file.basename },
      });
      if (file === this.selectedFile) button.setAttribute("aria-current", "true");
      button.createSpan({ cls: "eventzoid-scratch-title", text: file.basename });
      const canvas = file.extension === "canvas";
      button.createEl("time", {
        text: (canvas ? "Canvas · " : "") + timeFormat.format(modified), attr: { datetime: modified.toISOString() },
      });
      button.addEventListener("click", () => this.openNote(file));
      const trashLabel = "Move " + file.basename + " to Trash";
      const trash = row.createEl("button", {
        cls: "eventzoid-scratch-trash" + (canvas ? "" : " eventzoid-memo-trash"), attr: { type: "button", "aria-label": trashLabel, title: trashLabel },
      });
      setIcon(trash, "trash-2");
      trash.addEventListener("click", () => this.confirmTrash(file));
    }
  }

  confirmTrash(file) {
    if (this.trashDialog?.open) return;
    const path = file.path;
    const title = file.extension === "canvas" ? "Move canvas to Trash?" : "Move memo to Trash?";
    const modal = dialogs.create(this.contentEl, title);
    modal.addClass("is-compact");
    this.trashDialog = modal;
    modal.createEl("p", { text: file.name });
    const status = modal.createDiv({ cls: "eventzoid-save-status", attr: { role: "alert" } });
    const { actions: footer, cancel } = dialogs.footer(modal, modal);
    const move = footer.createEl("button", { text: "Move to Trash", cls: "mod-warning", attr: { type: "button" } });
    const { vault } = this.app;
    const stillCurrent = () => file.path === path && isScratchFile(file) && vault.getFileByPath(path) === file;
    move.addEventListener("click", async () => {
      if (move.disabled) return;
      move.disabled = true;
      status.empty();
      try {
        if (stillCurrent() && this.openTabs.includes(file)) {
          if (this.file === file) await waitForSave(this);
          await this.closeTab(file, false);
          if (this.openTabs.includes(file)) throw new Error("Could not close the file before moving it to Trash.");
        }
        if (!modal.open) return;
        if (!stillCurrent()) throw new Error("This file moved or is already gone.");
        await vault.trash(file, true);
        modal.close();
      } catch (error) {
        status.setText(error.message || "Could not move the file to Trash.");
      } finally {
        move.disabled = false;
      }
    });
    modal.addEventListener("close", () => {
      if (this.trashDialog === modal) this.trashDialog = null;
    });
    modal.showModal();
    cancel.focus();
  }

  async createNote() {
    if (this.creating) return;
    this.creating = true;
    this.newButton.disabled = true;
    try {
      const file = await this.plugin.createScratchNote();
      if (this.leaf.view === this) await this.openNote(file, true);
    } catch {
      new Notice("Could not create the memo.");
    } finally {
      this.creating = false;
      this.newButton.disabled = false;
    }
  }

  async createCanvas() {
    if (this.newCanvasButton.disabled) return;
    this.newCanvasButton.disabled = true;
    try {
      const file = await this.plugin.createScratchCanvas();
      if (this.leaf.view === this) await this.openNote(file, true);
    } catch (error) {
      new Notice(error.message || "Could not create the canvas.");
    } finally {
      this.newCanvasButton.disabled = false;
    }
  }

  openNote(file, isNew = false, focus = "editor") {
    return this.changeTabs(() => ({
      file,
      tabs: this.openTabs.includes(file) ? this.openTabs : [...this.openTabs, file],
    }), focus, isNew);
  }

  closeTab(file, focus = true) {
    return this.changeTabs(() => {
      const index = this.openTabs.indexOf(file);
      const tabs = this.openTabs.filter((open) => open !== file);
      const active = this.selectedFile === file;
      this.tabSessions.delete(file);
      this.mapSessions.delete(file);
      return { file: active ? tabs[index] ?? tabs.at(-1) ?? null : this.selectedFile, tabs };
    }, focus ? "tab" : null);
  }

  changeTabs(change, focus, isNew = false) {
    this.noteOpen = this.noteOpen.then(async () => {
      if (this.closing || this.leaf.view !== this) return;
      const { file, tabs } = change();
      const switched = this.selectedFile !== file;
      const state = this.leaf.getViewState();
      if (switched && this.file && tabs.includes(this.file)) {
        this.tabSessions.set(this.file, {
          mode: state.state.mode, source: state.state.source, editor: this.getEphemeralState(),
        });
      }
      const session = switched && file ? this.tabSessions.get(file) : undefined;
      await this.leaf.setViewState({
        ...state,
        state: {
          ...state.state,
          file: file?.path ?? null,
          scratchTabs: tabs.map(({ path }) => path),
          mode: switched ? session?.mode ?? "source" : state.state.mode,
          source: switched ? session?.source : state.state.source,
        },
      }, session?.editor);
      this.app.workspace.requestSaveLayout();
      if (this.leaf.view !== this || this.selectedFile !== file) return;
      if (focus === "editor" && this.canvasView) {
        this.canvasView.setEphemeralState(isNew ? { rename: "all" } : { focus: true });
      } else if (file?.extension === "md") {
        if (isNew) this.editor.setCursor(this.editor.lastLine(), 0);
        if (focus === "editor" && this.getMode() === "source") this.editor.focus();
      }
      if (focus === "tab") {
        const target = this.tabs.querySelector('[aria-selected="true"]') ?? this.groups.querySelector("button") ?? this.newButton;
        target.focus();
      }
    }).catch(() => new Notice("Could not switch Memo tabs."));
    return this.noteOpen;
  }
}

// Keep the list in the tab history. Obsidian owns editing, renaming and
// saving on the phone, and its Back action returns to the list.
class MobileMemoView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return SCRATCH_VIEW_TYPE; }
  getDisplayText() { return "Memo"; }
  getIcon() { return "notebook-pen"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-day-view", "eventzoid-inbox-view", "eventzoid-mobile-memos");
    const toolbar = this.contentEl.createDiv("eventzoid-day-section-toolbar");
    this.plugin.mobileMenu(toolbar, "Memo");
    toolbar.createEl("h3", { text: "Memo" });
    this.newButton = toolbar.createEl("button", { cls: "eventzoid-cta is-compact", attr: { type: "button", "aria-label": "New memo" } });
    setIcon(this.newButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newButton.createSpan({ text: "New memo" });
    this.newButton.addEventListener("click", () => this.createNote());
    const body = this.scroller = this.contentEl.createDiv("eventzoid-inbox-scroll");
    this.search = body.createDiv("eventzoid-project-search").createEl("input", {
      attr: { type: "search", placeholder: "Search memos…", "aria-label": "Search memos" },
    });
    this.groups = body.createDiv("eventzoid-scratch-groups");
    this.search.value = this.plugin.mobileMemoPosition?.query ?? "";
    this.search.addEventListener("input", () => this.renderNotes());
    const { vault } = this.app;
    for (const name of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(vault.on(name, (file, oldPath) => {
        if (inScratch(file.path) || (oldPath && inScratch(oldPath))) this.renderNotes();
      }));
    }
    this.renderNotes();
    body.scrollTop = this.plugin.mobileMemoPosition?.offset ?? 0;
  }

  async onClose() {
    this.plugin.mobileMemoPosition = { query: this.search.value, offset: this.scroller.scrollTop };
  }

  files() {
    return this.app.vault.getMarkdownFiles().filter(file => inScratch(file.path))
      .sort((a, b) => b.stat.mtime - a.stat.mtime || b.stat.ctime - a.stat.ctime || a.path.localeCompare(b.path));
  }

  renderNotes() {
    const query = this.search.value.trim().toLowerCase();
    const files = this.files().filter(file => file.basename.toLowerCase().includes(query));
    this.groups.empty();
    if (!files.length) {
      this.groups.createEl("p", { cls: "eventzoid-muted", text: query ? "No matching memos." : "No memos yet." });
      return;
    }
    let previousDay, list;
    for (const file of files) {
      const modified = new Date(file.stat.mtime);
      const day = dateKey(modified);
      if (day !== previousDay) {
        const section = this.groups.createEl("section", { cls: "eventzoid-scratch-day" });
        section.createEl("h3", { text: dayFormat.format(modified) });
        list = section.createEl("ul", { cls: "eventzoid-scratch-list" });
        previousDay = day;
      }
      const button = list.createEl("li").createEl("button", { cls: "eventzoid-scratch-open", attr: { type: "button" } });
      button.createEl("time", { text: timeFormat.format(modified), attr: { datetime: modified.toISOString() } });
      button.createSpan({ cls: "eventzoid-scratch-title", text: file.basename });
      button.addEventListener("click", () => this.openNote(file));
    }
  }

  async openNote(file) {
    try {
      await this.leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
    } catch { new Notice("Could not open the memo."); }
  }

  async createNote() {
    if (this.newButton.disabled) return;
    this.newButton.disabled = true;
    try {
      const file = await this.plugin.createScratchNote();
      if (this.leaf.view === this) await this.openNote(file);
    } catch { new Notice("Could not create the memo."); }
    finally { this.newButton.disabled = false; }
  }
}

module.exports = { ScratchView: Platform?.isMobile ? MobileMemoView : ScratchView, SCRATCH_VIEW_TYPE, SCRATCH_FOLDER, waitForSave };

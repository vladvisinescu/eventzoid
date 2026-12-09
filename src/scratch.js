const { MarkdownView, Notice, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");
const { dateKey } = calendar;

const SCRATCH_VIEW_TYPE = "eventzoid-scratch";
const SCRATCH_FOLDER = "EventZoid Scratch";
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function inScratch(path) {
  return path === SCRATCH_FOLDER || path.startsWith(SCRATCH_FOLDER + "/");
}

class ScratchView extends MarkdownView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = true;
    this.navigation = false;
    this.openTabs = [];
    this.tabSessions = new WeakMap();
    this.noteOpen = Promise.resolve();
    this.creating = false;
  }

  getViewType() { return SCRATCH_VIEW_TYPE; }
  getDisplayText() { return "Scratch"; }
  getIcon() { return "notebook-pen"; }

  async onOpen() {
    await super.onOpen();
    this.contentEl.addClass("eventzoid-scratch");

    const toolbar = this.contentEl.createDiv("eventzoid-scratch-toolbar");
    this.plugin.renderModes(toolbar, this.leaf);
    this.newButton = toolbar.createEl("button", {
      cls: "mod-cta eventzoid-scratch-new", attr: { type: "button" },
    });
    setIcon(this.newButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newButton.createSpan({ text: "New scratch note" });
    this.newButton.addEventListener("click", () => this.createNote());

    const scroll = this.contentEl.createEl("nav", {
      cls: "eventzoid-scratch-scroll", attr: { "aria-label": "Scratch notes, most recently edited first" },
    });
    this.empty = scroll.createEl("p", { cls: "eventzoid-muted", text: "No scratch notes yet." });
    this.groups = scroll.createDiv("eventzoid-scratch-groups");
    this.tabs = this.contentEl.createDiv({
      cls: "eventzoid-scratch-tabs", attr: { role: "tablist", "aria-label": "Open Scratch notes" },
    });
    const panelId = "eventzoid-scratch-editor-" + randomUUID();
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
      cls: "eventzoid-scratch-empty-editor eventzoid-muted", text: "Select a note to open a tab.",
    });
    this.renderNotes();
    this.renderTabs();

    const { vault } = this.app;
    const update = (file) => { if (inScratch(file.path)) this.renderNotes(); };
    this.registerEvent(vault.on("create", update));
    this.registerEvent(vault.on("modify", update));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      if (!inScratch(oldPath) && !inScratch(file.path)) return;
      if (!inScratch(file.path) && this.openTabs.includes(file)) this.closeTab(file, false);
      this.renderNotes();
      this.renderTabs();
    }));
  }

  files() {
    return this.app.vault.getMarkdownFiles().filter((file) => inScratch(file.path))
      .sort((a, b) => b.stat.mtime - a.stat.mtime || b.stat.ctime - a.stat.ctime || a.path.localeCompare(b.path));
  }

  getState() {
    return { ...super.getState(), scratchTabs: this.openTabs.map(({ path }) => path) };
  }

  async setState(state, result) {
    const readFile = (path) => typeof path === "string" && inScratch(path) ? this.app.vault.getFileByPath(path) : null;
    const hasTabs = Array.isArray(state.scratchTabs);
    const tabs = hasTabs ? [...new Set(state.scratchTabs.map(readFile).filter(Boolean))] : [];
    const file = readFile(state.file) ?? tabs[0] ?? (hasTabs ? null : this.files()[0]);
    if (file && !tabs.includes(file)) tabs.push(file);
    await super.setState({ ...state, file: file?.path ?? null, mode: state.mode ?? "source" }, result);
    this.openTabs = tabs;
    this.renderNotes();
    this.renderTabs();
  }

  async onLoadFile(file) {
    await super.onLoadFile(file);
    this.contentEl.querySelector(".inline-title")?.setText(file.basename);
  }

  async onDelete(file) {
    const wasSelected = file === this.file;
    await super.onDelete(file);
    if (!inScratch(file.path)) return;
    if (this.openTabs.includes(file)) await this.closeTab(file, false, wasSelected);
    this.renderNotes();
  }

  renderTabs() {
    if (!this.tabs) return;
    this.tabs.empty();
    this.tabs.hidden = this.openTabs.length === 0;
    this.emptyEditor.hidden = Boolean(this.file) || !this.empty.hidden;
    const panel = this.editorPanels.get(this.getMode());
    for (const [index, file] of this.openTabs.entries()) {
      const selected = file === this.file;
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
    this.contentEl.toggleClass("is-empty", !this.file);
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
      const button = row.createEl("button", { attr: { type: "button", title: file.basename } });
      if (file === this.file) button.setAttribute("aria-current", "true");
      button.createSpan({ cls: "eventzoid-scratch-title", text: file.basename });
      button.createEl("time", { text: timeFormat.format(modified), attr: { datetime: modified.toISOString() } });
      button.addEventListener("click", () => this.openNote(file));
    }
  }

  async createNote() {
    if (this.creating) return;
    this.creating = true;
    this.newButton.disabled = true;
    try {
      const file = await this.plugin.createScratchNote();
      if (this.leaf.view === this) await this.openNote(file, true);
    } catch {
      new Notice("Could not create the scratch note.");
    } finally {
      this.creating = false;
      this.newButton.disabled = false;
    }
  }

  openNote(file, isNew = false, focus = "editor") {
    return this.changeTabs(() => ({
      file,
      tabs: this.openTabs.includes(file) ? this.openTabs : [...this.openTabs, file],
    }), focus, isNew);
  }

  closeTab(file, focus = true, wasSelected = false) {
    return this.changeTabs(() => {
      const index = this.openTabs.indexOf(file);
      const tabs = this.openTabs.filter((open) => open !== file);
      const active = this.file === file || (!this.file && wasSelected);
      this.tabSessions.delete(file);
      return { file: active ? tabs[index] ?? tabs.at(-1) ?? null : this.file, tabs };
    }, focus ? "tab" : null);
  }

  changeTabs(change, focus, isNew = false) {
    this.noteOpen = this.noteOpen.then(async () => {
      if (this.leaf.view !== this) return;
      const { file, tabs } = change();
      const switched = this.file !== file;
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
      if (this.leaf.view !== this || this.file !== file) return;
      if (isNew && file) this.editor.setCursor(this.editor.lastLine(), 0);
      if (focus === "editor" && file && this.getMode() === "source") this.editor.focus();
      if (focus === "tab") {
        const target = this.tabs.querySelector('[aria-selected="true"]') ?? this.groups.querySelector("button") ?? this.newButton;
        target.focus();
      }
    }).catch(() => new Notice("Could not open the scratch note."));
    return this.noteOpen;
  }
}

module.exports = { ScratchView, SCRATCH_VIEW_TYPE, SCRATCH_FOLDER };

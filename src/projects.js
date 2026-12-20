const { ItemView, Notice, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");
const { shell } = require("electron");

const VIEW_TYPE = "eventzoid-projects";
const ICON = "folder-kanban";
const PIN_LIMIT = 3;
const { dateKey, civilDate } = calendar;
const states = ["Active", "Parked", "Finished"];
const projectColors = [["Default", ""], ...taskCalendars.TASK_COLORS];

function projectColor(value) {
  return projectColors.find(([, color]) => color === value)?.[1] ?? "";
}

function colorPicker(form, initial) {
  const palette = form.createEl("fieldset", { cls: "eventzoid-project-colors" });
  const legend = palette.createEl("legend", { text: "Color" });
  const selection = legend.createSpan();
  for (const [name, value] of projectColors) {
    const swatch = palette.createEl("input", { attr: {
      type: "radio", name: "projectColor", value, title: name, "aria-label": name,
    } });
    if (value) swatch.style.setProperty("--project-color", value);
    swatch.checked = value === initial;
    if (swatch.checked) selection.setText(name);
    swatch.addEventListener("change", () => selection.setText(name));
  }
}

function stateOf(project, today = dateKey(new Date())) {
  return project.state === "Parked" && project.resurface && project.resurface <= today ? "Active" : project.state;
}

function trackerUrl(text) {
  if (!text) return "";
  const url = URL.canParse(text) && new URL(text);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter an http:// or https:// tracker link without login credentials.");
  }
  return url.href;
}

function readProjects(value) {
  const records = new Map();
  let pins = 0;
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item?.id !== "string" || !item.id || records.has(item.id)
      || typeof item.title !== "string" || !item.title.trim()) continue;
    let tracker = "";
    try { tracker = trackerUrl(item.tracker); } catch { /* Keep the project without an invalid link. */ }
    const state = states.includes(item.state) ? item.state : "Active";
    records.set(item.id, {
      state, resurface: state === "Parked" && civilDate(item.resurface) ? item.resurface : "",
      // Preserve existing handoff notes when a vault is saved by this version.
      ...(typeof item.leftOff === "string" && item.leftOff ? { leftOff: item.leftOff } : {}),
      ...(typeof item.nextMove === "string" && item.nextMove ? { nextMove: item.nextMove } : {}),
      id: item.id, title: item.title.trim(), tracker, color: projectColor(item.color),
      description: typeof item.description === "string" ? item.description : "",
      pinned: state === "Active" && item.pinned === true && pins++ < PIN_LIMIT,
    });
  }
  return [...records.values()];
}

function action(parent, label, run, icon, cls = "clickable-icon") {
  const button = parent.createEl("button", { cls, attr: { type: "button", "aria-label": label, title: label } });
  if (icon) setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
  if (cls !== "clickable-icon") button.createSpan({ text: label });
  button.addEventListener("click", run);
  return button;
}

function projectButton(parent, project, open) {
  const button = action(parent, project.title, open, null, "eventzoid-project-title");
  button.createSpan({ cls: "eventzoid-project-pie", attr: { "aria-hidden": "true", "data-project": project.id } });
}

function trackerLink(parent, project) {
  if (!project.tracker) return;
  const url = new URL(project.tracker);
  const a = parent.createEl("a", { cls: "eventzoid-project-link", attr: {
    href: url.href, title: url.href, "aria-label": "Open tracker for " + project.title + " at " + url.host,
    target: "_blank", rel: "noopener noreferrer",
  } });
  a.createSpan({ text: url.host.replace(/^www\./, "") });
  setIcon(a.createSpan({ attr: { "aria-hidden": "true" } }), "arrow-up-right");
  a.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    shell.openExternal(url.href).catch(() => new Notice("Could not open the tracker link."));
  });
}

class Projects {
  constructor(plugin, data) {
    this.plugin = plugin;
    plugin.savedProjects = readProjects(data);
    plugin.registerView(VIEW_TYPE, leaf => new ProjectsView(leaf, plugin));
    plugin.addCommand({ id: "projects", name: "Open Projects", callback: () => this.open() });
    plugin.addRibbonIcon(ICON, "Open EventZoid Projects", () => this.open());
  }

  get records() { return this.plugin.savedProjects; }
  find(id) { return this.records.find(project => project.id === id); }

  get active() { return this.records.filter(p => stateOf(p) === "Active"); }

  save(previous, fields) {
    return this.plugin.queueSave(state => {
      if (previous && !state.projects.includes(previous)) throw new Error("This project changed. Reopen it before saving.");
      const title = fields.title.trim();
      if (!title) throw new Error("Enter a project title.");
      const stateName = states.includes(fields.state) ? fields.state : "Active";
      const resurface = stateName === "Parked" ? fields.resurface || "" : "";
      if (resurface && (!civilDate(resurface) || resurface <= dateKey(new Date()))) {
        throw new Error("Choose a future date or leave Resurface on empty.");
      }
      const pinned = stateName === "Active" && Boolean(fields.pinned);
      if (pinned && state.projects.filter(p => p !== previous && p.pinned).length >= PIN_LIMIT) {
        throw new Error("Unpin a project first. Day shows up to three.");
      }
      const record = {
        ...previous, id: previous?.id ?? randomUUID(), title, pinned, state: stateName, resurface,
        color: projectColor(fields.color ?? previous?.color),
        description: fields.description.trim(), tracker: trackerUrl(fields.tracker.trim()),
      };
      state.projects = previous ? state.projects.map(p => p === previous ? record : p) : [record, ...state.projects];
    });
  }

  remove(project) {
    return this.plugin.queueSave(state => {
      if (!state.projects.includes(project)) throw new Error("This project changed. Reopen it before deleting.");
      state.projects = state.projects.filter(p => p !== project);
    });
  }

  async open(id) {
    const { workspace } = this.plugin.app;
    // A project link should never reveal another tab's unfinished edit form.
    const available = workspace.getLeavesOfType(VIEW_TYPE).find(leaf => !id || !leaf.view.editing);
    let leaf = available ?? workspace.getRightLeaf(false);
    if (id && leaf?.view instanceof ProjectsView && leaf.view.editing) leaf = workspace.getLeaf("tab");
    if (!leaf) return;
    if (leaf.getViewState().type !== VIEW_TYPE) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await leaf.loadIfDeferred();
    if (!(leaf.view instanceof ProjectsView)) return;
    if (!leaf.view.editing) leaf.view.show(id);
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }

  refresh() {
    for (const { view } of this.plugin.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (view instanceof ProjectsView) view.refresh();
    }
  }

  tasks(id) {
    const today = new Date();
    const rows = [];
    for (const entry of this.plugin.taskStore.entries.values()) {
      if (entry.editableRecord.projectId !== id || !this.plugin.isTaskCalendarVisible(entry.calendar)) continue;
      const task = this.plugin.relatedTaskEvent(entry, today);
      if (task) rows.push(task);
    }
    return rows;
  }

  progress() {
    const counts = new Map();
    for (const { editableRecord, calendar, status } of this.plugin.taskStore.entries.values()) {
      const id = editableRecord.projectId;
      if (!id || status === "-" || !this.plugin.isTaskCalendarVisible(calendar)) continue;
      const count = counts.get(id) ?? { done: 0, total: 0 };
      count.total++;
      if (status === "x" || status === "X") count.done++;
      counts.set(id, count);
    }
    return counts;
  }

  refreshProgress(container) {
    const pies = container.querySelectorAll(".eventzoid-project-pie");
    if (!pies.length) return;
    const counts = this.progress();
    for (const pie of pies) {
      const { done, total } = counts.get(pie.dataset.project) ?? { done: 0, total: 0 };
      const percent = total ? 100 * done / total : 0;
      const label = total ? Math.round(percent) + "% · " + done + " of " + total + " done" : "No tasks";
      if (pie.title === label) continue;
      pie.style.setProperty("--project-progress", percent + "%");
      pie.title = label;
      pie.parentElement.setAttribute("aria-description", label);
    }
  }

  shortcut(parent, project) {
    const row = parent.createDiv("eventzoid-project-shortcut");
    action(row, project.title, event => {
      event.stopPropagation();
      return this.open(project.id);
    }, ICON, "eventzoid-project-title");
    trackerLink(row, project);
  }

  renderPins(section, { inline = false } = {}) {
    const pinned = this.records.filter(p => p.pinned);
    section.hidden = !pinned.length;
    section.empty();
    if (!pinned.length) return;
    const heading = section.createDiv("eventzoid-day-section-toolbar");
    heading.createEl("h3", { text: "Projects" });
    action(heading, "All projects", () => this.open(), null, "eventzoid-project-all");
    if (!inline) {
      for (const project of pinned) this.shortcut(section, project);
      return;
    }
    const pills = section.createDiv("eventzoid-project-pills");
    for (const project of pinned) {
      const pill = pills.createDiv("eventzoid-project-pill");
      if (project.color) {
        pill.addClass("has-project-color");
        pill.style.setProperty("--project-color", project.color);
      }
      projectButton(pill, project, () => this.open(project.id));
      trackerLink(pill, project);
    }
    this.refreshProgress(pills);
  }
}

class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Projects"; }
  getIcon() { return ICON; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-day-view", "eventzoid-inbox-view", "eventzoid-projects-view");
    this.toolbar = this.contentEl.createDiv("eventzoid-day-section-toolbar");
    this.scroller = this.contentEl.createDiv({ cls: "eventzoid-inbox-scroll eventzoid-project-body", attr: { tabindex: "-1" } });
    this.show();
  }

  async onClose() { this.eventInspector?.dispose(); }

  show(id) {
    this.editing = false;
    this.selected = id;
    this.eventInspector?.hide(false);
    this.render();
    this.scroller.scrollTop = 0;
  }

  refresh() {
    if (!this.scroller || this.editing) return;
    if (this.snapshot !== this.plugin.savedProjects || this.renderedDay !== dateKey(new Date())) this.render();
    else if (this.rows) this.renderTasks();
    else this.plugin.projects.refreshProgress(this.scroller);
    this.eventInspector?.renderContext();
  }

  render() {
    const projects = this.plugin.projects;
    this.snapshot = projects.records;
    this.renderedDay = dateKey(new Date());
    this.toolbar.empty();
    this.scroller.empty();
    const current = projects.find(this.selected);
    if (current) {
      const active = stateOf(current, this.renderedDay) === "Active";
      action(this.toolbar, "Projects", () => this.show(), "chevron-left", "eventzoid-project-back");
      if (active) action(this.toolbar, "New task", () => this.rows.startDraft(), "plus", "eventzoid-cta is-compact");
      this.projectHeader(current, true);
      this.taskHeading = this.scroller.createEl("h4");
      // Keep drafts across header changes (e.g. pinning), but never move them between projects.
      if (this.rows?.projectId === current.id && Boolean(this.rows.bottomComposer) === active) {
        this.scroller.append(this.rows.composerParent);
        this.scroller.append(this.completed.element);
      } else {
        const section = this.scroller.createDiv("eventzoid-inbox-active");
        this.completed = taskList.completedSection(this.scroller, true);
        this.rows = new taskList.TaskList(this, section.createDiv("eventzoid-day-task-list"),
          () => this.renderTasks(), section, { deferComposer: !active, projectId: current.id, completed: this.completed.list });
      }
      this.renderTasks();
      return;
    }
    this.rows = null;
    this.completed = null;
    this.selected = null;
    const heading = this.toolbar.createEl("h3", { text: "Projects" });
    heading.createSpan({ text: String(projects.records.length) });
    action(this.toolbar, "New project", () => this.edit(), "plus", "eventzoid-cta is-compact");
    if (!projects.records.length) {
      const empty = this.scroller.createDiv("eventzoid-project-empty");
      setIcon(empty.createDiv(), ICON);
      empty.createEl("strong", { text: "No projects yet" });
      empty.createEl("p", { text: "Create a project, then pin it to keep it in sight in Day." });
    }
    if (!projects.records.length) return;
    const searchBar = this.scroller.createDiv("eventzoid-project-search");
    const search = searchBar.createEl("input", {
      attr: { type: "search", placeholder: "Search all projects…", "aria-label": "Search all projects" } });
    search.value = this.query ?? "";
    const list = this.scroller.createDiv("eventzoid-project-list");
    const renderList = () => {
      list.empty();
      const query = search.value.trim().toLowerCase();
      const items = projects.records.filter(project =>
        [project.title, project.description].some(text => text.toLowerCase().includes(query)));
      for (const title of states) {
        const group = items.filter(project => stateOf(project, this.renderedDay) === title);
        if (title === "Active") group.sort((a, b) => Number(b.pinned) - Number(a.pinned));
        if (!group.length) continue;
        const archive = title === "Parked" || title === "Finished";
        const section = list.createEl(archive ? "details" : "section", { cls: "eventzoid-project-group" });
        if (archive) {
          section.open = Boolean(query || this[title]);
          section.addEventListener("toggle", () => { if (section.isConnected && !query) this[title] = section.open; });
        }
        section.createEl(archive ? "summary" : "h4", { text: title + " · " + group.length });
        for (const project of group) this.projectHeader(project, false, section);
      }
      if (!items.length) list.createEl("p", { cls: "eventzoid-muted", text: "No projects match." });
      projects.refreshProgress(list);
    };
    search.addEventListener("input", () => { this.query = search.value; renderList(); });
    renderList();
  }

  projectHeader(project, detail, parent = this.scroller) {
    const state = stateOf(project, this.renderedDay);
    const card = parent.createEl("article", { cls: "eventzoid-project-row" });
    const line = card.createDiv("eventzoid-project-line");
    if (detail) line.createEl("h3", { text: project.title });
    else projectButton(line, project, () => this.show(project.id));
    if (!detail) trackerLink(line, project);
    if (state === "Active") {
      const pin = action(line, (project.pinned ? "Unpin from Day" : "Pin to Day") + " · " + project.title, async () => {
        pin.disabled = true;
        try { await this.plugin.projects.save(project, { ...project, state: "Active", pinned: !project.pinned }); }
        catch (error) { new Notice(error.message); pin.disabled = false; }
      }, "pin");
      pin.setAttribute("aria-pressed", String(project.pinned));
    }
    action(line, "Edit " + project.title, () => this.edit(project), "pencil");
    if (project.description) card.createEl("p", {
      cls: detail ? "is-full" : "is-preview", text: project.description,
    });
    const returning = state === "Parked" && project.resurface;
    if (returning || (detail && (project.tracker || state !== "Active"))) {
      const meta = card.createDiv("eventzoid-project-meta");
      if (returning) meta.createSpan({ text: "Returns " + project.resurface });
      else if (state !== "Active") meta.createSpan({ text: state });
      if (detail) trackerLink(meta, project);
    }
  }

  renderTasks() {
    if (!this.rows) return;
    const events = this.plugin.projects.tasks(this.selected);
    const completed = events.filter(event => event.taskTreeDone).length;
    const active = events.length - completed;
    this.taskHeading.setText(events.length ? "Tasks · " + active : "No tasks yet");
    this.rows.element.hidden = !active;
    this.completed.setCount(completed);
    this.rows.render(events);
  }

  edit(project) {
    this.editing = true;
    this.toolbar.empty();
    this.toolbar.createEl("h3", { text: project ? "Edit project" : "New project" });
    this.scroller.empty();
    this.scroller.scrollTop = 0;
    const form = this.scroller.createEl("form", { cls: "eventzoid-project-form" });
    const field = (label, key, attr) => {
      const wrap = form.createEl("label", { text: label });
      const el = wrap.createEl(attr.rows ? "textarea" : "input", { attr });
      el.value = project?.[key] ?? "";
      return el;
    };
    const title = field("Title", "title", { type: "text", required: "", autocomplete: "off" });
    colorPicker(form, project?.color ?? "");
    const description = field("Description", "description", { rows: "4" });
    const tracker = field("Tracker link", "tracker", { type: "url", placeholder: "https://…" });
    const state = form.createEl("label", { text: "Status" }).createEl("select", { cls: "dropdown" });
    for (const text of states) state.createEl("option", { text, attr: { value: text } });
    state.value = project ? stateOf(project) : "Active";
    const resurface = field("Resurface on", "resurface", { type: "date", min: dateKey(calendar.addDays(new Date(), 1)) });
    if (state.value !== "Parked") resurface.value = "";
    const label = form.createEl("label", { cls: "eventzoid-project-pin" });
    const pinned = label.createEl("input", { attr: { type: "checkbox" } });
    const showState = () => {
      resurface.parentElement.hidden = resurface.disabled = state.value !== "Parked";
      label.hidden = state.value !== "Active";
    };
    state.addEventListener("change", showState);
    showState();
    pinned.checked = Boolean(project?.pinned);
    label.createSpan({ text: "Pin to Day" });
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const controls = form.createDiv("eventzoid-project-actions");
    let busy = false;
    const commit = async (remove) => {
      if (busy) return;
      busy = true;
      for (const element of form.elements) element.disabled = true;
      try {
        if (remove) await this.plugin.projects.remove(project);
        else await this.plugin.projects.save(project, {
          state: state.value, resurface: resurface.value, color: form.elements.projectColor.value,
          title: title.value, description: description.value, tracker: tracker.value, pinned: pinned.checked,
        });
        this.query = "";
        this.show(remove ? null : this.selected);
      } catch (error) {
        status.setText(error.message);
        for (const element of form.elements) element.disabled = false;
        showState();
      } finally { busy = false; }
    };
    if (project) {
      const confirm = form.createDiv("eventzoid-project-confirm");
      confirm.hidden = true;
      confirm.createEl("p", { text: "Delete “" + project.title + "”? Its tasks will stay in their calendars." });
      const buttons = confirm.createDiv("eventzoid-project-actions");
      const keep = action(buttons, "Keep project", () => {
        confirm.hidden = true;
        controls.hidden = false;
        trash.focus();
      }, null, "eventzoid-project-cancel");
      action(buttons, "Delete project", () => commit(true), null, "mod-warning");
      const trash = action(controls, "Delete project", () => {
        confirm.hidden = false;
        controls.hidden = true;
        keep.focus();
      }, "trash-2");
    }
    action(controls, "Cancel", () => this.show(this.selected), null, "eventzoid-project-cancel");
    controls.createEl("button", { cls: "eventzoid-cta", text: project ? "Save" : "Create project", attr: { type: "submit" } });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!controls.hidden) commit(false);
    });
    form.addEventListener("keydown", event => {
      if (event.key !== "Escape" || busy || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      if (controls.hidden) form.querySelector(".eventzoid-project-confirm button").click();
      else this.show(this.selected);
    });
    title.focus();
  }
}

module.exports = { Projects, ProjectsView, VIEW_TYPE, readProjects, stateOf };

// SPDX-License-Identifier: MPL-2.0
const { ItemView, Notice, Platform, setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const shell = Platform?.isMobile ? null : require("electron").shell;

const VIEW_TYPE = "eventzoid-projects";
const ICON = "folder-kanban";
const PIN_LIMIT = 3;
const { dateKey, civilDate } = calendar;
const states = ["Active", "Parked", "Finished"];
const projectColors = [
  ["Default", ""], ...taskCalendars.TASK_COLORS,
  ["Rose", "#D76A94"], ["Terracotta", "#C66F50"], ["Honey", "#EBC75B"],
  ["Olive", "#A2AE55"], ["Mint", "#75D3AC"], ["Sky", "#61BDE3"],
  ["Indigo", "#6967C9"], ["Mauve", "#AA648E"], ["Slate", "#8293A8"],
];

function projectColor(value) {
  return projectColors.find(([, color]) => color === value)?.[1] ?? "";
}

function applyProjectColor(element, project) {
  if (!project.color) return;
  element.addClass("has-project-color");
  element.style.setProperty("--project-color", project.color);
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

function webUrl(text, label) {
  if (!text) return "";
  let url;
  try { url = new URL(text); } catch { /* Report the same validation message below. */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter an http:// or https:// " + label + " without login credentials.");
  }
  return url.href;
}

function savedUrl(value) {
  try { return webUrl(value, "link"); }
  catch { return ""; }
}

function readProjects(value) {
  const records = new Map();
  let pins = 0;
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item?.id !== "string" || !item.id || records.has(item.id)
      || typeof item.title !== "string" || !item.title.trim()) continue;
    const state = states.includes(item.state) ? item.state : "Active";
    records.set(item.id, {
      state, resurface: state === "Parked" && civilDate(item.resurface) ? item.resurface : "",
      // Preserve existing handoff notes when a vault is saved by this version.
      ...(typeof item.leftOff === "string" && item.leftOff ? { leftOff: item.leftOff } : {}),
      ...(typeof item.nextMove === "string" && item.nextMove ? { nextMove: item.nextMove } : {}),
      id: item.id, title: item.title.trim(), color: projectColor(item.color),
      tracker: savedUrl(item.tracker), gitLink: savedUrl(item.gitLink),
      calendarId: typeof item.calendarId === "string" ? item.calendarId : "",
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

const linkSites = [
  ["linear.app", "linear"], ["atlassian.net", "jira"], ["jira.com", "jira"],
  ["todoist.com", "todoist"], ["github.com", "github"], ["gitlab.com", "gitlab"],
  ["instagram.com", "instagram"], ["linkedin.com", "linkedin"], ["lnkd.in", "linkedin"],
  ["facebook.com", "facebook"], ["fb.me", "facebook"], ["x.com", "x"], ["twitter.com", "x"],
  ["youtube.com", "youtube"], ["youtu.be", "youtube"], ["tiktok.com", "tiktok"],
  ["bsky.app", "bluesky"], ["threads.net", "threads"], ["threads.com", "threads"],
  ["whatsapp.com", "whatsapp"], ["wa.me", "whatsapp"], ["t.me", "telegram"], ["telegram.me", "telegram"],
];

function linkSite(link) {
  if (!link) return "";
  const host = new URL(link).hostname;
  return linkSites.find(([domain]) => host === domain || host.endsWith("." + domain))?.[1] ?? "";
}

function linkField(input) {
  const update = () => {
    const site = linkSite(savedUrl(input.value));
    if (site) input.parentElement.dataset.projectSite = site;
    else delete input.parentElement.dataset.projectSite;
  };
  input.addEventListener("input", update);
  update();
  return input;
}

function webLink(parent, record, link, label, text, site = linkSite(link)) {
  if (!link) return;
  const url = new URL(link);
  const a = parent.createEl("a", { cls: "eventzoid-project-link", attr: {
    href: url.href, title: url.href, "aria-label": "Open " + label + " for " + record.title + " at " + url.host,
    target: "_blank", rel: "noopener noreferrer",
  } });
  a.createSpan({ text: text ?? url.host.replace(/^www\./, "") });
  const icon = a.createSpan({ attr: { "aria-hidden": "true" } });
  if (site) icon.dataset.projectSite = site;
  else setIcon(icon, "arrow-up-right");
  if (!shell) return; // Mobile follows the validated HTTPS/HTTP anchor directly.
  a.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    shell.openExternal(url.href).catch(() => new Notice("Could not open the link to " + url.host + "."));
  });
}

function projectLinks(parent, project, detail = false) {
  const tasks = linkSite(project.tracker);
  const git = linkSite(project.gitLink);
  webLink(parent, project, project.tracker, "tasks", detail ? "Tasks" : undefined, tasks);
  if (detail || !project.tracker || (git && git !== tasks)) {
    webLink(parent, project, project.gitLink, "Git repository", detail ? "Git" : undefined, git);
  }
}

class Directory {
  constructor(plugin, View, taskKey, read) {
    const { type, title, icon } = View;
    this.plugin = plugin;
    this.type = type;
    this.taskKey = taskKey;
    this.field = title.toLowerCase();
    this.read = read;
    this.View = View;
    plugin.registerView(type, leaf => new View(leaf, this));
    plugin.addCommand({ id: title.toLowerCase(), name: "Open " + title, callback: () => this.open() });
    plugin.addRibbonIcon(icon, "Open EventZoid " + title, () => this.open());
  }

  find(id) { return this.records.find(item => item.id === id); }

  // Rebind only an unchanged record. Keep unrelated fields from newer clients.
  write(previous, update) {
    return this.plugin.queueSave(data => {
      const field = this.field;
      const raw = data[field] ?? [];
      if (!Array.isArray(raw)) throw new Error("Cannot read " + field + ".");
      const list = [...raw];
      if (previous) {
        const index = raw.findIndex(item => item?.id === previous.id);
        const current = this.read(raw).find(item => item.id === previous.id);
        if (!current || raw.some((item, i) => i !== index && item?.id === previous.id)
          || JSON.stringify(current) !== JSON.stringify(previous)) {
          throw new Error("This record changed on another device. Reload the vault before editing.");
        }
        list[index] = previous;
      }
      const state = { [field]: list };
      update(state);
      data[field] = state[field].map(item => {
        if (!previous || item?.id !== previous.id) return item;
        return { ...raw.find(entry => entry?.id === previous.id), ...item };
      });
    });
  }

  async open(id) {
    const { workspace } = this.plugin.app;
    // A task link should never reveal another tab's unfinished edit form.
    const available = workspace.getLeavesOfType(this.type).find(leaf => !id || !leaf.view.editing);
    let leaf = available ?? (this.plugin.mobile ? workspace.getLeaf("tab") : workspace.getRightLeaf(false));
    if (!available && leaf?.view instanceof DirectoryView && leaf.view.editing) leaf = workspace.getLeaf("tab");
    if (!leaf) return;
    if (leaf.getViewState().type !== this.type) await leaf.setViewState({ type: this.type, active: true });
    await leaf.loadIfDeferred();
    if (!(leaf.view instanceof this.View)) return;
    if (!leaf.view.editing && (!this.plugin.mobile || id || !available)) leaf.view.show(id);
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: !this.plugin.mobile });
  }

  refresh() {
    for (const { view } of this.plugin.app.workspace.getLeavesOfType(this.type)) {
      if (view instanceof this.View) view.refresh();
    }
  }

  tasks(id) {
    const today = new Date();
    const rows = [];
    for (const entry of this.plugin.taskStore.entries.values()) {
      if (entry.editableRecord[this.taskKey] !== id || !this.plugin.isTaskCalendarVisible(entry.calendar)) continue;
      const task = this.plugin.relatedTaskEvent(entry, today);
      if (task) rows.push(task);
    }
    return rows;
  }
}

class Projects extends Directory {
  constructor(plugin, data) {
    super(plugin, ProjectsView, "projectId", readProjects);
    plugin.savedProjects = readProjects(data);
  }

  reload(data) { this.plugin.savedProjects = readProjects(data.projects); }
  get records() { return this.plugin.savedProjects; }
  get active() { return this.records.filter(p => stateOf(p) === "Active"); }

  save(previous, fields) {
    if (this.plugin.mobile && !previous) return Promise.reject(new Error("Create projects on desktop."));
    return this.write(previous, state => {
      if (previous && !state.projects.includes(previous)) throw new Error("This project changed. Reopen it before saving.");
      const title = fields.title.trim();
      if (!title) throw new Error("Enter a project title.");
      const stateName = states.includes(fields.state) ? fields.state : "Active";
      const resurface = stateName === "Parked" ? fields.resurface || "" : "";
      if (resurface && (!civilDate(resurface) || resurface <= dateKey(new Date()))) {
        throw new Error("Choose a future date or leave Resurface on empty.");
      }
      const pinned = stateName === "Active" && Boolean(fields.pinned);
      if (pinned && state.projects.filter(p => p !== previous && p?.pinned).length >= PIN_LIMIT) {
        throw new Error("Unpin a project first. Day shows up to three.");
      }
      const record = {
        ...previous, id: previous?.id ?? randomUUID(), title, pinned, state: stateName, resurface,
        color: projectColor(fields.color ?? previous?.color),
        calendarId: fields.calendarId ?? previous?.calendarId ?? "",
        description: fields.description.trim(), tracker: webUrl(fields.tracker.trim(), "tasks link"),
        gitLink: webUrl((fields.gitLink ?? previous?.gitLink ?? "").trim(), "Git link"),
      };
      state.projects = previous ? state.projects.map(p => p === previous ? record : p) : [record, ...state.projects];
    });
  }

  remove(project) {
    if (this.plugin.mobile) return Promise.reject(new Error("Delete projects on desktop."));
    return this.write(project, state => {
      if (!state.projects.includes(project)) throw new Error("This project changed. Reopen it before deleting.");
      state.projects = state.projects.filter(p => p !== project);
    });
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
    projectLinks(row, project);
  }

  renderTaskLabel(card, event) {
    const record = this.plugin.taskStore.entries.get(event.shadowId)?.editableRecord;
    const project = record?.projectId && this.find(record.projectId);
    const contact = record?.contactId && this.plugin.contacts.find(record.contactId);
    if (!project && !contact) return;
    const kind = contact && this.plugin.contacts.kindOf(contact);
    const title = [project && "Project · " + project.title, contact && kind.label + " · " + contact.title]
      .filter(Boolean).join(" · ");
    const label = card.createSpan({ cls: "eventzoid-task-project", attr: { title } });
    applyProjectColor(label, project || contact);
    if (contact) {
      if (project) label.createSpan({ text: project.title });
      setIcon(label.createSpan("eventzoid-contact-icon"), kind.icon);
      label.createSpan({ text: contact.title });
    } else label.setText(project.title);
    card.setAttribute("aria-label", event.title + " · " + title);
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
      applyProjectColor(pill, project);
      projectButton(pill, project, () => this.open(project.id));
      projectLinks(pill, project);
    }
    this.refreshProgress(pills);
  }
}

class DirectoryView extends ItemView {
  constructor(leaf, directory) {
    super(leaf);
    this.directory = directory;
    this.plugin = directory.plugin;
  }

  getViewType() { return this.constructor.type; }
  getDisplayText() { return this.constructor.title; }
  getIcon() { return this.constructor.icon; }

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
    if (this.snapshot !== this.directory.records || this.renderedDay !== dateKey(new Date())) this.render();
    else if (this.rows) this.renderTasks();
    else this.directory.refreshProgress?.(this.scroller);
    this.eventInspector?.renderContext();
  }

  render() {
    const { directory } = this;
    this.snapshot = directory.records;
    this.renderedDay = dateKey(new Date());
    this.toolbar.empty();
    if (this.plugin.mobile) this.plugin.mobileMenu(this.toolbar, this.getDisplayText());
    this.scroller.empty();
    const current = directory.find(this.selected);
    if (current) {
      const active = this.canAddTasks(current);
      action(this.toolbar, this.getDisplayText(), () => this.show(), "chevron-left", "eventzoid-project-back");
      if (active) action(this.toolbar, "New task", () => this.rows.startDraft(), "plus", "eventzoid-cta is-compact");
      this.renderHeader(current);
      this.taskHeading = this.scroller.createEl("h4");
      // Keep drafts across header changes (e.g. pinning), but never move them between records.
      if (this.rows?.[directory.taskKey] === current.id && Boolean(this.rows.bottomComposer) === active) {
        this.scroller.append(this.rows.composerParent);
        this.scroller.append(this.completed.element);
      } else {
        const section = this.scroller.createDiv("eventzoid-inbox-active");
        this.completed = taskList.completedSection(this.scroller, true);
        this.rows = new taskList.TaskList(this, section.createDiv("eventzoid-day-task-list"),
          () => this.renderTasks(), section, { deferComposer: !active, [directory.taskKey]: current.id, completed: this.completed.list });
      }
      this.renderTasks();
      return;
    }
    this.rows = null;
    this.completed = null;
    this.selected = null;
    this.renderDirectory();
  }

  search(render) {
    const name = this.getDisplayText().toLowerCase();
    const searchBar = this.scroller.createDiv("eventzoid-project-search");
    const search = searchBar.createEl("input", { attr: {
      type: "search", placeholder: "Search all " + name + "…", "aria-label": "Search all " + name,
    } });
    search.value = this.query ?? "";
    const list = this.scroller.createDiv("eventzoid-project-list");
    const renderList = () => {
      list.empty();
      render(list, search.value.trim().toLowerCase());
      if (!list.children.length) list.createEl("p", { cls: "eventzoid-muted", text: "No " + name + " match." });
    };
    search.addEventListener("input", () => { this.query = search.value; renderList(); });
    renderList();
  }

  renderTasks() {
    if (!this.rows) return;
    const events = this.directory.tasks(this.selected);
    const completed = events.filter(event => event.taskTreeDone).length;
    const active = events.length - completed;
    this.taskHeading.setText(events.length ? "Tasks · " + active : "No tasks yet");
    this.rows.element.hidden = !active;
    this.completed.setCount(completed);
    this.rows.render(events);
  }

  edit(record) {
    const noun = this.noun;
    this.editing = true;
    this.toolbar.empty();
    this.toolbar.createEl("h3", { text: (record ? "Edit " : "New ") + noun });
    this.scroller.empty();
    this.scroller.scrollTop = 0;
    const form = this.scroller.createEl("form", { cls: "eventzoid-project-form" });
    const field = (label, key, attr) => {
      const wrap = form.createEl("label", { text: label });
      const el = wrap.createEl(attr.rows ? "textarea" : "input", { attr });
      el.value = record?.[key] ?? "";
      return el;
    };
    const { focus, values, restore } = this.editFields(form, field, record);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const controls = form.createDiv("eventzoid-project-actions");
    let busy = false;
    const commit = async (remove) => {
      if (busy) return;
      busy = true;
      for (const element of form.elements) element.disabled = true;
      try {
        if (remove) await this.directory.remove(record);
        else await this.directory.save(record, values());
        this.query = "";
        this.show(remove ? null : this.selected);
      } catch (error) {
        status.setText(error.message);
        for (const element of form.elements) element.disabled = false;
        restore?.();
      } finally { busy = false; }
    };
    if (record && !(this.plugin.mobile && this.directory.taskKey === "projectId")) {
      const confirm = form.createDiv("eventzoid-project-confirm");
      confirm.hidden = true;
      confirm.createEl("p", { text: "Delete “" + record.title + "”? Its tasks will stay in their calendars." });
      const buttons = confirm.createDiv("eventzoid-project-actions");
      const keep = action(buttons, "Keep " + noun, () => {
        confirm.hidden = true;
        controls.hidden = false;
        trash.focus();
      }, null, "eventzoid-project-cancel");
      action(buttons, "Delete " + noun, () => commit(true), null, "mod-warning");
      const trash = action(controls, "Delete " + noun, () => {
        confirm.hidden = false;
        controls.hidden = true;
        keep.focus();
      }, "trash-2");
    }
    action(controls, "Cancel", () => this.show(this.selected), null, "eventzoid-project-cancel");
    controls.createEl("button", { cls: "eventzoid-cta", text: record ? "Save" : "Create " + noun, attr: { type: "submit" } });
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
    focus.focus();
  }
}

class ProjectsView extends DirectoryView {
  static type = VIEW_TYPE;
  static title = "Projects";
  static icon = ICON;
  noun = "project";
  canAddTasks(project) { return stateOf(project, this.renderedDay) === "Active"; }
  renderHeader(project) { this.projectHeader(project, true); }

  renderDirectory() {
    const projects = this.directory;
    const heading = this.toolbar.createEl("h3", { text: "Projects" });
    heading.createSpan({ text: String(projects.records.length) });
    if (!this.plugin.mobile) action(this.toolbar, "New project", () => this.edit(), "plus", "eventzoid-cta is-compact");
    if (!projects.records.length) {
      const empty = this.scroller.createDiv("eventzoid-project-empty");
      setIcon(empty.createDiv(), ICON);
      empty.createEl("strong", { text: "No projects yet" });
      empty.createEl("p", { text: this.plugin.mobile ? "Projects created on desktop will appear here." : "Create a project, then pin it to keep it in sight in Day." });
      return;
    }
    this.search((list, query) => {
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
      projects.refreshProgress(list);
    });
  }

  projectHeader(project, detail, parent = this.scroller) {
    const state = stateOf(project, this.renderedDay);
    const card = parent.createEl("article", { cls: "eventzoid-project-row" });
    applyProjectColor(card, project);
    const line = card.createDiv("eventzoid-project-line");
    if (detail) line.createEl("h3", { text: project.title });
    else projectButton(line, project, () => this.show(project.id));
    if (!detail) projectLinks(line, project);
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
    if (returning || (detail && (project.tracker || project.gitLink || state !== "Active"))) {
      const meta = card.createDiv("eventzoid-project-meta");
      if (returning) meta.createSpan({ text: "Returns " + project.resurface });
      else if (state !== "Active") meta.createSpan({ text: state });
      if (detail) projectLinks(meta, project, true);
    }
  }

  editFields(form, field, project) {
    const title = field("Title", "title", { type: "text", required: "", autocomplete: "off" });
    colorPicker(form, project?.color ?? "");
    const description = field("Description", "description", { rows: "4" });
    const tracker = linkField(field("Tasks links", "tracker", { type: "url", placeholder: "https://…" }));
    const gitLink = linkField(field("Git link", "gitLink", { type: "url", placeholder: "https://…" }));
    const calendarChoice = form.createEl("label", { text: "Default task calendar" }).createEl("select", { cls: "dropdown" });
    calendarChoice.createEl("option", { text: "No preference", attr: { value: "" } });
    const calendars = this.plugin.taskStore.calendars;
    for (const { id, name } of calendars) {
      calendarChoice.createEl("option", { text: name, attr: { value: id } });
    }
    // Keep the assignment when a synced calendar hasn't arrived on this device yet.
    if (project?.calendarId && !calendars.some(item => item.id === project.calendarId)) {
      calendarChoice.createEl("option", { text: "Unavailable calendar", attr: { value: project.calendarId } });
    }
    calendarChoice.value = project?.calendarId ?? "";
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
    return {
      focus: title, restore: showState,
      values: () => ({
        state: state.value, resurface: resurface.value, color: form.elements.projectColor.value,
        calendarId: calendarChoice.value,
        title: title.value, description: description.value, tracker: tracker.value, gitLink: gitLink.value, pinned: pinned.checked,
      }),
    };
  }
}

module.exports = {
  Projects, ProjectsView, VIEW_TYPE, readProjects, stateOf,
  Directory, DirectoryView, action, colorPicker, projectColor, applyProjectColor, webUrl, webLink, linkField,
};

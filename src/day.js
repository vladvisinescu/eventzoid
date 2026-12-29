// SPDX-License-Identifier: MPL-2.0
const { MarkdownView, Notice, TFile, setIcon } = require("obsidian");
const { addDays, civilDate, dateKey, placeAllDay, startOfDay } = calendar;
const { groupHabitsByLabel, routineMinute, windowHours } = habits;
const { DAY_FOLDER, stripDayBaseEmbed } = journal;
const { renderHabitEditor, renderHoursSettings } = hours;
const { TaskList } = taskList;

const DAY_VIEW_TYPE = "eventzoid-day";
const TYPE_PROPERTY = "eventzoid-type";
const dayTitle = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const checkInDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const checkInTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

async function ensureFile(vault, path, content) {
  const existing = vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  try {
    return await vault.create(path, content);
  } catch (error) {
    const file = vault.getAbstractFileByPath(path);
    if (file instanceof TFile) return file;
    throw error;
  }
}

async function ensureDayDashboard(plugin, key) {
  const { vault } = plugin.app;
  await plugin.ensureNoteFolder(DAY_FOLDER);
  const content = `---\neventzoid-date: "${key}"\n${TYPE_PROPERTY}: Day dashboard\n---\n\n`;
  const note = await ensureFile(vault, DAY_FOLDER + "/" + key + ".md", content);
  const raw = await vault.read(note);
  if (stripDayBaseEmbed(raw) !== raw) await vault.process(note, stripDayBaseEmbed);
  return note;
}

class DayView extends MarkdownView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = true;
    this.navigation = false;
    this.key = dateKey(new Date());
    this.loadId = 0;
    this.eventLoadId = 0;
    this.googleGroups = [];
    this.routinesId = 0;
    this.switchingDay = Promise.resolve();
  }

  getViewType() { return DAY_VIEW_TYPE; }
  getDisplayText() { return "EventZoid Day"; }
  getIcon() { return "calendar-1"; }
  getState() { return { ...super.getState(), day: this.key }; }

  async setState(state, result) {
    const key = civilDate(state?.day) ? state.day : this.key;
    if (this.loadedDay === key && this.file) return;
    this.key = key;
    if (!this.sections) return;
    const id = ++this.loadId;
    this.routinesId++;
    this.eventLoadId++;
    this.zohoRequest = null;
    this.zohoEvents = [];
    this.googleGroups = [];
    this.allDaySection.hidden = true;
    this.allDayStatus.empty();
    this.routines.empty();
    this.routineStatus.empty();
    this.setLoading(true);
    const title = dayTitle.format(civilDate(key));
    if (this.showDate) this.showDate(key, title);
    else this.heading.setText(title);
    this.status.setText("Loading day…");
    try {
      this.eventInspector?.hide(false);
      const dashboard = await ensureDayDashboard(this.plugin, key);
      if (id !== this.loadId) return;
      await super.setState({ ...state, file: dashboard.path, mode: "source", source: false }, result);
      if (id !== this.loadId) return;
      if (this.file !== dashboard) throw new Error("Could not load the day journal.");
      this.loadedDay = key;
      this.plugin.refreshDayHighlights();
      this.setLoading(false);
      this.status.empty();

      this.renderAllDayEvents();
      if (!this.plugin.mobile) {
        this.reloadGoogle();
        this.reloadZoho();
      }
      await this.refreshRoutines();
    } catch (error) {
      if (id === this.loadId) {
        if (this.loadedDay && this.loadedDay !== key) {
          this.loadedDay = null;
          this.plugin.refreshDayHighlights();
        }
        this.status.setText(error.message || "Could not open the day dashboard.");
      }
    }
  }

  async onOpen() {
    await super.onOpen();
    this.contentEl.addClass("eventzoid-day-view");
    const editor = this.contentEl.querySelector(":scope > .markdown-source-view");
    this.modeButtonEl?.hide();
    const main = this.contentEl.createDiv("eventzoid-day-main");
    const toolbar = main.createDiv("eventzoid-day-toolbar");
    const dates = toolbar.createDiv("eventzoid-day-date-controls");
    dates.createEl("h2", { cls: "eventzoid-view-title", text: "Day" });
    for (const [label, icon, offset] of [["Previous day", "chevron-left", -1], ["Next day", "chevron-right", 1]]) {
      const button = dates.createEl("button", { attr: { type: "button", "aria-label": label, title: label } });
      setIcon(button, icon);
      button.addEventListener("click", () => this.go(dateKey(addDays(civilDate(this.key), offset))));
    }
    dates.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.go(dateKey(new Date())));
    if (this.plugin.mobile) {
      this.newButton = dates.createEl("button", { text: "Inbox", cls: "eventzoid-cta is-secondary", attr: { type: "button" } });
      this.newButton.addEventListener("click", () => this.plugin.openInbox());
      this.plugin.mobileMenu(dates, "Day");
    } else {
      this.newButton = dates.createEl("button", { cls: "eventzoid-cta", attr: { type: "button" } });
      setIcon(this.newButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
      this.newButton.createSpan({ text: "New memo" });
      this.newButton.addEventListener("click", () => this.plugin.openNewScratchNote(this.leaf));
      const hours = dates.createEl("button", {
        cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": "Calendar settings", title: "Calendar settings" },
      });
      setIcon(hours, "settings-2");
      hours.addEventListener("click", () => {
        if (this.routineDialog?.open) return;
        const dialog = this.routineFormDialog("Calendar settings");
        renderHoursSettings(dialog, this.plugin, this.key, "habits");
        dialog.showModal();
      });
    }
    this.scroller = main.createDiv("eventzoid-day-scroll");
    const page = this.scroller.createDiv("eventzoid-day-page");
    this.heading = page.createEl("h2");
    if (this.plugin.mobile) this.showDate = mobileAgenda.dateControl(this.heading, "Jump to date", key => this.go(key));
    this.status = page.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.sections = page.createDiv("eventzoid-day-sections");
    const notes = this.sections.createEl("section", { cls: "eventzoid-day-journal", attr: { "aria-label": "Daily notes" } });
    if (editor) notes.appendChild(editor);

    this.allDaySection = this.sections.createEl("section", { attr: { "aria-label": "All-day events" } });
    this.allDaySection.hidden = true;
    this.allDaySection.createDiv("eventzoid-day-section-toolbar").createEl("h3", { text: "All-day" });
    this.allDayStatus = this.allDaySection.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.allDayEvents = this.allDaySection.createDiv("eventzoid-day-event-list");

    this.routineSection = this.sections.createEl("section", { attr: { "aria-label": "Habits" } });
    const routineBar = this.routineSection.createDiv("eventzoid-day-section-toolbar");
    routineBar.createEl("h3", { text: "Habits" });
    const newHabit = routineBar.createEl("button", { cls: "eventzoid-cta is-compact", attr: { type: "button" } });
    setIcon(newHabit.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    newHabit.createSpan({ text: "New habit" });
    newHabit.addEventListener("click", () => this.openRoutineEditor(this.key));
    this.routineStatus = this.routineSection.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.routines = this.routineSection.createDiv();

    this.projectSection = this.sections.createEl("section", { attr: { "aria-label": "Projects" } });
    this.projectSection.hidden = true;
    this.pinnedSnapshot = undefined;
    const tasks = this.sections.createEl("section", { attr: { "aria-label": "Tasks" } });
    const taskBar = tasks.createDiv("eventzoid-day-section-toolbar");
    taskBar.createEl("h3", { text: "Tasks" });
    const newTask = taskBar.createEl("button", { cls: "eventzoid-cta is-compact", attr: { type: "button" } });
    setIcon(newTask.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    newTask.createSpan({ text: "New task" });
    newTask.addEventListener("click", () => this.plugin.eventEditorFor(this).editEvent());
    this.overdue = tasks.createEl("details", { cls: "eventzoid-day-overdue" });
    this.overdueTitle = this.overdue.createEl("summary");
    const overdueList = this.overdue.createDiv("eventzoid-day-task-list");
    this.overdueRows = new TaskList(this, overdueList, () => this.renderAllDayEvents(), this.overdue,
      { deferComposer: true, upcoming: true });
    this.taskList = tasks.createDiv("eventzoid-day-task-list");
    this.taskRows = new TaskList(this, this.taskList, () => this.renderAllDayEvents(), tasks);

    this.setLoading(true);

    const { vault } = this.app;
    const update = (file, oldPath) => {
      const store = this.plugin.habits;
      if (!this.loadedDay || this.loadedDay !== this.key) return;
      if (store.affectsDate(file.path, this.key) || (oldPath && store.affectsDate(oldPath, this.key))) {
        this.refreshRoutines();
      }
    };
    for (const event of ["create", "modify", "delete", "rename"]) this.registerEvent(vault.on(event, update));
    const win = this.contentEl.ownerDocument.defaultView;
    this.registerInterval(win.setInterval(() => {
      if (this.loadedDay === this.key && this.routineSection.hidden !== (this.key > this.plugin.habits.today())) {
        this.refreshRoutines();
      }
    }, 30000));
  }

  async onClose() {
    this.loadId++;
    this.eventLoadId++;
    this.zohoRequest = null;
    this.zohoEvents = [];
    this.routinesId++;
    this.loadedDay = null;
    this.overdueRows = null;
    this.taskRows = null;
    this.plugin.refreshDayHighlights();
    this.routineDialog?.close();
    try { this.eventInspector?.dispose(); }
    finally {
      this.eventInspector = null;
      await super.onClose();
    }
  }

  setLoading(loading) {
    this.sections.hidden = loading;
    this.newButton.disabled = loading && !this.plugin.mobile;
  }

  showDay(key) { return this.go(key); }

  go(key) {
    this.switchingDay = this.switchingDay.then(async () => {
      if (this.leaf.view !== this) return;
      const state = this.leaf.getViewState();
      await this.leaf.setViewState({ ...state, state: { ...state.state, day: key } });
      this.app.workspace.requestSaveLayout();
    }).catch(() => new Notice("Could not open the day dashboard."));
    return this.switchingDay;
  }

  reloadZoho() {
    if (!this.allDayEvents || this.loadedDay !== this.key) return;
    const start = startOfDay(civilDate(this.key));
    return this.plugin.loadZoho?.(this, start, addDays(start, 1), () => this.renderAllDayEvents());
  }

  async reloadGoogle() {
    if (!this.allDayEvents || this.loadedDay !== this.key) return;
    const id = ++this.eventLoadId;
    const { google } = this.plugin;
    this.allDayStatus.empty();
    if (!google.connected()) {
      this.googleGroups = [];
      this.renderAllDayEvents();
      return;
    }
    try {
      const date = civilDate(this.key);
      const calendars = await google.listCalendars();
      if (id !== this.eventLoadId) return;
      // Include neighboring days because Google bounds all-day events in the calendar's timezone.
      const groups = await this.plugin.fetchGoogleGroups(startOfDay(addDays(date, -1)), startOfDay(addDays(date, 2)), calendars);
      if (id !== this.eventLoadId) return;
      this.googleGroups = groups;
      this.eventInspector?.refreshGoogleEvent(groups);
    } catch (error) {
      if (id !== this.eventLoadId) return;
      this.allDayStatus.setText(error.message || "Could not load Google Calendar events.");
    }
    this.renderAllDayEvents();
  }

  renderAllDayEvents() {
    const key = this.key;
    if (!this.allDayEvents || this.loadedDay !== key) return;
    const date = civilDate(key);
    const events = this.plugin.mobile ? this.plugin.visibleLocalEvents(date, addDays(date, 1)) : [
      ...this.plugin.visibleGoogleEvents(this.googleGroups),
      ...(this.zohoEvents ?? []),
      ...this.plugin.visibleLocalEvents(date, addDays(date, 1)),
    ].sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
    const visible = this.plugin.previewEvents?.(events, true) ?? events;
    if (this.projectSection && this.plugin.projects) {
      if (this.pinnedSnapshot !== this.plugin.savedProjects) {
        this.plugin.projects.renderPins(this.projectSection, { inline: true });
        this.pinnedSnapshot = this.plugin.savedProjects;
      } else if (!this.projectSection.hidden) {
        this.plugin.projects.refreshProgress(this.projectSection);
      }
    }
    if (this.taskRows) {
      const start = startOfDay(date).getTime();
      const end = startOfDay(addDays(date, 1)).getTime();
      const scheduled = visible.filter((event) => event.taskCalendarId && event.startMs < end && event.endMs > start);
      const overdue = key === dateKey(new Date()) ? this.plugin.overdueTasks(date).filter(event => !event.taskDone) : [];
      this.overdue.hidden = !overdue.length;
      this.overdueTitle.setText("Overdue · " + overdue.length);
      this.overdueRows.render(overdue);
      // Day also pulls in children scheduled for other dates. Keep each occurrence in one list.
      const overdueKeys = new Set(overdue.map(event => event.noteKey));
      const tasks = this.plugin.includeDaySubtasks(scheduled, date);
      this.taskRows.render(tasks.filter(event => !overdueKeys.has(event.noteKey)), key);
    }
    if (this.plugin.mobile) return;
    const allDay = placeAllDay(visible.filter((event) => !event.taskCalendarId), [key]);
    this.allDaySection.hidden = !allDay.length && !this.allDayStatus.textContent;
    this.allDayEvents.empty();
    for (const { event } of allDay) {
      this.plugin.eventCard(this.allDayEvents, event, key, (click) => {
        this.plugin.showEventNotes(event, key, this.leaf, click?.currentTarget).catch(() => new Notice("Could not open the event sidebar."));
      });
    }
  }

  async refreshRoutines() {
    const key = this.key;
    const id = ++this.routinesId;
    this.routineSection.hidden = key > this.plugin.habits.today();
    if (this.routineSection.hidden) {
      this.routines.empty();
      this.routineStatus.empty();
      return;
    }
    try {
      const entries = await this.plugin.habits.forDate(key);
      if (id !== this.routinesId) return;
      this.renderRoutines(entries, key);
      this.routineStatus.empty();
    } catch (error) {
      if (id === this.routinesId) this.routineStatus.setText(error.message || "Could not read the routines.");
    }
  }

  renderRoutines(entries, key) {
    const { activeElement } = this.contentEl.ownerDocument;
    const focused = this.routines.contains(activeElement) ? activeElement.dataset.routine : null;
    this.routines.empty();
    const groups = groupHabitsByLabel(entries);
    for (const { label, entries: habits } of groups) {
      let section = this.routines;
      if (label || groups.length > 1) {
        const heading = label || "Unlabeled";
        section = this.routines.createEl("section", { cls: "eventzoid-habit-group", attr: { "aria-label": heading } });
        section.createEl("h4", { text: heading });
      }
      const list = section.createDiv("eventzoid-habit-list");
      habits.sort((a, b) => routineMinute(a) - routineMinute(b));
      for (const habit of habits) this.routineRow(list, habit, key, focused);
    }
  }

  routineRow(list, entry, day, focused) {
    const timing = entry.window ? entry.window.label : entry.time;
    const timingDetail = entry.window ? timing + " · " + windowHours(entry.window) : timing;
    const item = list.createDiv("eventzoid-routine-item");
    const row = item.createEl("label", { cls: "eventzoid-routine" });
    const check = row.createEl("input", { attr: {
      type: "checkbox", "aria-label": entry.title + (timingDetail ? " · " + timingDetail : ""),
    } });
    check.checked = Boolean(entry.checkedAt);
    check.dataset.routine = entry.key;
    const pill = row.createSpan("eventzoid-routine-pill");
    pill.createSpan({ cls: "eventzoid-routine-name", text: entry.title, attr: { title: entry.title } });
    if (timing) {
      pill.createSpan({ cls: "eventzoid-routine-schedule", text: timing, attr: { title: timingDetail } });
    }
    if (entry.checkedAt) {
      const time = new Date(entry.checkedAt);
      pill.createEl("time", {
        cls: "eventzoid-routine-timestamp", text: checkInDate.format(time) + " · " + checkInTime.format(time),
        attr: { datetime: entry.checkedAt },
      });
    }
    const edit = item.createEl("button", {
      cls: "eventzoid-routine-edit", attr: {
        type: "button", "aria-label": "Edit habit " + entry.title + (timingDetail ? " · " + timingDetail : ""),
        title: "Edit habit",
      },
    });
    setIcon(edit, "pencil");
    edit.addEventListener("click", () => this.openRoutineEditor(day, entry));
    let writing = false;
    let pending = check.checked;
    check.addEventListener("change", async () => {
      if (writing || this.loadedDay !== day || this.key !== day) {
        check.checked = pending;
        return;
      }
      pending = check.checked;
      const checkedAt = pending ? new Date().toISOString() : null;
      writing = true;
      try {
        await this.plugin.habits.setChecked(day, entry, checkedAt);
        if (this.loadedDay === day && this.key === day) await this.refreshRoutines();
      } catch {
        check.checked = Boolean(entry.checkedAt);
        new Notice("Could not save the check-in.");
      } finally {
        writing = false;
      }
    });
    if (entry.key === focused) check.focus({ preventScroll: true });
  }

  routineFormDialog(title) {
    const dialog = dialogs.create(this.contentEl, title);
    dialog.addClass("eventzoid-routine-dialog");
    this.routineDialog = dialog;
    dialog.addEventListener("close", () => {
      if (this.routineDialog === dialog) this.routineDialog = null;
    });
    return dialog;
  }

  async openRoutineEditor(day, entry) {
    const store = this.plugin.habits;
    try {
      const [habits, windows] = await Promise.all([store.listHabits(day), store.getWindows()]);
      if (this.leaf.view !== this || this.loadedDay !== day || this.key !== day || this.routineDialog?.open) return;
      const habit = entry && habits.find(({ id }) => id === entry.routineId);
      if (entry && !habit) throw new Error("This habit is no longer available.");
      const dialog = this.routineFormDialog(habit ? "Edit habit" : "New habit");
      const name = renderHabitEditor(dialog, dialog, store, day, habit, windows, habits);
      dialog.showModal();
      name.focus();
    } catch (error) {
      new Notice(error.message || "Could not open the habit editor.");
    }
  }
}

module.exports = { DayView, DAY_VIEW_TYPE, TYPE_PROPERTY, ensureDayDashboard };

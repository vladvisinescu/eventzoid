const { Component, MarkdownView, MarkdownRenderer, Notice, TFile, setIcon } = require("obsidian");
const { DAYS, addDays, civilDate, dateKey } = calendar;
const { routineMinute, windowHours } = habits;
const { DAY_FOLDER, DAY_BASE, BASE_EMBED, journalProjection, restoreJournal } = journal;

const DAY_VIEW_TYPE = "eventzoid-day";
const DAY_KEYS_PROPERTY = "eventzoid-event-keys";
const TYPE_PROPERTY = "eventzoid-type";
const dayTitle = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const checkInDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const checkInTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DATE_MATCH = 'note["eventzoid-date"] != null && note["eventzoid-date"] == this.note["eventzoid-date"]';
const DATE_ONLY_MATCH = 'note["eventzoid-event"] == null && ' + DATE_MATCH;
const EVENT_LINK_ERROR = "Calendar-linked notes could not be refreshed.";

const DAY_BASE_CONTENT = `filters:
  and:
    - 'file.path != this.file.path'
    - 'file.ext != "base"'
    - or:
        - '${DATE_ONLY_MATCH}'
        - 'note["eventzoid-event"] != null && list(this.note["eventzoid-event-keys"]).contains(note["eventzoid-event"])'
        - 'note["eventzoid-date"] == null && file.inFolder("EventZoid Scratch") && file.ctime.date().format("YYYY-MM-DD") == this.file.name'
        - 'this.file.links.contains(file.asLink())'
formulas:
  item_type: 'if(note["eventzoid-type"], note["eventzoid-type"], if(file.inFolder("EventZoid Scratch"), "Scratch", if(file.ext == "md", "Day note", file.ext)))'
properties:
  file.name:
    displayName: Item
  formula.item_type:
    displayName: Type
views:
  - type: table
    name: Day items
    order:
      - file.name
      - formula.item_type
    sort:
      - property: file.mtime
        direction: DESC
`;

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
  const base = await ensureFile(vault, DAY_BASE, DAY_BASE_CONTENT);
  const oldRule = "- '" + DATE_MATCH + "'";
  if ((await vault.read(base)).includes(oldRule)) {
    await vault.process(base, (raw) => raw.replace(oldRule, "- '" + DATE_ONLY_MATCH + "'"));
  }
  const content = `---\neventzoid-date: "${key}"\n${TYPE_PROPERTY}: Day dashboard\n${DAY_KEYS_PROPERTY}: []\n---\n\n${BASE_EMBED}\n`;
  return ensureFile(vault, DAY_FOLDER + "/" + key + ".md", content);
}

function timingControls(row, windows, mode, initial) {
  const select = row.createEl("select");
  const unscheduled = select.createEl("option", { text: "Any time", attr: { value: "any" } });
  select.createEl("option", { text: "Exact time", attr: { value: "exact" } });
  for (const window of windows) {
    select.createEl("option", { text: window.label + " · " + windowHours(window), attr: { value: window.id } });
  }
  select.value = mode;
  const input = row.createEl("input", { attr: { type: "time", required: "", step: "60" } });
  input.value = initial;
  return { select, unscheduled, input };
}

function updateTimingControls({ select, unscheduled, input }, allowsUntimed) {
  unscheduled.disabled = unscheduled.hidden = !allowsUntimed;
  if (!allowsUntimed && select.value === "any") select.value = "exact";
  input.hidden = input.disabled = select.value !== "exact";
}

function timingFrom({ select, input }) {
  if (select.value === "any") return { time: null };
  if (select.value === "exact") return { time: input.value };
  return { window: select.value };
}

class DayView extends MarkdownView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.allowNoFile = true;
    this.navigation = false;
    this.key = dateKey(new Date());
    this.loadId = 0;
    this.routinesId = 0;
    this.eventKeysId = 0;
    this.eventKeyWrites = Promise.resolve();
    this.switchingDay = Promise.resolve();
    this.creating = false;
  }

  getViewType() { return DAY_VIEW_TYPE; }
  getDisplayText() { return "EventZoid Day"; }
  getIcon() { return "calendar-1"; }
  getState() { return { ...super.getState(), day: this.key }; }

  setViewData(data, clear) {
    this.projection = journalProjection(data);
    super.setViewData(this.projection.body, clear);
  }

  getViewData() {
    return restoreJournal(super.getViewData(), this.projection);
  }

  async setState(state, result) {
    const key = civilDate(state?.day) ? state.day : this.key;
    if (this.loadedDay === key && this.file) return;
    this.key = key;
    if (!this.body) return;
    const id = ++this.loadId;
    this.routinesId++;
    this.eventKeysId++;
    this.eventKeysWritten = null;
    this.clearPreview();
    this.routines.empty();
    this.routineStatus.empty();
    this.setLoading(true);
    this.heading.setText(dayTitle.format(civilDate(key)));
    this.status.setText("Loading day…");
    try {
      const dashboard = await ensureDayDashboard(this.plugin, key);
      if (id !== this.loadId) return;
      await super.setState({ ...state, file: dashboard.path, mode: "source", source: false }, result);
      if (id !== this.loadId) return;
      if (this.file !== dashboard) throw new Error("Could not load the day journal.");
      this.loadedDay = key;
      this.setLoading(false);
      this.status.empty();

      const preview = new Component();
      this.preview = preview;
      this.addChild(preview);
      const container = this.body.createDiv();
      await Promise.all([
        MarkdownRenderer.render(this.app, BASE_EMBED, container, dashboard.path, preview),
        this.refreshRoutines(),
      ]);
      if (id === this.loadId) this.refreshEventKeys();
    } catch (error) {
      if (id === this.loadId) this.status.setText(error.message || "Could not open the day dashboard.");
    }
  }

  async onOpen() {
    await super.onOpen();
    this.contentEl.addClass("eventzoid-day-view");
    const editor = this.contentEl.querySelector(":scope > .markdown-source-view");
    this.modeButtonEl?.hide();
    const toolbar = this.contentEl.createDiv("eventzoid-day-toolbar");
    this.plugin.renderModes(toolbar, this.leaf);
    const dates = toolbar.createDiv("eventzoid-day-date-controls");
    for (const [label, icon, offset] of [["Previous day", "chevron-left", -1], ["Next day", "chevron-right", 1]]) {
      const button = dates.createEl("button", { attr: { type: "button", "aria-label": label, title: label } });
      setIcon(button, icon);
      button.addEventListener("click", () => this.go(dateKey(addDays(civilDate(this.key), offset))));
    }
    dates.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.go(dateKey(new Date())));
    const page = this.contentEl.createDiv("eventzoid-day-page");
    this.heading = page.createEl("h2");
    this.status = page.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.sections = page.createDiv("eventzoid-day-sections");
    const journal = this.sections.createEl("section", { cls: "eventzoid-day-journal", attr: { "aria-label": "Journal" } });
    journal.createEl("h3", { text: "Journal" });
    if (editor) journal.appendChild(editor);

    const routines = this.sections.createEl("section", { attr: { "aria-label": "Habits" } });
    const routineBar = routines.createDiv("eventzoid-day-section-toolbar");
    routineBar.createEl("h3", { text: "Habits" });
    const routineActions = routineBar.createDiv("eventzoid-day-routine-actions");
    this.timeWindows = routineActions.createEl("button", { text: "Time windows", attr: { type: "button" } });
    this.timeWindows.addEventListener("click", () => this.openTimeWindows());
    this.addRoutine = routineActions.createEl("button", {
      cls: "eventzoid-day-new", attr: { type: "button" },
    });
    setIcon(this.addRoutine.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.addRoutine.createSpan({ text: "Add routine" });
    this.addRoutine.addEventListener("click", () => this.openRoutineDialog());
    this.routineStatus = routines.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    this.routines = routines.createDiv();

    const items = this.sections.createEl("section", { attr: { "aria-label": "Day items" } });
    const itemBar = items.createDiv("eventzoid-day-section-toolbar");
    itemBar.createEl("h3", { text: "Day items" });
    this.newButton = itemBar.createEl("button", { cls: "eventzoid-day-new", attr: { type: "button" } });
    setIcon(this.newButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newButton.createSpan({ text: "New day note" });
    this.newButton.addEventListener("click", () => this.createNote());
    this.body = items.createDiv("eventzoid-day-base");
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
  }

  async onClose() {
    this.loadId++;
    this.routinesId++;
    this.eventKeysId++;
    this.loadedDay = null;
    this.routineDialog?.close();
    this.clearPreview();
    await super.onClose();
  }

  setLoading(loading) {
    this.sections.hidden = loading;
    this.addRoutine.disabled = loading;
    this.timeWindows.disabled = loading;
    this.newButton.disabled = loading || this.creating;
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

  async createNote() {
    if (this.creating || !this.file || this.loadedDay !== this.key) return;
    this.creating = true;
    this.newButton.disabled = true;
    const { key, loadId } = this;
    try {
      const file = await this.plugin.createDatedNote(key, null, "Day note");
      if (loadId === this.loadId) await this.plugin.openNoteBeside(file, this.leaf, true);
    } catch {
      new Notice("Could not create or open the day note.");
    } finally {
      this.creating = false;
      this.newButton.disabled = this.sections.hidden;
    }
  }

  clearPreview() {
    if (this.preview) this.removeChild(this.preview);
    this.preview = null;
    this.body?.empty();
  }

  async refreshRoutines() {
    const key = this.key;
    const id = ++this.routinesId;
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
    const byTime = (a, b) => routineMinute(a) - routineMinute(b);
    const localHabits = entries.filter(({ kind }) => kind === "habit").sort(byTime);
    const medication = entries.filter(({ kind }) => kind === "medication").sort(byTime);
    const habitsList = this.routines.createDiv("eventzoid-habit-list");
    for (const entry of localHabits) this.routineRow(habitsList, entry, key, focused);
    if (medication.length) {
      const group = this.routines.createEl("section", { cls: "eventzoid-medication", attr: { "aria-label": "Medication" } });
      group.createEl("h4", { text: "Medication" });
      const pills = group.createDiv("eventzoid-medication-pills");
      for (const entry of medication) this.routineRow(pills, entry, key, focused);
    }
  }

  routineRow(list, entry, day, focused) {
    const timing = entry.window ? entry.window.label : entry.time;
    const timingDetail = entry.window ? timing + " · " + windowHours(entry.window) : timing;
    const item = list.createDiv("eventzoid-routine-item");
    const row = item.createEl("label", { cls: "eventzoid-routine " +
      (entry.kind === "medication" ? "eventzoid-medication-pill" : "eventzoid-habit-row") });
    const check = row.createEl("input", { attr: {
      type: "checkbox", "aria-label": entry.title + (timingDetail ? " · " + timingDetail : ""),
    } });
    check.checked = Boolean(entry.checkedAt);
    check.dataset.routine = entry.key;
    row.createSpan({ cls: "eventzoid-routine-name", text: entry.title, attr: { title: entry.title } });
    if (timing) {
      row.createSpan({ cls: "eventzoid-routine-schedule", text: timing, attr: { title: timingDetail } });
    }
    if (entry.checkedAt) {
      const time = new Date(entry.checkedAt);
      row.createEl("time", {
        cls: "eventzoid-routine-timestamp", text: checkInDate.format(time) + " · " + checkInTime.format(time),
        attr: { datetime: entry.checkedAt },
      });
    }
    const edit = item.createEl("button", {
      cls: "eventzoid-routine-edit", attr: {
        type: "button", "aria-label": "Edit timing for " + entry.title + (timingDetail ? " · " + timingDetail : ""),
        title: "Edit timing",
      },
    });
    setIcon(edit, "pencil");
    edit.addEventListener("click", () => this.openEditTiming(day, entry));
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

  focusRoutine(key) {
    const check = [...this.routines.querySelectorAll("input[data-routine]")].find((input) => input.dataset.routine === key);
    check?.focus();
  }

  routineFormDialog(title) {
    const dialog = this.contentEl.createEl("dialog", {
      cls: "eventzoid-dialog eventzoid-routine-dialog", attr: { "aria-label": title },
    });
    this.routineDialog = dialog;
    dialog.createDiv("eventzoid-dialog-heading").createEl("h3", { text: title });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }, true);
    dialog.addEventListener("close", () => {
      if (this.routineDialog === dialog) this.routineDialog = null;
      dialog.remove();
    });
    return dialog;
  }

  async routineWindowsForDialog(day) {
    try {
      const windows = await this.plugin.habits.getWindows();
      if (this.leaf.view === this && this.loadedDay === day && this.key === day && !this.routineDialog?.open) return windows;
    } catch (error) {
      new Notice(error.message || "Could not read the routine time windows.");
    }
    return null;
  }

  async openEditTiming(day, entry) {
    let details;
    try {
      details = await this.plugin.habits.getTiming(day, entry);
    } catch (error) {
      new Notice(error.message || "Could not read the routine timing.");
      return;
    }
    if (this.leaf.view !== this || this.loadedDay !== day || this.key !== day || this.routineDialog?.open) return;
    const { title, slot, windows, allowsUntimed } = details;
    const dialog = this.routineFormDialog("Edit timing");
    const form = dialog.createEl("form", { cls: "eventzoid-routine-form" });
    form.createDiv({ cls: "eventzoid-routine-edit-name", text: title });
    const times = form.createEl("fieldset");
    times.createEl("legend", { text: "Timing" });
    const row = times.createDiv("eventzoid-routine-time-field");
    const fields = timingControls(row, windows, slot.window ?? (slot.time ? "exact" : "any"), slot.time ?? "08:00");
    fields.select.setAttribute("aria-label", "Timing");
    fields.input.setAttribute("aria-label", "Scheduled time");
    const update = () => updateTimingControls(fields, allowsUntimed);
    fields.select.addEventListener("change", update);
    update();
    form.createDiv({ cls: "eventzoid-muted", text: "Starts " + dayTitle.format(civilDate(day)) + ". Earlier days keep their timing." });
    const status = form.createEl("p", { cls: "eventzoid-routine-error", attr: { role: "alert" } });
    const actions = form.createDiv("eventzoid-dialog-actions eventzoid-routine-actions");
    actions.createEl("button", { text: "Cancel", attr: { type: "button" } }).addEventListener("click", () => dialog.close());
    const save = actions.createEl("button", { text: "Save timing", cls: "mod-cta", attr: { type: "submit" } });
    this.bindRoutineForm(dialog, form, save, status, () => this.plugin.habits.setTiming(day, entry, slot, timingFrom(fields)));
    dialog.showModal();
    fields.select.focus();
  }

  async openRoutineDialog() {
    const day = this.key;
    const windows = await this.routineWindowsForDialog(day);
    if (!windows || this.routineDialog?.open) return;
    const dialog = this.routineFormDialog("Add routine");
    const form = dialog.createEl("form", { cls: "eventzoid-routine-form" });
    const types = form.createEl("fieldset", { cls: "eventzoid-routine-type" });
    types.createEl("legend", { text: "Type" });
    const choices = types.createDiv("eventzoid-routine-choice");
    for (const [value, text] of [["habit", "Habit"], ["medication", "Medication"]]) {
      const label = choices.createEl("label");
      const radio = label.createEl("input", { attr: { type: "radio", name: "kind", value } });
      radio.checked = value === "habit";
      label.createSpan({ text });
    }

    const nameLabel = form.createEl("label", { text: "Name" });
    const name = nameLabel.createEl("input", { attr: { type: "text", required: "", maxlength: "100" } });
    const days = form.createEl("fieldset", { cls: "eventzoid-routine-weekdays" });
    days.createEl("legend", { text: "Days" });
    const dayInputs = DAYS.map((dayName) => {
      const label = days.createEl("label", { attr: { title: dayName } });
      const input = label.createEl("input", { attr: { type: "checkbox", "aria-label": dayName } });
      input.checked = true;
      label.createSpan({ text: dayName.slice(0, 3) });
      return input;
    });

    const times = form.createEl("fieldset", { cls: "eventzoid-routine-times" });
    times.createEl("legend", { text: "Timing" });
    const timeFields = times.createDiv("eventzoid-routine-time-fields");
    const timeInputs = [];
    const kind = () => choices.querySelector("input:checked").value;
    const more = times.createEl("button", { text: "Add time slot", attr: { type: "button" } });
    const updateTiming = () => {
      const single = timeInputs.length === 1;
      const unscheduledAllowed = single && kind() === "habit";
      for (const [index, { select, unscheduled, input, remove }] of timeInputs.entries()) {
        updateTimingControls({ select, unscheduled, input }, unscheduledAllowed);
        select.setAttribute("aria-label", "Timing " + (index + 1));
        input.setAttribute("aria-label", "Scheduled time " + (index + 1));
        remove.setAttribute("aria-label", "Remove time slot " + (index + 1));
        remove.hidden = single;
      }
      more.hidden = single && timeInputs[0].select.value === "any";
    };
    const addTime = (mode, initial) => {
      const row = timeFields.createDiv("eventzoid-routine-time-field");
      const fields = timingControls(row, windows, mode, initial);
      fields.select.addEventListener("change", updateTiming);
      const remove = row.createEl("button", { attr: { type: "button" } });
      setIcon(remove, "x");
      const field = { ...fields, remove };
      timeInputs.push(field);
      remove.addEventListener("click", () => {
        if (timeInputs.length <= 1) return;
        timeInputs.splice(timeInputs.indexOf(field), 1);
        row.remove();
        updateTiming();
      });
      updateTiming();
      return fields.select;
    };
    addTime("any", "08:00");
    more.addEventListener("click", () => addTime("exact", "").focus());
    const updateType = () => {
      const medication = kind() === "medication";
      name.placeholder = medication ? "e.g. Daily medication" : "e.g. Read a few pages";
      updateTiming();
    };
    choices.addEventListener("change", updateType);
    updateType();

    const status = form.createEl("p", { cls: "eventzoid-routine-error", attr: { role: "alert" } });
    const actions = form.createDiv("eventzoid-dialog-actions eventzoid-routine-actions");
    actions.createEl("button", { text: "Cancel", attr: { type: "button" } })
      .addEventListener("click", () => dialog.close());
    const save = actions.createEl("button", { text: "Add routine", cls: "mod-cta", attr: { type: "submit" } });
    this.bindRoutineForm(dialog, form, save, status, () => this.plugin.habits.add({
      day, name: name.value, kind: kind(),
      weekdays: dayInputs.flatMap((input, index) => input.checked ? [index] : []),
      slots: timeInputs.map(timingFrom),
    }));
    dialog.showModal();
    name.focus();
  }

  async openTimeWindows() {
    const windows = await this.routineWindowsForDialog(this.key);
    if (!windows || this.routineDialog?.open) return;
    const dialog = this.routineFormDialog("Routine time windows");
    const form = dialog.createEl("form", { cls: "eventzoid-routine-form" });
    const fields = windows.map(({ id, label, start, end }) => {
      const row = form.createEl("fieldset", { cls: "eventzoid-routine-window" });
      row.createEl("legend", { text: label });
      const startInput = row.createEl("input", { attr: { type: "time", required: "", "aria-label": label + " start" } });
      row.createSpan({ text: "to" });
      const endInput = row.createEl("input", { attr: { type: "time", required: "", "aria-label": label + " end" } });
      startInput.value = start;
      endInput.value = end;
      const overnight = row.createSpan({ cls: "eventzoid-muted", text: "next day" });
      const update = () => { overnight.hidden = !startInput.value || !endInput.value || endInput.value >= startInput.value; };
      row.addEventListener("input", update);
      update();
      return { id, startInput, endInput };
    });
    const status = form.createEl("p", { cls: "eventzoid-routine-error", attr: { role: "alert" } });
    const actions = form.createDiv("eventzoid-dialog-actions eventzoid-routine-actions");
    actions.createEl("button", { text: "Cancel", attr: { type: "button" } }).addEventListener("click", () => dialog.close());
    const save = actions.createEl("button", { text: "Save windows", cls: "mod-cta", attr: { type: "submit" } });
    this.bindRoutineForm(dialog, form, save, status, () => this.plugin.habits.setWindows(Object.fromEntries(
      fields.map(({ id, startInput, endInput }) => [id, { start: startInput.value, end: endInput.value }]),
    )));
    dialog.showModal();
  }

  bindRoutineForm(dialog, form, save, status, write) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      status.empty();
      try {
        await write();
        dialog.close();
      } catch (error) {
        status.setText(error.message || "Could not save your changes.");
      } finally {
        save.disabled = false;
      }
    });
  }

  async refreshEventKeys() {
    const { file, key, loadedDay } = this;
    if (!file || loadedDay !== key) return;
    const id = ++this.eventKeysId;
    const current = () => id === this.eventKeysId && this.file === file && this.key === key;
    try {
      const keys = await this.plugin.noteEventKeysForDay(key);
      if (!current()) return;
      const signature = JSON.stringify(keys);
      const write = this.eventKeyWrites.then(async () => {
        if (!current()) return;
        const previous = this.eventKeysWritten?.file === file ? this.eventKeysWritten.signature :
          JSON.stringify(this.app.metadataCache.getFileCache(file)?.frontmatter?.[DAY_KEYS_PROPERTY] ?? []);
        if (previous === signature) return;
        let applied = false;
        await this.app.fileManager.processFrontMatter(file, (properties) => {
          if (!current()) return;
          properties[DAY_KEYS_PROPERTY] = keys;
          applied = true;
        });
        if (applied) this.eventKeysWritten = { file, signature };
      });
      this.eventKeyWrites = write.catch(() => {});
      await write;
      if (current() && this.status.textContent === EVENT_LINK_ERROR) this.status.empty();
    } catch {
      if (current()) this.status.setText(EVENT_LINK_ERROR);
    }
  }
}

module.exports = { DayView, DAY_VIEW_TYPE, DAY_KEYS_PROPERTY, TYPE_PROPERTY, ensureDayDashboard };

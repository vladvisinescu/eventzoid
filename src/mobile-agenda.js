// SPDX-License-Identifier: MPL-2.0
const { ItemView, Menu, Notice, setIcon } = require("obsidian");
const { addDays, civilDate, clock, clockMinutes, dateKey, startOfDay } = calendar;
const { routineMinute } = habits;
const month = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const radius = 17;

// Use local calendar boundaries, including 23/25-hour days. Multi-day entries
// retain their original occurrence ID whichever date the user acts on.
function agendaDays(plugin, center, routines) {
  const first = startOfDay(addDays(center, -radius));
  const events = plugin.visibleLocalEvents(first, startOfDay(addDays(center, radius + 1)));
  return Array.from({ length: radius * 2 + 1 }, (_, index) => {
    const date = addDays(first, index);
    const key = dateKey(date);
    const from = startOfDay(date).getTime(), until = startOfDay(addDays(date, 1)).getTime();
    const rows = [];
    for (const event of events) {
      if (!event.taskCalendarId || event.taskCancelled || event.startMs >= until || event.endMs <= from) continue;
      const minute = event.allDay ? -1 : clockMinutes(new Date(Math.max(from, event.startMs)));
      const timing = event.allDay ? "All day" :
        (event.startMs < from ? "Continues" : clock(event.startMs)) + " – " +
        (event.endMs > until ? "next day" : event.endMs === until ? "24:00" : clock(event.endMs));
      rows.push({ event, minute, timing, title: event.taskLabel || event.title, done: event.taskDone });
    }
    for (const habit of routines.get(key) ?? []) {
      rows.push({ habit, minute: routineMinute(habit), timing: habit.time || habit.window?.label || "Any time",
        title: habit.title, done: Boolean(habit.checkedAt) });
    }
    rows.sort((a, b) => a.minute - b.minute);
    return { date, key, rows };
  });
}

function dateControl(parent, title, change) {
  const label = parent.createEl("label", { cls: "eventzoid-date-jump" });
  const caption = label.createSpan();
  setIcon(label.createSpan(), "chevron-down");
  const input = label.createEl("input", { attr: { type: "date", "aria-label": title, min: "0101-01-01", max: "9998-12-31" } });
  input.addEventListener("change", () => {
    if (input.validity.valid && civilDate(input.value)) change(input.value);
  });
  return (key, text) => {
    if (input.value !== key) input.value = key;
    if (caption.textContent !== text) caption.setText(text);
  };
}

function button(parent, label, icon, run) {
  const el = parent.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": label } });
  setIcon(el, icon);
  el.addEventListener("click", () => run(el));
  return el;
}

class MobileAgenda extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.routines = new Map();
    this.pending = new Set();
    this.request = 0;
  }

  getViewType() { return "eventzoid-week"; }
  getDisplayText() { return "Week"; }
  getIcon() { return "calendar-days"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-day-view", "eventzoid-inbox-view", "eventzoid-agenda");
    const toolbar = this.contentEl.createDiv("eventzoid-day-section-toolbar");
    this.plugin.mobileMenu(toolbar, "Week");
    toolbar.createEl("h3", { text: "Week" });
    this.showMonth = dateControl(toolbar, "Jump to date", key => this.jump(key));
    toolbar.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.jump(dateKey(new Date())));
    this.scroller = this.contentEl.createDiv({ cls: "eventzoid-agenda-scroll", attr: { "aria-label": "Week agenda" } });
    this.scroller.addEventListener("scroll", () => this.onScroll(), { passive: true });
    const update = (file, oldPath) => {
      if (this.days?.some(({ key }) => this.plugin.habits.affectsDate(file.path, key)
        || (oldPath && this.plugin.habits.affectsDate(oldPath, key)))) this.loadHabits();
    };
    for (const event of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(event, update));
    const win = this.contentEl.ownerDocument.defaultView;
    this.registerInterval(win.setInterval(() => {
      if (this.habitsAsOf !== dateKey(new Date())) this.loadHabits();
    }, 60000));
    this.observer = new win.ResizeObserver(() => {
      if (this.scroller?.clientHeight && this.deferredAnchor) this.restore(this.deferredAnchor);
    });
    this.observer.observe(this.scroller);
    await this.jump(dateKey(new Date()));
  }

  async onClose() {
    this.request++;
    this.observer?.disconnect();
    this.routineDialog?.close();
    this.scroller = null;
    this.days = null;
  }

  jump(key) {
    this.center = startOfDay(civilDate(key));
    this.render({ key, offset: 0 });
    return this.loadHabits();
  }

  async loadHabits() {
    const request = ++this.request;
    this.habitsAsOf = dateKey(new Date());
    const keys = this.days.map(day => day.key);
    try {
      const entries = await this.plugin.habits.forDates(keys);
      if (request !== this.request) return;
      this.routines = new Map(keys.map((key, index) => [key, entries[index]]));
    } catch (error) {
      if (request !== this.request) return;
      this.routines.clear();
      new Notice(error.message || "Could not load habits.");
    }
    this.render();
  }

  anchor() {
    if (this.deferredAnchor) return this.deferredAnchor;
    if (!this.scroller.clientHeight) return this.lastAnchor;
    const top = this.scroller.scrollTop;
    const day = this.days.findLast(d => d.element.offsetTop <= top + 1) ?? this.days[0];
    return { key: day.key, offset: top - day.element.offsetTop };
  }

  restore(anchor) {
    this.lastAnchor = anchor;
    const day = this.days.find(d => d.key === anchor.key);
    this.showMonth(day.key, month.format(day.date));
    this.deferredAnchor = this.scroller.clientHeight ? null : anchor;
    if (!this.deferredAnchor) this.scroller.scrollTop = day.element.offsetTop + anchor.offset;
  }

  onScroll() {
    if (!this.scroller?.clientHeight || !this.days) return;
    const anchor = this.anchor();
    this.lastAnchor = anchor;
    const index = this.days.findIndex(day => day.key === anchor.key);
    const date = this.days[index].date;
    this.showMonth(anchor.key, month.format(date));
    // Keep five weeks mounted. Prepending earlier dates must not move the
    // date the reader is looking at or leave an ever-growing list in memory.
    if (index < 5 || index >= this.days.length - 5 ||
        (index > radius && this.scroller.scrollHeight - this.scroller.scrollTop - this.scroller.clientHeight < 120)) {
      this.center = date;
      this.render(anchor);
      this.loadHabits();
    }
  }

  schedule() { return agendaDays(this.plugin, this.center, this.routines); }

  render(anchor) {
    if (!this.scroller || !this.center) return;
    anchor ??= this.anchor();
    this.today = dateKey(new Date());
    this.days = this.schedule();
    const fragment = this.scroller.ownerDocument.createDocumentFragment();
    for (const day of this.days) {
      const section = day.element = this.scroller.ownerDocument.createElement("section");
      fragment.append(section);
      section.className = "eventzoid-agenda-day";
      if (day.key === this.today) section.addClass("is-today");
      if (day.date.getDay() === 1) {
        const label = shortDate.formatRange(day.date, addDays(day.date, 6));
        section.createDiv({ cls: "eventzoid-agenda-week", text: label });
      }
      const date = fullDate.format(day.date);
      const rail = section.createDiv("eventzoid-agenda-rail");
      const heading = rail.createEl("button", { cls: "eventzoid-agenda-date", attr: {
        type: "button", "aria-label": "Open Day · " + date,
      } });
      heading.createSpan({ text: day.key === this.today ? "Today" : weekday.format(day.date) });
      heading.createEl("strong", { text: String(day.date.getDate()) });
      heading.addEventListener("click", () => this.plugin.openDay(day.key));
      const list = section.createDiv("eventzoid-agenda-list");
      for (const row of day.rows) this.row(list, day.key, row);
      const add = () => this.plugin.eventEditorFor(this).editEvent(null, "series", {
        start: day.key, end: day.key, allDay: true,
      });
      if (!day.rows.length) section.addClass("is-empty");
      button(day.rows.length ? rail : list, "Add task · " + date, "plus", add);
    }
    this.scroller.replaceChildren(fragment);
    this.restore(anchor);
  }

  row(list, key, { habit, event, title, timing, done }) {
    const item = list.createDiv("eventzoid-agenda-item");
    const id = habit ? key + habit.key : event.noteKey;
    item.toggleClass("is-task-event", Boolean(event));
    if (event?.color) item.style.setProperty("--eventzoid-event-color", event.color);
    item.toggleClass("is-done", done);
    const label = item.createEl("label");
    const check = label.createEl("input", { attr: { type: "checkbox", "aria-label": title + " · " + key + " · " + timing } });
    check.checked = done;
    check.indeterminate = Boolean(event?.taskInProgress);
    check.disabled = this.pending.has(id);
    check.addEventListener("change", async () => {
      check.disabled = true;
      this.pending.add(id);
      try {
        if (habit) {
          await this.plugin.habits.setChecked(key, habit, check.checked ? new Date().toISOString() : null);
          if (this.scroller) await this.loadHabits();
        } else await this.plugin.setTaskChecked(event.shadowId, check.checked, event.occurrence);
      } catch (error) {
        new Notice(error.message || "Could not save this change.");
      } finally {
        this.pending.delete(id);
        this.render();
      }
    });
    const body = habit ? label.createSpan() : item.createEl("button", { attr: { type: "button" } });
    body.addClass("eventzoid-agenda-body");
    body.createSpan({ text: title });
    body.createEl("small", { text: timing + " · " + (habit ? "Habit" : event.calendar) });
    if (event) {
      body.addEventListener("click", () => this.plugin.eventEditorFor(this).chooseScope(event, "edit"));
      button(item, "Actions for " + title, "ellipsis", el => taskMenu(this, event, key, el));
    }
  }
}

function taskMenu(owner, event, day, trigger, addSubtask) {
  const { plugin } = owner;
  const menu = new Menu();
  const add = (title, icon, run) => menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(async () => {
    try { await run(); }
    catch (error) { new Notice(error.message || "Could not perform this task action."); }
  }));
  if (plugin.canReschedule(event)) {
    add("Reschedule", "calendar-clock", () => plugin.openRescheduleDialog(owner.contentEl, event, event, { initiator: trigger }));
  }
  if (addSubtask) add("Add sub-task", "list-plus", addSubtask);
  if (!event.series) add("Organize task", "list-tree", () => organizeTask(owner, event));
  const open = file => plugin.app.workspace.getLeaf("tab").openFile(file);
  const date = event.relatedDay ?? day ?? dateKey(new Date());
  for (const [key, type] of [[event.noteKey, event.series ? "This occurrence" : "Event"], [event.seriesNoteKey, "Series"]]) {
    if (!key) continue;
    const prefix = type === "Series" ? "Series · " : "";
    for (const file of plugin.notesFor(date, key)) add(prefix + file.basename, "file-text", () => open(file));
    add(prefix + "New note", "file-plus", async () => open(await plugin.createDatedNote(date, key, type)));
  }
  add("Open task source", "file-text", () => plugin.openTaskSource(event.shadowId));
  const rect = trigger.getBoundingClientRect();
  menu.showAtPosition({ x: rect.left, y: rect.bottom });
}

function organizeTask(owner, event) {
  const { plugin } = owner;
  const store = plugin.taskStore;
  const id = event.shadowId;
  const entry = store.entries.get(id);
  if (!entry || !plugin.isTaskCalendarVisible(entry.calendar)) return;
  const dialog = dialogs.create(owner.contentEl, "Organize task");
  const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
  form.createEl("p", { text: event.taskLabel || event.title });
  const position = form.createEl("label", { text: "Move in " + entry.calendar.name }).createEl("select");
  for (const [value, text] of [["inside", "Under"], ["before", "Before"], ["after", "After"], ["root", "Top level, at the end"]]) {
    position.createEl("option", { text, attr: { value } });
  }
  const label = form.createEl("label", { text: "Relative to" });
  const anchor = label.createEl("select");
  const subtree = new Set([id]);
  for (const [target, candidate] of store.entries) {
    if (candidate.calendar.id !== entry.calendar.id || target === id) continue;
    if (subtree.has(candidate.parentId)) { subtree.add(target); continue; }
    if (candidate.record?.repeat && candidate.record.repeat.type !== "none") continue;
    anchor.createEl("option", { text: candidate.editableRecord.title, attr: { value: target } });
  }
  if (!anchor.options.length) position.value = "root";
  const update = () => { label.hidden = position.value === "root"; };
  position.addEventListener("change", update);
  update();
  const error = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
  const save = dialogs.submit(form, dialog, "Move task");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      const root = position.value === "root";
      if (!root && !anchor.value) throw new Error("Choose another task.");
      await plugin.moveTask(id, root ? null : anchor.value, root ? "after" : position.value);
      dialog.close();
    } catch (reason) {
      error.setText(reason.message);
      save.disabled = false;
    }
  });
  dialog.showModal();
}

module.exports = { MobileAgenda, dateControl, taskMenu };

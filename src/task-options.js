// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { dateKey, civilDate, addDays, mondayOf, weekendDate, minutesOfDay } = calendar;
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function button(parent, label, action, icon) {
  const item = parent.createEl("button", { attr: { type: "button" } });
  if (icon) setIcon(item.createSpan(), icon);
  item.createSpan({ text: label });
  item.addEventListener("click", action);
  return item;
}

function calendarLabel(item, option) {
  item.empty();
  if (option) item.createSpan("eventzoid-calendar-dot").style.setProperty("--dot-color", option.color);
  item.createSpan({ text: option?.name ?? "No calendar" });
}

class TaskOptions {
  constructor(composer) {
    this.composer = composer;
    this.plugin = composer.plugin;
    this.tags = [];
    this.bar = composer.form.createDiv("eventzoid-task-tools");
    this.panel = composer.form.createDiv("eventzoid-task-options");
    this.panel.id = "task-options-" + randomUUID();
    this.panel.hidden = true;
    this.tools = {};
    for (const [key, label, icon] of [
      ["schedule", "Schedule", "calendar-days"], ["tags", "Tags", "tag"], ["repeat", "Repeat", "repeat"],
      ["project", "Project", "folder-kanban"], ["contact", "Contact", "contact"], ["calendar", "Task calendar"],
    ]) {
      const tool = button(this.bar, label, () => this.open(this.active === key ? null : key), icon);
      tool.title = label;
      tool.setAttribute("aria-controls", this.panel.id);
      tool.setAttribute("aria-expanded", "false");
      tool.dataset.tool = key;
      this.tools[key] = tool;
    }
    composer.form.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.active && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        if (pickers.dismissPicker(this.panel.ownerDocument)) return;
        this.open(null);
      }
    }, true);
  }

  get date() { return this.composer.quick?.date ?? this.baseDate; }

  get baseDate() {
    return this.chosenDate === undefined ? this.composer.day ?? null : this.chosenDate;
  }

  resolveCalendar(project) {
    const calendars = this.plugin.taskStore.calendars;
    const find = id => id && calendars.find(item => item.id === id);
    // Positioned drafts stay in the anchor's file. Neither a project nor a
    // one-off override should replace the list's usual calendar.
    const inherited = this.composer.anchor?.event.taskCalendarId;
    if (inherited) return inherited;
    const preferred = find(this.chosenCalendarId) || find(project?.calendarId) || find(this.composer.calendarId);
    if (preferred) return preferred.id;
    const visible = calendars.filter(item => this.plugin.isTaskCalendarVisible(item));
    const fallback = visible.find(item => !item.isPrivate) ?? visible[0] ?? calendars.find(item => !item.isPrivate) ?? calendars[0];
    this.composer.calendarId = fallback?.id;
    return fallback?.id;
  }

  refresh() {
    const { anchor, saving } = this.composer;
    const scope = this.composer.list.projectId;
    this.tools.project.hidden = !this.plugin.projects;
    const project = this.plugin.projects?.active.find(p => p.id === (scope ?? this.projectId));
    if (!project) this.projectId = undefined;
    this.tools.project.disabled = Boolean(saving || scope);
    this.tools.project.lastElementChild.setText(project?.title ?? "Project");
    this.tools.project.title = project ? "Project · " + project.title : "Project";
    if (this.active === "project" && this.projectSnapshot !== this.plugin.savedProjects) this.open("project", false);
    const contactScope = this.composer.list.contactId;
    const contact = this.plugin.contacts?.find(contactScope ?? this.composer.quick?.contact?.id ?? this.contactId);
    if (!contact) this.contactId = undefined;
    const tool = this.tools.contact;
    tool.hidden = !this.plugin.savedContacts?.length;
    tool.disabled = Boolean(saving || contactScope);
    const kind = contact && this.plugin.contacts.kindOf(contact);
    tool.title = contact ? kind.label + " · " + contact.title : "Contact";
    tool.lastElementChild.setText(contact?.title ?? "Contact");
    const icon = kind?.icon ?? "contact";
    if (tool.dataset.icon !== icon) {
      setIcon(tool.children[0], icon);
      tool.dataset.icon = icon;
    }
    if (this.active === "contact" && this.contactSnapshot !== this.plugin.savedContacts) this.open(tool.hidden ? null : "contact", false);
    this.tools.repeat.hidden = Boolean(this.composer.parentId);
    this.tools.repeat.disabled = Boolean(saving);
    this.tools.repeat.lastElementChild.setText(this.repeat?.type === "daily" ? "Daily" : this.repeat ? "Weekly" : "Repeat");
    this.calendarId = this.resolveCalendar(project);
    const current = this.plugin.taskStore.calendars.find(({ id }) => id === this.calendarId);
    calendarLabel(this.tools.calendar, current);
    if (this.plugin.mobile && current && !this.plugin.isTaskCalendarVisible(current)) {
      this.tools.calendar.lastElementChild.setText(current.name + " (hidden)");
    }
    this.tools.calendar.title = (anchor ? "Inherited calendar" : "Task calendar") + (current ? " · " + current.name : "");
    this.tools.calendar.disabled = Boolean(saving || anchor || !current);
    this.tools.tags.disabled = this.tools.schedule.disabled = Boolean(saving);
    const today = new Date();
    const label = !this.date ? "Schedule" : this.date === dateKey(today) ? "Today"
      : this.date === dateKey(addDays(today, 1)) ? "Tomorrow" : shortDate.format(civilDate(this.date));
    this.tools.schedule.lastElementChild.setText(label);
    this.tools.tags.lastElementChild.setText(!this.tags.length ? "Tags"
      : "#" + this.tags[0] + (this.tags.length > 1 ? " +" + (this.tags.length - 1) : ""));
    if (this.active === "calendar") this.open(this.tools.calendar.disabled ? null : "calendar", false);
    if (this.active === "schedule" && (this.weekend !== this.plugin.schedule.weekendDay || this.shownDate !== this.date)) {
      this.open("schedule", false);
    }
  }

  open(key, focus = true) {
    this.composer.quick?.commit(key);
    this.active = key;
    this.refreshMatches = null;
    this.panel.empty();
    this.panel.hidden = !key;
    for (const [name, tool] of Object.entries(this.tools)) tool.setAttribute("aria-expanded", String(key === name));
    if (key === "schedule") this.schedule();
    if (key === "repeat") this.renderRepeat();
    if (key === "calendar") {
      const choices = this.panel.createDiv("eventzoid-calendar-options");
      for (const option of this.plugin.taskStore.calendars) {
        const item = button(choices, "", () => {
          this.chosenCalendarId = option.id;
          const project = this.plugin.projects?.find(this.composer.list.projectId ?? this.projectId);
          if (!project?.calendarId) this.composer.calendarId = option.id;
          this.open(null);
          this.refresh();
        });
        calendarLabel(item, option);
        const selected = this.calendarId === option.id;
        item.setAttribute("aria-pressed", String(selected));
        if (selected) setIcon(item.createSpan(), "check");
      }
    }
    if (key === "project" || key === "contact") {
      const contacts = key === "contact";
      const field = contacts ? "contactId" : "projectId";
      if (contacts) this.contactSnapshot = this.plugin.savedContacts;
      else this.projectSnapshot = this.plugin.savedProjects;
      const choices = this.panel.createDiv("eventzoid-calendar-options");
      const active = contacts ? this.plugin.contacts.sorted : this.plugin.projects.active;
      for (const record of [null, ...active]) {
        const kind = contacts && record && this.plugin.contacts.kindOf(record);
        const item = button(choices, record?.title ?? "No " + key, () => {
          this[field] = record?.id;
          this.open(null);
          this.refresh();
          this.composer.updateControls();
        }, kind?.icon);
        if (kind) item.title = kind.label + " · " + record.title;
        const selected = this[field] === record?.id;
        item.setAttribute("aria-pressed", String(selected));
        if (selected) setIcon(item.createSpan(), "check");
      }
      if (!contacts && !active.length) button(choices, "Open Projects", () => this.plugin.projects.open(), "folder-kanban");
    }
    if (key === "tags") this.tagInput();
    if (focus && !key) this.composer.input.focus({ preventScroll: true });
    if (focus && key) this.panel.scrollIntoView({ block: "nearest" });
  }

  resetTiming() {
    this.repeat = null;
    this.startTime = this.endTime = "";
  }

  taskTiming() {
    const day = this.date;
    const { startTime, endTime } = this.composer.quick?.time ?? this;
    if (!day || (!startTime && !endTime)) return { start: day, end: day, allDay: Boolean(day) };
    if (!startTime || !endTime || startTime >= endTime) {
      throw new Error("Choose a start time and a later end time.");
    }
    return { start: day + "T" + startTime, end: day + "T" + endTime, allDay: false };
  }

  renderRepeat() {
    const area = this.panel.createDiv("eventzoid-inline-routine");
    const choices = area.createDiv("eventzoid-calendar-options");
    for (const [type, label] of [["none", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]]) {
      const item = button(choices, label, () => {
        const first = civilDate(this.date) ?? new Date();
        if (type !== "none" && !this.date) this.chosenDate = dateKey(first);
        this.repeat = type === "none" ? null : { type, weekdays: [first.getDay()], until: this.repeat?.until ?? "" };
        this.refresh();
        this.composer.updateControls();
        this.open("repeat", false);
      });
      item.setAttribute("aria-pressed", String((this.repeat?.type ?? "none") === type));
    }
    if (this.repeat?.type === "weekly") {
      const days = hours.routineWeekdayInputs(area, this.repeat.weekdays.map(day => (day + 6) % 7));
      for (const input of days) input.addEventListener("change", () => {
        this.repeat.weekdays = days.flatMap((el, i) => el.checked ? [(i + 1) % 7] : []);
      });
    }
    if (this.repeat) {
      const field = area.createEl("label", { text: "Repeat until" });
      const until = field.createEl("input", { attr: { type: "date", "aria-label": "Repeat until" } });
      until.value = this.repeat.until;
      until.addEventListener("input", () => { this.repeat.until = until.value; });
    }
  }

  schedule() {
    const today = new Date();
    this.weekend = this.plugin.schedule.weekendDay;
    this.shownDate = this.date;
    const select = (day) => {
      this.chosenDate = day;
      if (!day) this.startTime = this.endTime = "";
      this.open(null);
      this.refresh();
    };
    const grid = this.panel.createDiv("eventzoid-task-schedule");
    const presets = grid.createDiv("eventzoid-task-presets");
    const choices = presets.createDiv("eventzoid-task-shortcuts");
    const shortcuts = new Map();
    for (const [text, icon, date] of [
      ["Today", "calendar-days", today], ["Tomorrow", "sun", addDays(today, 1)],
      ["Weekend", "sofa", weekendDate(today, this.weekend)], ["Next week", "arrow-right", addDays(mondayOf(today), 7)],
      ["No date", "calendar-off", null],
    ]) {
      const key = date && dateKey(date);
      const item = button(choices, text, () => select(key), icon);
      if (date) item.createEl("small", { text: shortDate.format(date) });
      item.setAttribute("aria-pressed", String(this.date === key));
      shortcuts.set(key, item);
    }
    const times = presets.createDiv("eventzoid-quick-times");
    const month = grid.createDiv("eventzoid-inline-month");
    const renderMonth = () => {
      month.empty();
      pickers.renderDatePicker(month, { value: this.date ?? "" }, select, { shortcuts: false });
    };
    renderMonth();
    for (const [key, title] of [["startTime", "Start"], ["endTime", "End"]]) {
      const input = pickers.createPickerField(times, {
        type: "time", label: title, value: this[key], attr: { "aria-label": title + " time" },
        durationFor: key === "endTime" ? time => minutesOfDay(time) - minutesOfDay(this.startTime) : undefined,
      });
      input.addEventListener("input", () => {
        this[key] = input.value;
        if (!this.date && input.value) {
          // Update the date without replacing the time field while typing.
          this.shownDate = this.chosenDate = dateKey(today);
          for (const [day, shortcut] of shortcuts) shortcut.setAttribute("aria-pressed", String(day === this.date));
          renderMonth();
          this.refresh();
        }
      });
    }
  }

  tagInput() {
    const field = this.panel.createDiv("eventzoid-tag-field");
    const change = (tag) => {
      this.tags = this.tags.includes(tag) ? this.tags.filter((t) => t !== tag) : [...this.tags, tag];
      this.refresh();
      this.open("tags");
    };
    for (const tag of this.tags) {
      const token = button(field, "#" + tag, () => change(tag));
      token.addClass("eventzoid-tag-token");
      token.setAttribute("aria-label", "Remove #" + tag);
      setIcon(token.createSpan(), "x");
    }
    const search = field.createEl("label");
    setIcon(search.createSpan(), "search");
    const id = this.panel.id + "-tags";
    const input = search.createEl("input", { attr: {
      type: "text", role: "combobox", "aria-label": "Find or create a tag", placeholder: "Find a tag…",
      "aria-controls": id, "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false",
    } });
    const results = field.createDiv({ attr: { role: "listbox", id, "aria-label": "Matching tags" } });
    let items = [], index = 0;
    const highlight = (next) => {
      index = next;
      items.forEach((item, i) => item.setAttribute("aria-selected", String(i === index)));
      if (items.length) input.setAttribute("aria-activedescendant", items[index].id);
      else input.removeAttribute("aria-activedescendant");
    };
    let names;
    const render = () => {
      results.empty();
      const { matches, create, hint } = taskCalendars.tagChoices(input.value, names, this.tags);
      if (hint) results.createSpan({ text: hint });
      items = matches.slice(0, 8).map((tag, i) => {
        const item = button(results, create ? "Enter for new tag" : "#" + tag, () => change(tag), create ? "plus" : null);
        item.id = id + "-" + i;
        item.tabIndex = -1;
        item.setAttribute("role", "option");
        if (create) item.addClass("eventzoid-tag-create");
        else setIcon(item.createSpan(), "corner-down-left");
        return item;
      });
      input.setAttribute("aria-expanded", String(Boolean(items.length)));
      highlight(0);
    };
    input.addEventListener("input", render);
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        items[index]?.click();
      } else if (event.key === "Backspace" && !input.value && this.tags.length) {
        event.preventDefault();
        change(this.tags.at(-1));
      } else if (items.length && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey
        && (["ArrowUp", "ArrowDown"].includes(event.key)
          || (event.key === "ArrowRight" && input.selectionStart === input.value.length)
          || (event.key === "ArrowLeft" && input.selectionEnd === 0))) {
        event.preventDefault();
        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        highlight((index + step + items.length) % items.length);
      }
    });
    this.refreshMatches = () => {
      names = this.plugin.taskTagNames({ includeCompleted: true });
      render();
    };
    this.refreshMatches();
    input.focus({ preventScroll: true });
  }
}

module.exports = { TaskOptions };

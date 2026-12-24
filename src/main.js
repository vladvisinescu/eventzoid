// SPDX-License-Identifier: MPL-2.0
const { ItemView, MarkdownView, Menu, Plugin, Platform, Notice, TFile, sanitizeHTMLToDom, setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;

const {
  DAYS, MINUTES_PER_DAY, readSchedule, visibleTimeRange, minutesOfDay, addDays, mondayOf, sameDay, dateKey,
  startOfDay, clockMinutes, clock, timeLabel, isoWeek, civilDate, dateAndTime, spanForDay, placeTimed, placeWeekEvents,
  readShadowFields, readRepeat, shadowRecord, shadowFields, visibleShadows, latestOverdueTask, googleCalendarDisplay, googleEventResource, normalizeGoogleEvent,
  moveEventToDay, googleEventTimes, resizeTimedEvent, shiftShadowSeries, googleSeriesRule, civilIndex,
} = calendar;
const {
  GoogleCalendar, googleCalendarVisible, googleCalendarWritable, parseGoogleClient, openBrowser, GOOGLE_SETUP_URL, CALENDAR_API_SETUP,
} = google ?? {};
const { ScratchView, SCRATCH_VIEW_TYPE, SCRATCH_FOLDER } = scratch ?? {};
const { Weather, readWeatherLocation, WEATHER_SOURCE } = weather ?? {};
const { DayView, DAY_VIEW_TYPE, TYPE_PROPERTY } = day;
const { InboxView, INBOX_VIEW_TYPE } = inbox;
const { dropdown, renderHoursSettings } = hours;
const { createPickerField } = pickers;
const { RoutineStore, routineMinute, windowHours } = habits;
const { ASSIST_FIELDS, LlamaClient, readAssistSettings, readWeekNotes } = assist ?? {};

const VIEW_TYPE = "eventzoid-week";
const LEGACY_NOTES_VIEW_TYPE = "eventzoid-day-notes";
const NOTE_FOLDER = "EventZoid Notes";
const DATE_PROPERTY = "eventzoid-date";
const EVENT_PROPERTY = "eventzoid-event";
const WEEK_HABIT_PLACEMENTS = [["header", "Day header"], ["inline", "Inline in calendar"], ["hidden", "Hidden"]];
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const eventTabDateFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const fullDayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long" });
const assistDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const displayZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function eventWhen(event) {
  const dates = dateFormat.formatRange(new Date(event.startMs), new Date(event.endMs - 1));
  return dates + (event.allDay ? " · All-day" : " · " + clock(event.startMs) + "–" + clock(event.endMs));
}

function eventField(fields, label, cls) {
  fields.createEl("dt", { text: label });
  return fields.createEl("dd", { cls });
}

function renderEventDetails(parent, event, renderDescription) {
  const fields = parent.createEl("dl", { cls: "eventzoid-event-fields" });
  if (event.calendar?.trim()) {
    const meta = eventField(fields, "Calendar", "eventzoid-event-meta");
    meta.createSpan("eventzoid-source-dot");
    meta.createSpan({ text: event.calendar });
  }
  eventField(fields, "When").setText(event.taskUnscheduled ? "Unscheduled" : eventWhen(event));
  const status = event.taskCancelled ? "Cancelled" : event.taskDone ? "Completed" : event.taskInProgress ? "In progress" : null;
  if (status) eventField(fields, "Status").setText(status);
  if (event.location?.trim()) eventField(fields, "Location").setText(event.location.trim());
  if (renderDescription) {
    renderDescription(fields);
  } else if (event.description?.trim() && event.taskCalendarId) {
    eventField(fields, "Description", "eventzoid-description").setText(event.description);
  } else if (event.description?.trim()) {
    const fragment = sanitizeHTMLToDom(event.description.replace(/<br\s*\/?\s*>|<\/(?:p|div)>/gi, "\n"));
    for (const el of fragment.querySelectorAll("script,style")) el.remove();
    const text = fragment.textContent.trim();
    if (text) eventField(fields, "Description", "eventzoid-description").setText(text);
  }
  return fields;
}

function inputField(parent, labelText, type, value) {
  const label = parent.createEl("label");
  label.createSpan({ text: labelText });
  const field = label.createEl("input", { attr: { type } });
  field.value = value;
  return field;
}

class EventZoidView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.calendarDay = new Date();
    this.week = mondayOf(this.calendarDay); // First visible date, including the optional context day.
    this.fiveDay = false;
    this.showYesterday = false;
    this.browseFrom = null;
    this.events = [];
    this.timedEventCards = new Map();
    this.weekRoutines = [];
    this.routineLoadId = 0;
    this.googleGroups = [];
    this.googleCalendars = null;
    this.forecast = new Map();
    this.fetchId = 0;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() {
    const date = eventTabDateFormat.formatToParts(this.calendarDay ?? new Date())
      .filter(({ type }) => type !== "literal").map(({ value }) => value).join(" ");
    return "Events: " + date;
  }
  getIcon() { return "calendar-days"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid");
    const calendarPane = this.contentEl.createDiv("eventzoid-calendar-pane");
    const toolbar = calendarPane.createDiv("eventzoid-toolbar");
    const period = toolbar.createDiv("eventzoid-period");
    const headingId = "eventzoid-week-heading-" + randomUUID();
    this.heading = period.createEl("h2", { attr: { id: headingId, "aria-live": "polite" } });
    this.weekLabel = period.createSpan("eventzoid-week-number");
    const controls = toolbar.createDiv("eventzoid-controls");
    this.previous = this.iconButton(controls, "Previous week", "chevron-left", () => this.page(-1));
    controls.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.navigate(new Date(), { browseFrom: null }));
    this.next = this.iconButton(controls, "Next week", "chevron-right", () => this.page(1));
    this.modeToggle = controls.createEl("button", { text: "5 days", attr: {
      type: "button", "aria-label": "5 day view", title: "5 day view", "aria-pressed": "false",
    } });
    this.modeToggle.addEventListener("click", () => this.navigate(this.fiveDay ? this.anchor : new Date(),
      { fiveDay: !this.fiveDay, browseFrom: null }));
    this.yesterdayToggle = controls.createEl("button", { text: "Yesterday", attr: {
      type: "button", "aria-label": "Show yesterday", title: "Show yesterday", "aria-pressed": "false",
    } });
    this.yesterdayToggle.addEventListener("click", () => this.navigate(this.anchor, { showYesterday: !this.showYesterday }));

    const actions = toolbar.createDiv("eventzoid-controls eventzoid-actions");
    const addEvent = actions.createEl("button", {
      cls: "eventzoid-icon-button eventzoid-add-event", attr: { type: "button", "aria-haspopup": "dialog" },
    });
    setIcon(addEvent.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    addEvent.createSpan({ text: "Add event" });
    addEvent.addEventListener("click", () => this.openAddEvent());
    const calendars = this.iconButton(actions, "Calendars", "list-filter", () => this.openCalendars());
    calendars.createSpan({ cls: "eventzoid-calendars-label", text: "Calendars" });
    this.accountButton = this.iconButton(actions, "Google Calendar", "cloud", () => this.openAccount());
    this.searchButton = this.iconButton(actions, "Find an event this week", "search", () => this.openSearch());
    this.addAssist(actions);
    this.privateCalendarsButton = this.iconButton(actions, "Show private calendars", "eye-off", () => {
      this.plugin.showPrivateTaskCalendars = !this.plugin.showPrivateTaskCalendars;
      this.plugin.redraw();
    });
    this.iconButton(actions, "Weather location", "cloud-sun", () => this.openWeatherLocation());
    this.iconButton(actions, "Calendar settings", "settings-2", () => this.openSchedule());

    this.scroller = calendarPane.createDiv({
      cls: "eventzoid-scroll",
      attr: {
        tabindex: "0", role: "region", "aria-labelledby": headingId,
        "aria-description": "Calendar time grid. Double-click an empty slot to create a task event. Drag a timed event onto the grid or drag an all-day event from Day to a date heading.",
      },
    });
    const table = this.scroller.createDiv("eventzoid-table");
    const head = table.createDiv("eventzoid-head");
    this.headers = head.createDiv("eventzoid-row eventzoid-header");
    this.headers.createDiv("eventzoid-corner");
    this.loadRow = head.createDiv("eventzoid-row eventzoid-load-row");
    this.loadRow.createSpan({ text: "Planned" });
    this.habitRow = head.createDiv("eventzoid-row eventzoid-week-habits");

    this.body = table.createDiv("eventzoid-row eventzoid-body");
    this.clockLine = this.body.createDiv("eventzoid-clock-line");
    this.times = this.body.createDiv("eventzoid-times");
    this.table = table;
    this.buildColumns();
    this.eventLinks = new eventLinksPrototype.EventLinksPrototype(this.contentEl, this.body);

    this.render();
    this.reloadRoutines();
    this.reloadGoogle();
    this.reloadZoho();
    this.reloadWeather();
    const updateRoutines = (file, oldPath) => {
      const store = this.plugin.habits;
      const affected = this.routineDays().some((day) =>
        store.affectsDate(file.path, day) || (oldPath && store.affectsDate(oldPath, day)));
      if (affected) this.reloadRoutines();
    };
    for (const event of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(event, updateRoutines));
    }
    const win = this.scroller.ownerDocument.defaultView;
    this.gridObserver = new win.ResizeObserver(() => {
      if (this.body.clientHeight !== this.renderedBodyHeight) this.render();
      else this.eventLinks?.draw();
      if (this.assistPopover?.matches(":popover-open")) this.positionAssist();
    });
    this.gridObserver.observe(this.body);
    this.minuteTimer = win.setInterval(() => this.tick(), 30000);
  }

  buildColumns() {
    // Keep the grid body, resize observer and event links alive when the column count changes.
    for (const header of this.dateLabels ?? []) header.remove();
    for (const load of this.loads ?? []) load.remove();
    for (const { column } of this.columns ?? []) column?.remove();
    const dates = this.visibleDates();
    this.table.style.setProperty("--eventzoid-days", String(dates.length));
    this.dateLabels = dates.map((_, index) => {
      const header = this.headers.createDiv("eventzoid-date");
      this.registerRescheduleDrop(header, index, true);
      return header;
    });
    this.loads = dates.map(() => this.loadRow.createSpan());
    this.columns = dates.map((_, index) => {
      const column = this.body.createDiv("eventzoid-day");
      column.createDiv({ cls: "eventzoid-band", attr: { "aria-hidden": "true" } });
      const timed = column.createDiv({
        cls: "eventzoid-timed", attr: { title: "Double-click an empty time to create a task event." },
      });
      this.registerRescheduleDrop(timed, index, false);
      timed.addEventListener("dblclick", (event) => {
        if (event.target !== timed) return;
        const { top, height } = timed.getBoundingClientRect();
        if (!height) return;
        const { from, to } = this.timeRange;
        // A rendered slot boundary can fall up to half a pixel below the reported click.
        const minute = from + (event.clientY - top + 0.5) / height * (to - from);
        const slot = Math.max(from, Math.floor(Math.min(to - 1, minute) / 15) * 15);
        const start = startOfDay(addDays(this.week, index));
        start.setMinutes(slot);
        this.plugin.eventEditorFor(this).editEvent(null, "series", {
          start: dateKey(start) + "T" + clock(start.getTime()),
        });
      });
      const now = column.createDiv({ cls: "eventzoid-now", attr: { "aria-hidden": "true" } });
      return { column, timed, now };
    });
  }

  async onClose() {
    this.clearDropSlotPreview();
    this.scroller?.ownerDocument.defaultView.clearInterval(this.minuteTimer);
    this.gridObserver?.disconnect();
    this.eventLinks?.dispose();
    this.eventLinks = null;
    this.dialog?.close();
    this.assistLoad?.abort();
    this.assistSummary?.abort();
    this.assistPopover?.remove();
    this.fetchId++;
    this.zohoRequest = null;
    this.routineLoadId++;
    this.eventInspector?.dispose();
    this.eventInspector = null;
  }

  iconButton(parent, label, icon, callback) {
    const button = parent.createEl("button", {
      cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(button, icon);
    button.addEventListener("click", callback);
    return button;
  }

  get dayCount() { return this.fiveDay ? (this.showYesterday ? 6 : 5) : 7; }

  get anchor() { return addDays(this.week, this.fiveDay && this.showYesterday ? 1 : 0); }

  visibleDates() {
    return Array.from({ length: this.dayCount }, (_, i) => addDays(this.week, i));
  }

  includesDay(day) {
    const index = civilIndex(day) - civilIndex(this.week);
    return index >= 0 && index < this.dayCount;
  }

  getState() {
    return { ...super.getState(), day: dateKey(this.calendarDay), fiveDay: this.fiveDay,
      showYesterday: this.showYesterday, browseFrom: this.browseFrom };
  }

  async setState(state, result) {
    await super.setState(state, result);
    this.applyRange(state);
  }

  applyRange(state, today = new Date()) {
    const count = this.dayCount;
    this.fiveDay = state.fiveDay === true;
    this.showYesterday = state.showYesterday === true;
    // A null anchor follows the local date, including after restoring a saved workspace.
    const manual = this.fiveDay && civilDate(state.browseFrom);
    this.browseFrom = manual ? dateKey(manual) : null;
    const day = civilDate(state.day) ?? today;
    const first = this.fiveDay ? addDays(manual || today, this.showYesterday ? -1 : 0) : mondayOf(day);
    const changed = count !== this.dayCount || !sameDay(first, this.week);
    this.week = first;
    this.calendarDay = this.includesDay(day) ? day : this.anchor;
    if (!changed || !this.table) return;
    this.eventInspector?.hide(false);
    this.clearDropSlotPreview();
    if (count !== this.dayCount) this.buildColumns();
    this.googleGroups = [];
    this.weekRoutines = [];
    this.zohoEvents = [];
    this.render();
    this.refreshSearchResults?.();
    this.reloadRoutines();
    this.reloadGoogle();
    this.reloadZoho();
    this.reloadWeather();
  }

  async navigate(day, options = {}) {
    const state = this.leaf.getViewState();
    await this.leaf.setViewState({ ...state, state: { ...this.getState(), day: dateKey(day), ...options } });
    this.app.workspace.requestSaveLayout();
  }

  page(direction) {
    if (!this.fiveDay) return this.navigate(addDays(this.calendarDay, direction * 7));
    const day = addDays(this.anchor, direction * 5);
    return this.navigate(day, { browseFrom: dateKey(day) });
  }

  async go(day) {
    if (!day || sameDay(day, this.calendarDay)) return;
    // Opening a date or event in the current range must not move the grid or pause following.
    return this.navigate(day, this.fiveDay && !this.includesDay(day) ? { browseFrom: dateKey(day) } : {});
  }

  tick(today = new Date()) {
    if (this.fiveDay && !this.browseFrom && !sameDay(today, this.anchor)) {
      this.applyRange({ ...this.getState(), day: dateKey(today) }, today);
      this.app.workspace.requestSaveLayout();
    } else this.updateToday(today);
  }

  routineDays() {
    return this.visibleDates().map(dateKey);
  }

  async reloadRoutines() {
    const id = ++this.routineLoadId;
    try {
      const entries = await this.plugin.habits.forDates(this.routineDays());
      if (id !== this.routineLoadId) return;
      this.weekRoutines = entries;
      this.routineReadFailed = false;
      this.render();
    } catch {
      if (id !== this.routineLoadId) return;
      this.weekRoutines = [];
      this.render();
      if (!this.routineReadFailed) new Notice("Could not load EventZoid routines for this week.");
      this.routineReadFailed = true;
    }
  }

  reloadZoho() {
    const start = startOfDay(this.week);
    return this.plugin.loadZoho?.(this, start, addDays(start, this.dayCount), () => {
      this.render();
      this.refreshSearchResults?.();
    });
  }

  async reloadGoogle() {
    const id = ++this.fetchId;
    const google = this.plugin.google;
    const connected = google.connected();
    this.googleLoadError = "";
    this.accountButton.classList.toggle("is-connected", connected);
    this.accountButton.classList.remove("is-error");
    this.accountButton.setAttribute("title", connected ? "Google Calendar" : "Sign in to Google Calendar");
    this.accountButton.removeAttribute("aria-description");
    if (!connected) {
      this.googleGroups = [];
      this.googleCalendars = null;
      this.render();
      this.refreshSearchResults?.();
      return;
    }
    try {
      const first = startOfDay(this.week);
      const after = startOfDay(addDays(this.week, this.dayCount));
      const calendars = await google.listCalendars();
      if (id !== this.fetchId) return;
      this.googleCalendars = calendars;
      const groups = await this.plugin.fetchGoogleGroups(first, after, calendars);
      if (id !== this.fetchId) return;
      this.googleGroups = groups;
      this.render();
      this.eventInspector?.refreshGoogleEvent(groups);
      this.refreshSearchResults?.();
    } catch (error) {
      if (id !== this.fetchId) return;
      this.googleLoadError = error.message || "Google Calendar is temporarily unavailable.";
      this.accountButton.classList.add("is-error");
      this.accountButton.setAttribute("title", this.googleLoadError);
      this.accountButton.setAttribute("aria-description", this.googleLoadError);
    }
  }

  registerRescheduleDrop(element, index, allDay) {
    const proposeDrop = (clientY) => {
      const active = this.plugin.eventDrag;
      if (!active || active.event.allDay !== allDay) return null;
      const { event, day, grabbed } = active;
      const target = addDays(this.week, index);
      let minute;
      let targetDay = target;
      if (!allDay) {
        const { top, height } = element.getBoundingClientRect();
        if (!height || !Number.isFinite(clientY)) return null;
        const { from, to } = this.timeRange;
        const dropMinute = from + (clientY - top) / height * (to - from);
        const newMinute = clockMinutes(new Date(event.startMs)) + dropMinute - grabbed;
        const rounded = Math.round(newMinute / 15) * 15;
        targetDay = addDays(target, Math.floor(rounded / 1440));
        minute = ((rounded % 1440) + 1440) % 1440;
      }
      const next = moveEventToDay(event, day, dateKey(targetDay), minute);
      return { next, dropDay: dateKey(target) };
    };
    element.addEventListener("dragover", (drag) => {
      const proposal = proposeDrop(drag.clientY);
      if (!proposal) return;
      drag.preventDefault();
      if (drag.dataTransfer) drag.dataTransfer.dropEffect = "move";
      if (proposal.next) this.showDropSlotPreview(element, proposal.next);
      else this.clearDropSlotPreview();
    });
    element.addEventListener("dragleave", (drag) => {
      if (!drag.relatedTarget?.nodeType || !element.contains(drag.relatedTarget)) this.clearDropSlotPreview(element);
    });
    element.addEventListener("drop", (drag) => {
      const proposal = proposeDrop(drag.clientY);
      this.clearDropSlotPreview();
      if (!proposal) return;
      drag.preventDefault();
      drag.stopPropagation();
      const { event, initiator } = this.plugin.eventDrag;
      this.plugin.eventDrag = null;
      const { next, dropDay } = proposal;
      if (!next) {
        new Notice("That local time isn't available. Choose a different time.");
        return;
      }
      if (next.startMs === event.startMs && next.endMs === event.endMs) return;
      this.plugin.openRescheduleDialog(this.contentEl, event, next, {
        position: { x: drag.clientX, y: drag.clientY }, dropDay, initiator,
      });
    });
  }

  showDropSlotPreview(target, next) {
    const previous = this.dropSlotPreview;
    const { startMs, endMs } = next;
    if (previous?.target === target && previous.startMs === startMs && previous.endMs === endMs) return;
    this.clearDropSlotPreview();
    const nodes = [];
    target.classList.add("is-eventzoid-drop-target");
    if (next.allDay) {
      nodes.push(target.createSpan({ cls: "eventzoid-pending-day", text: next.title, attr: { "aria-hidden": "true" } }));
    } else {
      const { from, to } = this.timeRange;
      const duration = to - from;
      const label = clock(startMs) + "–" + clock(endMs);
      for (const [index, { timed }] of this.columns.entries()) {
        const span = spanForDay(next, addDays(this.week, index), this.timeRange);
        if (!span) continue;
        const slot = timed.createDiv({ cls: "eventzoid-drop-slot", attr: { "aria-hidden": "true" } });
        slot.style.top = ((span.start - from) * 100 / duration) + "%";
        slot.style.height = ((span.end - span.start) * 100 / duration) + "%";
        slot.createSpan({ text: label });
        nodes.push(slot);
      }
    }
    this.dropSlotPreview = { target, startMs, endMs, nodes };
  }

  clearDropSlotPreview(target = this.dropSlotPreview?.target) {
    const preview = this.dropSlotPreview;
    if (!preview || preview.target !== target) return;
    preview.target.classList.remove("is-eventzoid-drop-target");
    for (const node of preview.nodes) node.remove();
    this.dropSlotPreview = null;
  }

  updateSchedule() {
    const range = visibleTimeRange(this.plugin.schedule);
    const { from, to } = range;
    const duration = to - from;
    if (this.timeRange?.from !== from || this.timeRange.to !== to) {
      const firstHour = Math.floor(from / 60) * 60 + 60;
      const ticks = [from];
      for (let tick = firstHour; tick < to; tick += 60) ticks.push(tick);
      this.times.empty();
      this.times.style.gridTemplateRows = ticks.map((tick, index) =>
        "minmax(0, " + ((ticks[index + 1] ?? to) - tick) + "fr)").join(" ");
      for (const tick of ticks) this.times.createDiv({ cls: "eventzoid-hour", text: timeLabel(tick) });
      this.body.style.setProperty("--eventzoid-hour-height", (60 * 100 / duration) + "%");
      this.body.style.setProperty("--eventzoid-hour-offset", ((firstHour - from) % 60 * 100 / duration) + "%");
      this.timeRange = range;
    }

    const { start, end, days } = this.plugin.schedule;
    const shadeFrom = Math.min(to, Math.max(from, minutesOfDay(start)));
    const shadeTo = Math.min(to, minutesOfDay(end, true));
    this.body.style.setProperty("--eventzoid-start", ((shadeFrom - from) * 100 / duration) + "%");
    this.body.style.setProperty("--eventzoid-duration", (Math.max(0, shadeTo - shadeFrom) * 100 / duration) + "%");
    for (const [index, { column }] of this.columns.entries()) column.toggleClass("is-workday",
      days.includes((addDays(this.week, index).getDay() + 6) % 7));
  }

  updateToday(today = new Date()) {
    const time = today.getTime();
    const dimPast = this.plugin.dimPastWeekEvents === true;
    for (const [card, endMs] of this.timedEventCards) card.toggleClass("is-past", dimPast && endMs <= time);
    const { from, to } = this.timeRange;
    const minute = clockMinutes(today);
    const inRange = minute >= from && minute < to;
    if (this.clockLine) {
      this.clockLine.hidden = !inRange || !this.includesDay(today);
      this.clockLine.style.top = "calc(9px + (100% - 9px) * " + ((minute - from) / (to - from)) + ")";
      this.clockLine.setText(clock(time));
    }
    for (const [index, { column, now }] of this.columns.entries()) {
      const isToday = sameDay(addDays(this.week, index), today);
      const header = this.dateLabels[index];
      header.toggleClass("is-today", isToday);
      column.toggleClass("is-today", isToday);
      if (isToday) header.setAttribute("aria-current", "date");
      else header.removeAttribute("aria-current");
      now.hidden = !isToday || !inRange;
      if (!now.hidden) now.style.top = ((minute - from) * 100 / (to - from)) + "%";
    }
  }

  updateDayHighlights(openDays = this.plugin.openDayDates()) {
    for (const [index, header] of this.dateLabels.entries()) {
      const openInDay = openDays.has(dateKey(addDays(this.week, index)));
      header.toggleClass("is-open-in-day", openInDay);
      const button = header.querySelector(".eventzoid-date-number");
      if (openInDay) button?.setAttribute("aria-description", "Open in the Day dashboard");
      else button?.removeAttribute("aria-description");
    }
  }

  render() {
    this.clearDropSlotPreview();
    this.eventLinks?.resetCards();
    this.timedEventCards.clear();
    const showPrivate = String(Boolean(this.plugin.showPrivateTaskCalendars));
    if (this.privateCalendarsButton?.getAttribute("aria-pressed") !== showPrivate) {
      this.privateCalendarsButton?.setAttribute("aria-pressed", showPrivate);
      if (this.privateCalendarsButton) setIcon(this.privateCalendarsButton, showPrivate === "true" ? "eye" : "eye-off");
    }
    const dates = this.visibleDates();
    const first = dates[0];
    const last = dates.at(-1);
    const period = first.getMonth() === last.getMonth()
      ? monthFormat.format(first) + " " + first.getFullYear()
      : dateFormat.formatRange(first, last) + " " + last.getFullYear();
    const range = first.getFullYear() === last.getFullYear() ? dateFormat : assistDateFormat;
    this.heading.setText(this.fiveDay ? range.formatRange(first, last) : period);
    this.weekLabel.setText(this.fiveDay ? "" : "Week " + isoWeek(first));
    this.modeToggle.setAttribute("aria-pressed", String(this.fiveDay));
    this.yesterdayToggle.hidden = !this.fiveDay;
    this.yesterdayToggle.setAttribute("aria-pressed", String(this.showYesterday));
    for (const [button, label] of [[this.previous, "Previous"], [this.next, "Next"]]) {
      button.title = label + (this.fiveDay ? " five days" : " week");
      button.setAttribute("aria-label", button.title);
    }
    this.searchButton.title = this.fiveDay ? "Find an event in view" : "Find an event this week";
    this.searchButton.setAttribute("aria-label", this.searchButton.title);
    this.summaryButton.setText(this.fiveDay ? "Sum range" : "Sum week");

    const days = dates.map(dateKey);
    const start = startOfDay(first).getTime();
    const end = startOfDay(addDays(last, 1)).getTime();
    const googleEvents = this.plugin.visibleGoogleEvents(this.googleGroups);
    this.events = this.plugin.previewEvents([...googleEvents, ...(this.zohoEvents ?? []), ...this.plugin.visibleLocalEvents(first, addDays(last, 1))], false)
      .filter((event) => event.startMs < end && event.endMs > start)
      .sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
    this.renderHabitRow();

    this.updateSchedule();
    const { from, to } = this.timeRange;
    const duration = to - from;
    this.renderedBodyHeight = this.body.clientHeight;
    const minuteHeight = this.columns[0].column.clientHeight / duration;
    const inlineHabits = this.plugin.weekHabitPlacement === "inline";
    for (const [index, { timed }] of this.columns.entries()) {
      const date = dates[index];
      const header = this.dateLabels[index];
      header.empty();
      header.createSpan({ cls: "eventzoid-weekday", text: weekdayFormat.format(date) });
      const dayButton = header.createEl("button", {
        cls: "eventzoid-date-number", text: String(date.getDate()), attr: {
          type: "button", "aria-label": "Open day dashboard for " + fullDayFormat.format(date),
        },
      });
      dayButton.addEventListener("click", () => {
        this.go(date).then(() => this.plugin.openDay(days[index], this.leaf))
          .catch(() => new Notice("Could not open the day dashboard."));
      });
      const forecast = this.forecast.get(days[index]);
      if (forecast) this.renderWeatherButton(header, date, forecast);
      const pending = this.plugin.reschedulePreview;
      if (pending?.next.allDay && pending.dropDay === days[index]) {
        header.createSpan({ cls: "eventzoid-pending-day", text: pending.next.title, attr: { "aria-hidden": "true" } });
      }
      timed.empty();
      const spans = this.events.filter((event) => !event.allDay)
        .map((event) => spanForDay(event, date, this.timeRange)).filter(Boolean);
      const load = overview.schedule(this.events, date);
      this.loads[index].setText(load.minutes ? overview.duration(load.minutes) : "");
      this.loads[index].title = load.gaps.map(gap => clock(gap.start) + "–" + clock(gap.end) + " · " +
        overview.duration(gap.minutes) + " free").join("\n");
      const eventLayer = timed.createDiv("eventzoid-timed-events");
      for (const { event, start, end, lane, lanes, left, width, labelOverlapped } of placeWeekEvents(spans, minuteHeight)) {
        let card = this.plugin.eventCard(eventLayer, event, days[index], (click) => this.openEventSidebar(event, days[index], click.currentTarget),
          (end - start) * minuteHeight, { start, end, minuteHeight, from, to, parent: this.contentEl });
        if (!event.isReschedulePreview) this.timedEventCards.set(card.querySelector(".eventzoid-event") ?? card, event.endMs);
        if (this.eventLinks) card = this.eventLinks.addCard(event, days[index], card);
        card.style.top = ((start - from) * 100 / duration) + "%";
        card.style.height = ((end - start) * 100 / duration) + "%";
        card.style.left = `calc(${left}% + 3px)`;
        card.style.width = `calc(${width}% - 6px)`;
        card.style.setProperty("--eventzoid-event-lane", lane);
        card.style.setProperty("--eventzoid-event-lanes", lanes);
        card.toggleClass("has-overlapping-label", labelOverlapped);
      }
      const habitSpans = inlineHabits ? this.renderInlineHabits(timed, this.weekRoutines[index] ?? [], spans, minuteHeight) : [];
      for (const gap of load.gaps) {
        const start = clockMinutes(new Date(gap.start)), end = clockMinutes(new Date(gap.end));
        if (start < from || end > to || (end - start) * minuteHeight < 23) continue;
        const center = (start + end) / 2 - from;
        const y = center * minuteHeight;
        if (habitSpans.some(span => span.start < y + 11 && span.end > y - 11)) continue;
        const label = timed.createDiv({ cls: "eventzoid-free-gap", text: overview.duration(gap.minutes) + " free" });
        label.style.top = (center * 100 / duration) + "%";
      }
    }
    this.loadRow.hidden = !this.loads.some(el => el.textContent);
    this.updateToday();
    this.updateDayHighlights();
    this.eventLinks?.draw();
  }

  openDialog(title) {
    this.dialog?.close();
    const dialog = dialogs.create(this.contentEl, title);
    this.dialog = dialog;
    dialog.addEventListener("close", () => {
      if (this.dialog === dialog) this.dialog = null;
    });
    return dialog;
  }

  addAssist(actions) {
    const id = "eventzoid-assist-" + randomUUID();
    this.assistButton = actions.createEl("button", { text: "Assist", attr: { type: "button", popovertarget: id } });
    const popover = this.contentEl.createDiv({
      cls: "eventzoid-assist-popover", attr: { id, popover: "auto", role: "dialog", "aria-label": "Assist" },
    });
    this.assistPopover = popover;
    this.registerDomEvent(popover.ownerDocument.defaultView, "keydown", (event) => {
      if (event.key !== "Escape" || !popover.matches(":popover-open")) return;
      event.preventDefault();
      event.stopPropagation();
      popover.hidePopover();
      this.assistButton.focus();
    }, { capture: true });
    const modelField = popover.createDiv("eventzoid-assist-model");
    const modelId = id + "-model";
    const modelHeading = modelField.createDiv("eventzoid-assist-model-heading");
    modelHeading.createEl("label", { text: "Local model", attr: { for: modelId } });
    const modelRow = modelField.createDiv("eventzoid-assist-model-row");
    const picker = modelRow.createEl("select", { attr: { id: modelId } });
    const settings = this.iconButton(modelHeading, "Model settings", "settings-2", () => {
      if (!picker.value) return;
      popover.hidePopover();
      this.openAssistSettings(picker.value);
    });
    const refresh = this.iconButton(modelRow, "Refresh model list", "refresh-cw", () => loadModels(picker.value));
    const status = popover.createEl("p", { cls: "eventzoid-muted", attr: { role: "status" } });
    const buttons = popover.createDiv("eventzoid-assist-actions");
    const summarize = this.summaryButton = buttons.createEl("button", { text: "Sum week", cls: "eventzoid-cta", attr: { type: "button" } });
    for (const text of ["Action 2", "Action 3"]) {
      buttons.createEl("button", { text, attr: { type: "button", title: "Coming soon" } }).disabled = true;
    }
    summarize.addEventListener("click", () => {
      if (!picker.value) return;
      popover.hidePopover();
      this.openWeekSummary(picker.value);
    });
    picker.addEventListener("change", () => {
      this.plugin.saveAssistModel(picker.value).catch(() => new Notice("Could not remember your Assist model."));
    });
    const loadModels = async (selectedModel = this.plugin.assistModel) => {
      this.assistLoad?.abort();
      const controller = new AbortController();
      this.assistLoad = controller;
      picker.disabled = refresh.disabled = summarize.disabled = settings.disabled = true;
      status.setText("Finding local models…");
      try {
        const models = await this.plugin.llama.listModels(controller.signal);
        if (controller.signal.aborted) return;
        picker.empty();
        if (!models.length) { status.setText("Llama.app has no models available."); return; }
        for (const model of models) picker.createEl("option", { text: model, value: model });
        if (models.includes(selectedModel)) picker.value = selectedModel;
        status.empty();
        picker.disabled = summarize.disabled = settings.disabled = false;
      } catch (error) {
        if (!controller.signal.aborted) status.setText(error.message || "Could not reach Llama.app.");
      } finally {
        if (!controller.signal.aborted) refresh.disabled = false;
      }
    };
    popover.addEventListener("toggle", ({ newState }) => {
      if (newState === "open") {
        this.positionAssist();
        loadModels();
      } else {
        this.assistLoad?.abort();
      }
    });
  }

  openAssistSettings(model) {
    const dialog = this.openDialog("Model settings");
    dialog.createEl("p", { cls: "eventzoid-assist-model-name eventzoid-muted", text: model });
    const form = dialog.createEl("form", { cls: "eventzoid-assist-settings" });
    const current = this.plugin.assistSettingsFor(model);
    const fields = form.createDiv("eventzoid-assist-number-fields");
    const inputs = ASSIST_FIELDS.map(({ key, label, min, max, step }) => {
      const field = fields.createEl("label", { text: label });
      return field.createEl("input", { attr: { type: "number", min, max, step, required: "", value: current[key] } });
    });
    const thinking = form.createEl("label", { cls: "eventzoid-assist-thinking" });
    const reasoning = thinking.createEl("input", { attr: { type: "checkbox" } });
    reasoning.checked = current.reasoning;
    thinking.createSpan({ text: "Enable reasoning when supported" });
    if (/^qwen\/qwen2\.5-coder-3b-instruct-gguf:q4_k_m$/i.test(model)) {
      const preset = form.createDiv("eventzoid-assist-preset");
      preset.createEl("strong", { text: "Qwen research preset" });
      preset.createEl("p", { text: "8,192 context tokens and one request slot. Add the preset to ~/.config/llama/models.user.ini and restart Llama.app to apply it." });
      const copy = preset.createEl("button", { text: "Copy Llama preset", attr: { type: "button" } });
      copy.addEventListener("click", async () => {
        try {
          await dialog.ownerDocument.defaultView.navigator.clipboard.writeText(
            "[" + model + "]\nctx-size = 8192\nparallel = 1\n",
          );
          new Notice("Qwen preset copied.");
        } catch {
          new Notice("Could not copy the Qwen preset.");
        }
      });
    }
    const save = dialogs.submit(form, dialog, "Save model settings");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      save.disabled = true;
      const values = Object.fromEntries(ASSIST_FIELDS.map(({ key }, i) => [key, inputs[i].valueAsNumber]));
      try {
        await this.plugin.saveAssistSettings(model, { ...values, reasoning: reasoning.checked });
        dialog.close();
        new Notice("Model settings saved.");
      } catch {
        save.disabled = false;
        new Notice("Could not save model settings.");
      }
    });
    dialog.showModal();
  }

  positionAssist() {
    const { assistButton, assistPopover } = this;
    const anchor = assistButton.getBoundingClientRect();
    const pane = this.contentEl.getBoundingClientRect();
    assistPopover.style.maxWidth = Math.max(0, pane.width - 16) + "px";
    const width = assistPopover.getBoundingClientRect().width;
    assistPopover.style.left = Math.max(pane.left + 8, Math.min(anchor.right - width, pane.right - width - 8)) + "px";
    assistPopover.style.top = anchor.bottom + 5 + "px";
  }

  async openWeekSummary(model) {
    this.assistSummary?.abort();
    const controller = new AbortController();
    this.assistSummary = controller;
    const first = startOfDay(this.week);
    const after = startOfDay(addDays(this.week, this.dayCount));
    const range = assistDateFormat.formatRange(first, addDays(this.week, this.dayCount - 1));
    const dialog = this.openDialog(this.fiveDay ? "Range summary" : "Week summary");
    dialog.addClass("eventzoid-summary-dialog");
    dialog.createEl("p", { cls: "eventzoid-muted", text: range });
    const status = dialog.createEl("p", { text: "Reading notes…", attr: { role: "status" } });
    const output = dialog.createEl("pre", { cls: "eventzoid-summary-text" });
    output.hidden = true;
    dialogs.footer(dialog, dialog, "Close");
    dialog.addEventListener("close", () => controller.abort());
    dialog.showModal();
    try {
      if (model !== this.plugin.assistModel) await this.plugin.saveAssistModel(model);
      const notes = await readWeekNotes(this.app.vault, first.getTime(), after.getTime(), controller.signal);
      if (!notes.length) { status.setText("No written notes were created in this range."); return; }
      status.setText("Summarizing " + notes.length + (notes.length === 1 ? " note…" : " notes…"));
      const summary = await this.plugin.llama.summarizeWeek(model, notes, range, controller.signal,
        (message) => status.setText(message), this.plugin.assistSettingsFor(model));
      if (controller.signal.aborted) return;
      status.setText("Based on " + notes.length + (notes.length === 1 ? " note" : " notes"));
      output.setText(summary);
      output.hidden = false;
    } catch (error) {
      if (!controller.signal.aborted) status.setText(error.message || "Could not summarize these dates.");
    } finally {
      if (this.assistSummary === controller) this.assistSummary = null;
    }
  }

  openSearch() {
    const dialog = this.openDialog(this.fiveDay ? "Find an event in view" : "Find an event this week");
    const input = dialog.createEl("input", {
      cls: "eventzoid-search-input",
      attr: { type: "search", "aria-label": "Event title or location", placeholder: "Event title or location" },
    });
    const results = dialog.createDiv("eventzoid-search-results");
    dialogs.footer(dialog, dialog, "Close");
    const render = () => {
      results.empty();
      const query = input.value.trim().toLocaleLowerCase();
      for (const event of this.events) {
        const name = event.location ? event.title + " · " + event.location : event.title;
        if (!name.toLocaleLowerCase().includes(query)) continue;
        const choice = results.createEl("button", { text: name, attr: { type: "button" } });
        choice.addEventListener("click", () => {
          dialog.close();
          const date = new Date(Math.max(event.startMs, startOfDay(this.week).getTime()));
          this.openEventSidebar(event, dateKey(date));
        });
      }
      if (!results.childElementCount) results.createEl("p", { text: "No events found." });
    };
    input.addEventListener("input", render);
    this.refreshSearchResults = render;
    dialog.addEventListener("close", () => {
      if (this.refreshSearchResults === render) this.refreshSearchResults = null;
    });
    render();
    dialog.showModal();
    input.focus();
  }

  openSchedule() {
    const dialog = this.openDialog("Calendar settings");
    renderHoursSettings(dialog, this.plugin, dateKey(this.calendarDay));
    dialog.showModal();
  }

  renderHabitRow() {
    const row = this.habitRow;
    row.empty();
    const entriesByDay = this.plugin.weekHabitPlacement === "inline"
      ? this.weekRoutines.map((entries) => entries.filter((entry) => !entry.time && !entry.window))
      : this.weekRoutines;
    row.hidden = this.plugin.weekHabitPlacement === "hidden" || !entriesByDay.some((entries) => entries.length);
    if (row.hidden) return;
    row.createSpan({ cls: "eventzoid-week-habits-label", text: "Habits" });
    for (const [index, routines] of entriesByDay.entries()) {
      const entries = [...routines].sort((a, b) => routineMinute(a) - routineMinute(b));
      for (const [position, entry] of entries.entries()) {
        const card = this.weekHabitCard(row, entry);
        card.style.gridColumn = String(index + 2);
        card.style.gridRow = String(position + 1);
      }
    }
  }

  renderInlineHabits(timed, entries, eventSpans, minuteHeight) {
    if (!(minuteHeight > 0) || !entries.length) return [];
    const { from, to } = this.timeRange;
    const height = 18;
    const lastTop = Math.max(0, (to - from) * minuteHeight - height);
    const spans = entries.flatMap((entry) => {
      const minute = routineMinute(entry);
      if (!Number.isFinite(minute) || minute >= to) return [];
      const endMinute = entry.window ? minutesOfDay(entry.window.end) : minute;
      const endOfWindow = endMinute < minute ? MINUTES_PER_DAY : endMinute;
      if (minute < from && endOfWindow <= from) return [];

      const top = Math.min(lastTop, Math.max(0, (minute - from) * minuteHeight));
      const overlaps = eventSpans.some(({ start, end }) =>
        (start - from) * minuteHeight < top + height && (end - from) * minuteHeight > top);
      const start = Math.min(lastTop, top + (overlaps ? 10 : 0));
      return [{ entry, start, end: start + height, overlaps }];
    });
    for (const { entry, start, overlaps, lane, lanes } of placeTimed(spans)) {
      const card = this.weekHabitCard(timed, entry);
      card.addClass("eventzoid-routine-inline");
      const inset = overlaps ? 0.25 : 0;
      card.style.top = `${start}px`;
      card.style.height = `${height}px`;
      card.style.left = `calc(${(lane + inset) * 100 / lanes}% + 3px)`;
      card.style.width = `calc(${(1 - inset) * 100 / lanes}% - 6px)`;
    }
    return spans;
  }

  weekHabitCard(parent, entry) {
    const timing = entry.window?.label ?? entry.time;
    const name = timing ? `${entry.title} · ${timing}` : entry.title;
    const state = entry.checkedAt ? "Checked in" : "Pending";
    const timingDetail = entry.window ? ` · ${windowHours(entry.window)}` : "";
    const card = parent.createDiv({
      cls: "eventzoid-event eventzoid-pill eventzoid-routine-card",
      attr: { title: `${name}${timingDetail} · ${state}` },
    });
    setIcon(card.createSpan({ attr: { "aria-hidden": "true" } }), entry.checkedAt ? "check-circle-2" : "circle");
    card.createSpan({ cls: "eventzoid-event-title", text: entry.title });
    if (timing) card.createSpan({ cls: "eventzoid-event-time", text: timing });
    return card;
  }

  openEventSidebar(event, day, trigger) {
    this.go(civilDate(day)).then(() => this.plugin.showEventNotes(event, day, this.leaf, trigger))
      .catch(() => new Notice("Could not open the event sidebar."));
  }

  openAddEvent(initial = "task") {
    const dialog = this.openDialog("Add event");
    dialog.addClass("eventzoid-event-creator");
    const tabs = dialog.createDiv({ cls: "eventzoid-dialog-tabs", attr: { role: "tablist", "aria-label": "Event type" } });
    const panels = dialog.createDiv();
    const id = "eventzoid-event-type-" + randomUUID();
    const types = [["task", "Task event", (panel) => this.plugin.eventEditorFor(this).editEvent(null, "series", null, null, { dialog, panel })],
      ["google", "Google Calendar event", (panel) => this.renderGoogleEventForm(dialog, panel)]];
    const items = types.map(([key, text, render]) => {
      const tabId = id + "-" + key;
      const button = tabs.createEl("button", {
        text, attr: { type: "button", role: "tab", id: tabId, "aria-controls": tabId + "-panel" },
      });
      const panel = panels.createDiv({ attr: { role: "tabpanel", id: tabId + "-panel", "aria-labelledby": tabId, tabindex: "0" } });
      return { key, button, panel, render, loaded: false };
    });
    const select = (index) => {
      for (const [i, { button, panel }] of items.entries()) {
        button.setAttribute("aria-selected", String(index === i));
        button.tabIndex = index === i ? 0 : -1;
        panel.hidden = index !== i;
      }
      const tab = items[index];
      tab.button.focus();
      if (!tab.loaded) {
        tab.loaded = true;
        tab.render(tab.panel);
      }
    };
    for (const [index, { button }] of items.entries()) {
      button.addEventListener("click", () => select(index));
      button.addEventListener("keydown", (event) => {
        const { key } = event;
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
        event.preventDefault();
        const next = key === "Home" ? 0 : key === "End" ? items.length - 1 : (index + 1) % items.length;
        select(next);
      });
    }
    dialog.showModal();
    select(items.findIndex(({ key }) => key === initial));
  }

  async renderGoogleEventForm(dialog, panel) {
    const connection = this.plugin.google;
    const reopen = () => {
      panel.empty();
      this.renderGoogleEventForm(dialog, panel);
    };
    if (!connection.connected()) {
      panel.createEl("p", { text: "Connect a Google account to add events to Google Calendar." });
      this.renderGoogleSignIn(dialog, panel, reopen);
      return;
    }
    if (!connection.canCreateEvents()) {
      this.renderGooglePermissions(dialog, panel, reopen);
      return;
    }

    const loading = panel.createEl("p", { cls: "eventzoid-muted", text: "Loading writable calendars…", attr: { role: "status" } });
    let calendars;
    try {
      calendars = (await connection.listCalendars()).filter(googleCalendarWritable);
    } catch (error) {
      if (!dialog.open) return;
      loading.setText(error.message || "Could not load Google calendars.");
      panel.createEl("button", { text: "Retry", attr: { type: "button" } }).addEventListener("click", reopen);
      return;
    }
    if (!dialog.open) return;
    if (!calendars.length) {
      loading.setText("No calendars are available for event creation.");
      return;
    }
    loading.remove();
    const form = panel.createEl("form", { cls: "eventzoid-event-form" });
    const calendarField = form.createEl("label");
    calendarField.createSpan({ text: "Google calendar" });
    const picker = calendarField.createEl("select");
    const rows = calendars.map((calendar) => ({ calendar, ...googleCalendarDisplay(calendar) }));
    rows.sort((a, b) => Number(Boolean(b.calendar.primary)) - Number(Boolean(a.calendar.primary)) || a.label.localeCompare(b.label));
    for (const { calendar, label } of rows) picker.createEl("option", { text: label, attr: { value: calendar.id } });
    const preferred = calendars.find((calendar) => calendar.id === this.plugin.lastGoogleCalendar)
      ?? rows.find(({ calendar }) => googleCalendarVisible(calendar, this.plugin.googleVisibility))?.calendar;
    if (preferred) picker.value = preferred.id;
    const visibility = form.createDiv({ cls: "eventzoid-muted", text: "This calendar is hidden in EventZoid." });
    const updateVisibility = () => {
      const calendar = calendars.find(({ id }) => id === picker.value);
      visibility.hidden = !calendar || googleCalendarVisible(calendar, this.plugin.googleVisibility);
    };
    picker.addEventListener("change", updateVisibility);
    updateVisibility();
    const { startDate, readFields } = this.plugin.eventEditorFor(this).eventFields(form);
    const repeats = this.plugin.eventEditorFor(this).repeatFields(form, null, startDate, true);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = dialogs.submit(form, dialog, "Create Google event");
    let submission;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const fields = readFields();
      if (!fields) {
        status.setText("Enter a title and a valid time range.");
        return;
      }
      const calendarId = picker.value;
      try {
        const resource = googleEventResource(fields, repeats(), displayZone);
        const key = JSON.stringify([calendarId, resource]);
        if (submission?.key !== key) submission = { key, id: randomUUID().replaceAll("-", "") };
        save.disabled = true;
        status.empty();
        await connection.createEvent(calendarId, { ...resource, id: submission.id });
        this.plugin.lastGoogleCalendar = calendarId;
        dialog.close();
        const date = new Date(fields.startMs);
        const inView = this.includesDay(date);
        await this.go(date);
        if (inView) this.reloadGoogle();
        for (const view of this.plugin.dayViews()) view.reloadGoogle();
        new Notice("Google event created.");
      } catch (error) {
        status.setText(error.message || "Could not create the Google event.");
        save.disabled = false;
      }
    });
  }

  openGooglePermissions() {
    const dialog = this.openDialog("Enable Google Calendar write access");
    this.renderGooglePermissions(dialog, dialog, () => this.openAccount());
    dialog.showModal();
  }

  renderGooglePermissions(dialog, panel, onAuthorized) {
    const connection = this.plugin.google;
    panel.createEl("p", { text: "Continue with the same Google account to enable writing to calendars you can edit." });
    const status = panel.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    const { actions } = dialogs.footer(panel, dialog);
    const button = actions.createEl("button", { text: "Continue to Google", cls: "eventzoid-cta", attr: { type: "button" } });
    let authorizing = false;
    dialog.addEventListener("close", () => { if (authorizing) connection.cancelSignIn(); });
    button.addEventListener("click", async () => {
      if (authorizing) return;
      authorizing = button.disabled = true;
      status.setText("Waiting for Google approval…");
      try {
        await connection.enableEventCreation();
        authorizing = false;
        if (!dialog.open) return;
        this.googleCalendars = null;
        this.googleGroups = [];
        this.render();
        this.plugin.reloadGoogle();
        onAuthorized();
      } catch (error) {
        authorizing = button.disabled = false;
        if (dialog.open) status.setText(error.message || "Could not enable Google event creation.");
      }
    });
  }

  async openCalendars() {
    const dialog = this.openDialog("Calendars");
    dialog.addClass("eventzoid-sources");
    const tasks = dialog.createEl("section");
    this.renderTaskCalendars(tasks);
    const zoho = dialog.createEl("section", { cls: "eventzoid-provider" });
    zoho.createEl("h4", { text: "Zoho Calendar" });
    const manage = zoho.createEl("button", { text: this.plugin.zoho.account() ? "Manage calendars" : "Connect Zoho",
      attr: { type: "button" } });
    manage.addEventListener("click", () => { dialog.close(); this.plugin.openZoho(); });
    const google = dialog.createEl("section");
    google.createEl("h4", { text: "Google Calendar" });
    const connection = this.plugin.google;
    if (!connection.connected()) {
      google.createEl("p", { text: "Connect Google Calendar to choose which calendars to show." });
      dialogs.footer(dialog, dialog, "Close").actions.createEl("button", { text: "Connect Google Calendar", cls: "eventzoid-cta", attr: { type: "button" } })
        .addEventListener("click", () => this.openAccount());
      dialog.showModal();
      return;
    }

    const status = google.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    const form = google.createEl("form");
    const list = form.createDiv({ cls: "eventzoid-calendar-list", attr: { role: "group", "aria-label": "Visible Google calendars" } });
    const { actions } = dialogs.footer(form, dialog, "Close");
    dialog.showModal();
    try {
      if (!this.googleCalendars) status.setText("Loading calendars…");
      const calendars = this.googleCalendars ?? await connection.listCalendars();
      if (!dialog.open) return;
      if (!calendars.length) {
        status.setText("No calendars are available from Google.");
        return;
      }
      status.empty();
      const rows = calendars.map((calendar) => ({ calendar, ...googleCalendarDisplay(calendar) }));
      rows.sort((a, b) => Number(Boolean(b.calendar.primary)) - Number(Boolean(a.calendar.primary)) || a.label.localeCompare(b.label));
      const choices = rows.map(({ calendar, label, color }) => {
        const row = list.createEl("label", { cls: "eventzoid-calendar-choice" });
        const checkbox = row.createEl("input", { attr: { type: "checkbox" } });
        const visible = googleCalendarVisible(calendar, this.plugin.googleVisibility);
        checkbox.checked = visible;
        const dot = row.createSpan({ cls: "eventzoid-source-dot", attr: { "aria-hidden": "true" } });
        if (color) dot.style.setProperty("--eventzoid-event-color", color);
        row.createSpan({ text: label });
        return { id: calendar.id, checkbox, visible };
      });
      const undo = actions.createEl("button", { text: "Undo", attr: { type: "button", "aria-label": "Undo Google changes" } });
      const save = actions.createEl("button", { text: "Apply Google changes", cls: "eventzoid-cta", attr: { type: "submit" } });
      // These actions open a different dialog. Don't lose pending Google choices on the way there.
      const exits = [manage, ...tasks.querySelectorAll(".eventzoid-dialog-actions button")];
      const update = () => {
        const dirty = choices.some(({ checkbox, visible }) => checkbox.checked !== visible);
        save.disabled = !dirty;
        undo.hidden = !dirty;
        for (const button of exits) button.disabled = dirty;
        status.setText(dirty ? "Apply your Google changes or undo them before opening another dialog." : "");
      };
      undo.addEventListener("click", () => {
        for (const { checkbox, visible } of choices) checkbox.checked = visible;
        update();
        choices[0].checkbox.focus();
      });
      list.addEventListener("change", update);
      update();
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        const changes = choices.filter(({ checkbox, visible }) => checkbox.checked !== visible);
        undo.disabled = save.disabled = true;
        for (const { checkbox } of choices) checkbox.disabled = true;
        try {
          await this.plugin.saveGoogleVisibility(Object.fromEntries(changes.map(({ id, checkbox }) => [id, checkbox.checked])));
          dialog.close();
          this.plugin.reloadGoogle();
        } catch {
          status.setText("Could not save your calendar choices.");
          undo.disabled = save.disabled = false;
          for (const { checkbox } of choices) checkbox.disabled = false;
        }
      });
    } catch (error) {
      status.setText(error.message || "Could not load calendars.");
    }
  }

  renderTaskCalendars(dialog) {
    dialog.createEl("h4", { text: "Task calendars" });
    dialog.createEl("p", { cls: "eventzoid-muted", text: "Visibility, colour and privacy changes save immediately." });
    const list = dialog.createDiv({ cls: "eventzoid-calendar-list", attr: { role: "group", "aria-label": "Task calendars" } });
    for (const calendar of this.plugin.taskStore.calendars) {
      const { id, name, color, isPrivate } = calendar;
      const row = list.createDiv("eventzoid-task-calendar-row");
      const label = row.createEl("label", { cls: "eventzoid-calendar-choice" });
      const visible = label.createEl("input", { attr: { type: "checkbox" } });
      visible.checked = this.plugin.taskVisibility[id] !== false;
      const dot = label.createSpan({ cls: "eventzoid-source-dot", attr: { "aria-hidden": "true" } });
      dot.style.setProperty("--eventzoid-event-color", color);
      label.createSpan({ cls: "eventzoid-task-calendar-name", text: name, attr: { title: name } });
      visible.addEventListener("change", async () => {
        visible.disabled = true;
        try {
          await this.plugin.queueSave((state) => { state.taskVisibility = { ...state.taskVisibility, [id]: visible.checked }; });
        } catch {
          visible.checked = this.plugin.taskVisibility[id] !== false;
          new Notice("Could not save your task calendar visibility.");
        } finally {
          visible.disabled = false;
        }
      });
      const picker = this.plugin.eventEditorFor(this).taskColorPicker(row, "Color for " + name, color.toUpperCase());
      let savedColor = picker.value;
      picker.addEventListener("change", async () => {
        picker.disabled = true;
        try {
          await this.plugin.taskStore.recolor(id, picker.value);
          savedColor = picker.value;
          dot.style.setProperty("--eventzoid-event-color", savedColor);
          await this.plugin.refreshTaskCalendars();
        } catch (error) {
          picker.value = savedColor;
          new Notice(error.message || "Could not change the calendar color.");
        } finally {
          picker.disabled = false;
        }
      });
      const privateLabel = row.createEl("label", { cls: "eventzoid-task-calendar-private" });
      const privateToggle = privateLabel.createEl("input", { attr: { type: "checkbox", "aria-label": "Private calendar: " + name } });
      privateToggle.checked = isPrivate;
      privateLabel.createSpan({ text: "Private" });
      privateToggle.addEventListener("change", async () => {
        privateToggle.disabled = true;
        try {
          await this.plugin.taskStore.setPrivate(id, privateToggle.checked);
          await this.plugin.refreshTaskCalendars();
        } catch (error) {
          privateToggle.checked = this.plugin.taskStore.calendars.find((item) => item.id === id)?.isPrivate ?? isPrivate;
          new Notice(error.message || "Could not save your task calendar privacy.");
        } finally {
          privateToggle.disabled = false;
        }
      });
      this.iconButton(row, "Open " + name + " task note", "file-text", () => {
        this.app.workspace.openLinkText(calendar.file.path, "", true).catch(() => new Notice("Could not open the task note."));
      });
    }
    const actions = dialog.createDiv("eventzoid-dialog-actions is-inline");
    actions.createEl("button", { text: "New task calendar", cls: "eventzoid-cta", attr: { type: "button" } })
      .addEventListener("click", () => this.plugin.eventEditorFor(this).createTaskCalendar(() => this.openCalendars()));
    const count = this.plugin.shadows.length;
    if (count) {
      actions.createEl("button", { text: "Import shadow events (" + count + ")", attr: { type: "button" } })
        .addEventListener("click", () => {
          if (this.plugin.taskStore.calendars.length) this.openShadowMigration();
          else this.plugin.eventEditorFor(this).createTaskCalendar((id) => this.openShadowMigration(id));
        });
    }
  }

  openShadowMigration(calendarId) {
    const dialog = this.openDialog("Import shadow events");
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    form.createEl("p", { text: "Move existing shadow events into a task calendar. Repeats and linked notes carry over." });
    const calendarChoice = this.plugin.eventEditorFor(this).taskCalendarPicker(form, calendarId);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = dialogs.submit(form, dialog, "Import events");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      try {
        await this.plugin.migrateShadows(calendarChoice.value);
        dialog.close();
        this.openCalendars();
      } catch (error) {
        status.setText(error.message || "Could not import the shadow events.");
        save.disabled = false;
      }
    });
    dialog.showModal();
  }

  async reloadWeather() {
    const location = this.plugin.weatherLocation;
    if (location !== this.forecastLocation) {
      this.forecastLocation = location;
      this.forecast = new Map();
      this.render();
    }
    if (!location) return;
    try {
      const forecast = await this.plugin.weather.forecast(location);
      if (this.leaf.view !== this || this.plugin.weatherLocation !== location || this.forecast === forecast) return;
      this.forecast = forecast;
      this.render();
    } catch {
      if (this.leaf.view === this && this.plugin.weatherLocation === location) {
        new Notice("Weather could not be loaded from Open-Meteo.");
      }
    }
  }

  renderWeatherButton(header, date, forecast) {
    const label = fullDayFormat.format(date) + " weather · " + forecast.text;
    const button = header.createEl("button", {
      cls: "eventzoid-weather-day", attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), forecast.icon);
    if (Number.isFinite(forecast.high)) button.createSpan({ cls: "eventzoid-weather-temperature", text: Math.round(forecast.high) + "°" });
    button.addEventListener("click", () => {
      const dialog = this.openDialog(fullDayFormat.format(date) + " weather");
      dialog.createEl("p", { text: `${this.forecastLocation.label} · ${forecast.text}` });
      const details = dialog.createEl("dl", { cls: "eventzoid-weather-details" });
      for (const [label, value, unit] of [["High", forecast.high, " °C"], ["Low", forecast.low, " °C"],
        ["Chance of precipitation", forecast.rain, "%"], ["Maximum wind", forecast.wind, " km/h"]]) {
        if (!Number.isFinite(value)) continue;
        details.createEl("dt", { text: label });
        details.createEl("dd", { text: Math.round(value) + unit });
      }
      const { actions } = dialogs.footer(dialog, dialog, "Close");
      const source = actions.createEl("a", { text: "Weather by Open-Meteo", attr: { href: WEATHER_SOURCE } });
      source.addEventListener("click", (event) => { event.preventDefault(); openBrowser(WEATHER_SOURCE); });
      dialog.showModal();
    });
  }

  openWeatherLocation() {
    const dialog = this.openDialog("Weather location");
    const location = this.plugin.weatherLocation;
    if (location) dialog.createEl("p", { text: location.label });
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const city = inputField(form, "City", "search", "");
    city.required = true;
    city.minLength = 2;
    const results = form.createDiv("eventzoid-search-results");
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    form.createEl("p", { cls: "eventzoid-muted", text: "City search and forecasts use Open-Meteo." });
    const { actions } = dialogs.footer(form, dialog);
    if (location) {
      actions.createEl("button", { text: "Turn off weather", attr: { type: "button" } }).addEventListener("click", async () => {
        try {
          await this.plugin.saveWeatherLocation(null);
          dialog.close();
        } catch { new Notice("Could not save your weather settings."); }
      });
    }
    const find = actions.createEl("button", { text: "Find city", cls: "eventzoid-cta", attr: { type: "submit" } });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (find.disabled) return;
      find.disabled = true;
      results.empty();
      status.empty();
      try {
        const places = await this.plugin.weather.searchPlaces(city.value.trim());
        if (!dialog.open) return;
        if (!places.length) status.setText("No matching cities.");
        for (const place of places) {
          const button = results.createEl("button", { text: place.label, attr: { type: "button" } });
          button.addEventListener("click", async () => {
            for (const choice of results.querySelectorAll("button")) choice.disabled = true;
            find.disabled = true;
            try {
              await this.plugin.saveWeatherLocation(place);
              dialog.close();
            } catch {
              status.setText("Could not save the weather location.");
              for (const choice of results.querySelectorAll("button")) choice.disabled = false;
              find.disabled = false;
            }
          });
        }
      } catch {
        status.setText("Could not search for cities. Try again in a moment.");
      } finally {
        find.disabled = false;
      }
    });
    dialog.showModal();
    city.focus();
  }

  openAccount() {
    const connection = this.plugin.google;
    const dialog = this.openDialog("Google Calendar");
    dialog.createEl("p", { text: connection.connected()
      ? connection.canCreateEvents() ? "Connected with permission to create and reschedule eligible Google events." : "Connected with read-only access."
      : "Connect an account to see existing Google Calendar events and calendar colours." });
    if (this.googleLoadError) dialog.createEl("p", { cls: "eventzoid-form-status", text: this.googleLoadError });
    const actions = dialog.createDiv("eventzoid-dialog-actions");
    if (connection.connected()) {
      if (!connection.canCreateEvents()) {
        actions.createEl("button", { text: "Enable Google write access", attr: { type: "button" } })
          .addEventListener("click", () => this.openGooglePermissions());
      }
      actions.addClass("is-inline");
      actions.createEl("button", { text: "Disconnect Google", attr: { type: "button" } })
        .addEventListener("click", () => {
          connection.disconnect();
          this.plugin.clearGoogle();
          dialog.close();
        });
      dialogs.footer(dialog, dialog, "Close").actions.createEl("button", {
        text: "Refresh Google events", cls: "eventzoid-cta", attr: { type: "button" },
      }).addEventListener("click", () => { dialog.close(); this.plugin.reloadGoogle(); });
      dialog.showModal();
      return;
    }

    this.renderGoogleSignIn(dialog, dialog, () => dialog.close(), actions);
    dialog.showModal();
  }

  renderGoogleSignIn(dialog, panel, onConnected, actions = panel.createDiv("eventzoid-dialog-actions")) {
    const connection = this.plugin.google;
    const setup = actions.createEl("button", { text: "Open Google Personal setup", attr: { type: "button" } });
    const api = actions.createEl("button", { text: "Enable Calendar API", attr: { type: "button" } });
    setup.addEventListener("click", () => openBrowser(GOOGLE_SETUP_URL));
    api.addEventListener("click", () => openBrowser(CALENDAR_API_SETUP));
    const fileLabel = panel.createEl("label", { cls: "eventzoid-client-file" });
    fileLabel.createSpan({ text: "Choose Google client JSON" });
    const input = fileLabel.createEl("input", { attr: { type: "file", accept: ".json,application/json" } });
    const status = panel.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    actions.addClass("is-inline");
    const footer = dialogs.footer(panel, dialog);
    const signIn = footer.actions.createEl("button", { text: "Sign in with Google", cls: "eventzoid-cta", attr: { type: "button" } });
    signIn.disabled = true;
    let client;
    let inProgress = false;
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      client = null;
      signIn.disabled = true;
      status.empty();
      if (!file) return;
      try {
        if (file.size > 65536) throw new Error("Choose the Desktop app JSON downloaded from Google Cloud.");
        const parsed = parseGoogleClient(await file.text());
        if (file !== input.files?.[0]) return;
        client = parsed;
        signIn.disabled = false;
      } catch (error) {
        if (file === input.files?.[0]) status.setText(error.message);
      }
    });
    dialog.addEventListener("close", () => {
      client = null;
      if (inProgress) connection.cancelSignIn();
    });
    signIn.addEventListener("click", async () => {
      if (!client || inProgress) return;
      inProgress = true;
      signIn.disabled = true;
      input.disabled = true;
      status.setText("Waiting for you to finish in the browser…");
      try {
        await connection.signIn(client);
        inProgress = false;
        if (dialog.open) onConnected();
        this.plugin.reloadGoogle();
      } catch (error) {
        inProgress = false;
        if (!dialog.open) return;
        status.setText(error.message);
        input.disabled = false;
        signIn.disabled = false;
      }
    });
  }
}

class EventEditor {
  constructor(owner) {
    this.owner = owner;
    this.plugin = owner.plugin;
  }

  openDialog(title, event) {
    let panel;
    if (this.owner instanceof EventZoidView) {
      panel = this.owner.openDialog(title);
    } else {
      this.owner.routineDialog?.close();
      panel = this.owner.routineFormDialog?.(title) ?? dialogs.create(this.owner.contentEl, title);
      this.owner.routineDialog = panel;
      panel.addEventListener("close", () => {
        if (this.owner.routineDialog === panel) this.owner.routineDialog = null;
      });
    }
    if (event?.taskCalendarId) {
      this.taskDialog = { panel, id: event.shadowId };
      panel.addEventListener("close", () => {
        if (this.taskDialog?.panel === panel) this.taskDialog = null;
      });
    }
    return panel;
  }

  closeHiddenTaskDialog() {
    if (this.taskDialog && this.plugin.isTaskHidden(this.taskDialog.id)) this.taskDialog.panel.close();
  }

  chooseScope(event, action) {
    if (this.plugin.isTaskHidden(event.shadowId)) return;
    if (!event.series) {
      if (action === "edit") this.editEvent(event, "series");
      else this.confirmDelete(event, "series");
      return;
    }
    const dialog = this.openDialog(action === "edit" ? "Edit recurring event" : "Delete recurring event", event);
    dialog.addClass("is-compact");
    dialog.createEl("p", { text: event.title });
    const { actions: choice, cancel } = dialogs.footer(dialog, dialog);
    for (const [scope, label] of [["occurrence", "This occurrence"], ["series", "Whole series"]]) {
      choice.createEl("button", { text: label, attr: { type: "button" } })
        .addEventListener("click", () => {
          if (action === "edit") this.editEvent(event, scope);
          else this.confirmDelete(event, scope);
        });
    }
    dialog.showModal();
    cancel.focus();
  }

  confirmDelete(event, scope) {
    const dialog = this.openDialog(scope === "occurrence" ? "Delete this occurrence?" :
      event.series ? "Delete the whole series?" : event.taskCalendarId ? "Delete task event?" : "Delete shadow event?", event);
    dialog.createEl("p", { text: event.title });
    dialog.createEl("p", { cls: "eventzoid-muted", text: "Dated notes stay in your vault." });
    dialog.addClass("is-compact");
    const { actions, cancel } = dialogs.footer(dialog, dialog);
    const button = actions.createEl("button", { text: "Delete", cls: "mod-warning", attr: { type: "button" } });
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await this.plugin.deleteShadow(event, scope);
        dialog.close();
      } catch (error) {
        new Notice(error.message);
        button.disabled = false;
      }
    });
    dialog.showModal();
    cancel.focus();
  }

  editGoogleDetails(event) {
    if (!this.plugin.canEditGoogleEvent(event)) return;
    const dialog = this.openDialog(event.series ? "Edit this Google occurrence" : "Edit Google event");
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const title = inputField(form, "Title", "text", event.title);
    title.required = true;
    const location = inputField(form, "Location", "text", event.location);
    const field = form.createEl("label", { text: "Description" });
    const description = field.createEl("textarea", { attr: { rows: "3" } });
    description.value = event.description ?? "";
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = dialogs.submit(form, dialog, "Save changes");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (save.disabled || !title.value.trim()) return;
      const details = { title: title.value.trim(), location: location.value.trim(), description: description.value.trim() };
      save.disabled = true;
      status.empty();
      let updated;
      try {
        updated = await this.plugin.google.updateEventDetails(event, details);
      } catch (error) {
        status.setText(error.message || "Could not save the Google event.");
        save.disabled = false;
        return;
      }
      this.plugin.updateGoogleInspectors(event, { ...event, ...details, etag: updated.etag });
      dialog.close();
      this.plugin.reloadGoogle();
    });
    dialog.showModal();
    title.focus();
  }

  confirmDeleteGoogleEvent(event) {
    if (!this.plugin.canEditGoogleEvent(event)) return;
    const dialog = this.openDialog(event.series ? "Delete this Google occurrence?" : "Delete Google event?");
    dialog.createEl("p", { text: event.title });
    dialog.createEl("p", { cls: "eventzoid-muted", text: "Linked notes stay in your vault." });
    const status = dialog.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    dialog.addClass("is-compact");
    const { actions, cancel } = dialogs.footer(dialog, dialog);
    const button = actions.createEl("button", { text: "Delete", cls: "mod-warning", attr: { type: "button" } });
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      status.empty();
      try {
        await this.plugin.google.deleteEvent(event);
      } catch (error) {
        status.setText(error.message || "Could not delete the Google event.");
        button.disabled = false;
        return;
      }
      this.plugin.updateGoogleInspectors(event, null);
      dialog.close();
      this.plugin.reloadGoogle();
    });
    dialog.showModal();
    cancel.focus();
  }

  editEvent(event = null, scope = "series", draft = null, calendarId = null, options = {}) {
    const { unscheduled = false, dialog: creator, panel } = options;
    if (!event && !this.plugin.taskStore.calendars.length) {
      this.createTaskCalendar((id) => {
        if (creator && !creator.open) return;
        panel?.empty();
        const title = this.editEvent(null, scope, draft, id, options);
        if (panel && !panel.hidden) title?.focus();
      }, creator ? { dialog: creator, panel } : null);
      return;
    }
    const editingOccurrence = scope === "occurrence";
    const snapshot = event && (this.plugin.taskStore?.entries?.get(event.shadowId)?.editableRecord
      ?? this.plugin.getShadow(event.shadowId));
    const original = editingOccurrence ? event : snapshot;
    if (event && !original) {
      new Notice("This shadow event no longer exists.");
      return;
    }
    const isTask = !event || Boolean(event.taskCalendarId);
    const dialog = creator ?? this.openDialog(event ? (editingOccurrence ? "Edit this occurrence" :
      event.series ? "Edit whole series" : isTask ? "Edit task event" : "Edit shadow event") : "New task event", event);
    const form = (panel ?? dialog).createEl("form", { cls: "eventzoid-event-form" });
    const calendarChoice = isTask && !editingOccurrence
      ? this.taskCalendarPicker(form, calendarId ?? event?.taskCalendarId) : null;
    let projectChoice;
    const choices = calendarChoice && this.plugin.savedProjects?.filter(p =>
      projects.stateOf(p) === "Active" || p.id === original?.projectId);
    if (choices?.length && (!this.plugin.mobile || !original?.projectId || this.plugin.projects.find(original.projectId))) {
      projectChoice = dropdown(form.createEl("label", { text: "Project" }));
      projectChoice.createEl("option", { text: "No project", attr: { value: "" } });
      for (const { id, title } of choices) {
        projectChoice.createEl("option", { text: title, attr: { value: id } });
      }
      projectChoice.value = this.plugin.projects.find(original?.projectId)?.id ?? "";
      if (!event) {
        const initialCalendar = calendarChoice.value;
        const applyDefault = () => {
          const preferred = this.plugin.projects.find(projectChoice.value)?.calendarId;
          calendarChoice.value = [...calendarChoice.options].find(option => option.value === preferred)?.value ?? initialCalendar;
        };
        projectChoice.addEventListener("change", applyDefault);
        calendarChoice.addEventListener("change", () => projectChoice.removeEventListener("change", applyDefault));
      }
    }
    let contactChoice;
    if (calendarChoice && this.plugin.savedContacts?.length
      && (!this.plugin.mobile || !original?.contactId || this.plugin.contacts.find(original.contactId))) {
      contactChoice = dropdown(form.createEl("label", { text: "Contact" }));
      contactChoice.createEl("option", { text: "No contact", attr: { value: "" } });
      for (const contact of this.plugin.contacts.sorted) {
        const text = contact.title + " · " + this.plugin.contacts.kindOf(contact).label;
        contactChoice.createEl("option", { text, attr: { value: contact.id } });
      }
      contactChoice.value = this.plugin.contacts.find(original?.contactId)?.id ?? "";
    }
    const { title, startDate, readFields, scheduleToggle } = this.eventFields(form, original ?? draft, {
      allowUnscheduled: isTask && !editingOccurrence, scheduled: event ? !event.taskUnscheduled : !unscheduled,
    });
    const nested = event?.taskCalendarId && (event.parentTaskId ||
      [...this.plugin.taskStore.entries.values()].some(child => child.parentId === event.shadowId));
    if (nested) form.createEl("small", { cls: "eventzoid-muted", text: "Repeat is available on standalone tasks." });
    const repeatGroup = !editingOccurrence && !nested && form.createDiv("eventzoid-event-repeat-fields");
    const repeats = repeatGroup ? this.repeatFields(repeatGroup, original, startDate) : null;
    if (scheduleToggle && repeatGroup) {
      const update = () => { repeatGroup.hidden = !scheduleToggle.checked; };
      scheduleToggle.addEventListener("change", update);
      update();
    }
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = dialogs.submit(form, dialog, creator ? "Create task event" : "Save");
    if (event?.taskUnscheduled || (this.plugin.mobile && event?.taskCalendarId)) {
      const heading = dialog.querySelector(".eventzoid-dialog-heading");
      const remove = heading.createEl("button", {
        cls: "clickable-icon eventzoid-task-delete", attr: { type: "button", "aria-label": "Delete task", title: "Delete task" },
      });
      heading.querySelector("h3").after(remove);
      setIcon(remove, "trash-2");
      remove.addEventListener("click", () => {
        if (!save.disabled) this.chooseScope(event, "delete");
      });
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fields = readFields();
      if (!fields) {
        status.setText("Enter a title and a valid time range.");
        return;
      }
      const repeat = readRepeat(fields.start ? repeats?.() : null, fields);
      if (!repeat) {
        status.setText("Choose at least one weekday and a repeat end date on or after the start.");
        return;
      }
      save.disabled = true;
      try {
        if (projectChoice) fields.projectId = projectChoice.value;
        if (contactChoice) fields.contactId = contactChoice.value;
        await this.plugin.saveShadow(event, scope, fields, repeat, { calendarId: calendarChoice?.value, snapshot });
        dialog.close();
        // Editing the series from a future occurrence keeps the viewed week in place.
        if (this.owner instanceof EventZoidView && Number.isFinite(fields.startMs) && (!event || editingOccurrence || !event.series)) {
          await this.owner.go(new Date(fields.startMs));
        }
      } catch (error) {
        status.setText(error.message || "Could not save the event.");
        save.disabled = false;
      }
    });
    if (!creator) {
      dialog.showModal();
      title.focus();
    }
    return title;
  }

  eventFields(form, original, { allowUnscheduled = false, scheduled = true } = {}) {
    const title = inputField(form, "Title", "text", original?.title ?? "");
    title.required = true;
    let scheduleToggle;
    if (allowUnscheduled) {
      const label = form.createEl("label", { cls: "eventzoid-checkbox" });
      scheduleToggle = label.createEl("input", { attr: { type: "checkbox" } });
      scheduleToggle.checked = scheduled;
      label.createSpan({ text: "Schedule task" });
    }
    const allDayLabel = form.createEl("label", { cls: "eventzoid-checkbox" });
    const allDay = allDayLabel.createEl("input", { attr: { type: "checkbox" } });
    allDay.checked = original?.allDay ?? false;
    allDayLabel.createSpan({ text: "All-day" });
    const today = new Date();
    const week = this.owner.week;
    const day = this.owner.fiveDay ? this.owner.anchor
      : week ? (sameDay(week, mondayOf(today)) ? today : week) : civilDate(this.owner.key) ?? today;
    const [existingStart, existingStartTime] = (original?.start || "").split("T");
    const [existingEnd, existingEndTime] = (original?.end || "").split("T");
    const initialDate = existingStart || dateKey(day);
    const initialTime = existingStartTime || this.plugin.schedule.start;
    const defaultEndFor = (date, time) => {
      const start = civilDate(date);
      const minute = minutesOfDay(time);
      if (!start || !Number.isFinite(minute)) return null;
      const end = startOfDay(start);
      end.setMinutes(minute + this.plugin.schedule.defaultEventDuration);
      return end;
    };
    const defaultEnd = defaultEndFor(initialDate, initialTime) ?? startOfDay(day);
    const dates = form.createDiv("eventzoid-form-dates");
    const startDate = createPickerField(dates, { label: "Start date", type: "date", value: initialDate });
    const startTime = createPickerField(dates, { label: "Start time", type: "time", value: initialTime });
    const endDate = createPickerField(dates, { label: "End date", type: "date", value: existingEnd || dateKey(defaultEnd) });
    const endTime = createPickerField(dates, {
      label: "End time", type: "time", value: existingEndTime || clock(defaultEnd.getTime()),
      durationFor: (time) => (dateAndTime(endDate.value + "T" + time) - dateAndTime(startDate.value + "T" + startTime.value)) / 60000,
    });
    for (const field of [startDate, startTime, endDate, endTime]) field.required = true;
    const toggleTimes = () => {
      const isScheduled = !scheduleToggle || scheduleToggle.checked;
      allDayLabel.hidden = dates.hidden = !isScheduled;
      startDate.disabled = endDate.disabled = !isScheduled;
      for (const field of [startTime, endTime]) {
        field.hidden = field.disabled = !isScheduled || allDay.checked;
      }
    };
    allDay.addEventListener("change", toggleTimes);
    scheduleToggle?.addEventListener("change", toggleTimes);
    startDate.addEventListener("change", () => {
      if (endDate.value < startDate.value) endDate.value = startDate.value;
    });
    startTime.addEventListener("change", () => {
      const end = defaultEndFor(startDate.value, startTime.value);
      if (!end) return;
      endDate.value = dateKey(end);
      endTime.value = clock(end.getTime());
    });
    toggleTimes();
    const location = inputField(form, "Location", "text", original?.location || "");
    const descriptionField = form.createEl("label");
    descriptionField.createSpan({ text: "Description" });
    const description = descriptionField.createEl("textarea", { attr: { rows: "2" } });
    description.value = original?.description || "";
    return {
      title, startDate, scheduleToggle,
      readFields: () => {
        const content = { title: title.value.trim(), location: location.value.trim(), description: description.value.trim() };
        if (!content.title) return null;
        if (scheduleToggle && !scheduleToggle.checked) return { ...content, start: null, end: null, allDay: false };
        return readShadowFields({
          ...content, allDay: allDay.checked,
          start: startDate.value + (allDay.checked ? "" : "T" + startTime.value),
          end: endDate.value + (allDay.checked ? "" : "T" + endTime.value),
        });
      },
    };
  }

  repeatFields(form, original, startDate, forGoogle = false) {
    const label = form.createEl("label");
    label.createSpan({ text: "Repeat" });
    const select = label.createEl("select");
    const options = [["none", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]];
    if (forGoogle) options.push(["monthly", "Monthly"], ["yearly", "Yearly"]);
    for (const [value, text] of options) {
      select.createEl("option", { text, attr: { value } });
    }
    select.value = original?.repeat?.type ?? "none";
    const group = form.createEl("fieldset", { cls: "eventzoid-weekdays" });
    group.createEl("legend", { text: "Repeat on" });
    let weekdaysChanged = false;
    const weekdays = DAYS.map((name, i) => {
      const weekday = (i + 1) % 7;
      const label = group.createEl("label");
      const input = label.createEl("input", { attr: { type: "checkbox" } });
      const startingDay = civilDate(startDate.value)?.getDay();
      input.checked = original?.repeat?.weekdays?.length
        ? original.repeat.weekdays.includes(weekday) : startingDay === weekday;
      input.addEventListener("change", () => { weekdaysChanged = true; });
      label.createSpan({ text: name.slice(0, 3) });
      return { input, weekday };
    });
    if (!original) startDate.addEventListener("change", () => {
      if (weekdaysChanged) return;
      const weekday = civilDate(startDate.value)?.getDay();
      for (const entry of weekdays) entry.input.checked = entry.weekday === weekday;
    });
    const until = createPickerField(form, { label: "Repeat until (optional)", type: "date", value: original?.repeat?.until });
    const toggleRepeat = () => {
      group.hidden = select.value !== "weekly";
      until.hidden = until.disabled = select.value === "none";
    };
    select.addEventListener("change", toggleRepeat);
    toggleRepeat();
    return () => ({
      type: select.value,
      weekdays: weekdays.filter(({ input }) => input.checked).map(({ weekday }) => weekday),
      until: select.value === "none" ? "" : until.value,
    });
  }

  taskCalendarPicker(parent, selected) {
    const label = parent.createEl("label", { text: "Task calendar" });
    const select = dropdown(label);
    for (const { id, name } of this.plugin.taskStore.calendars) {
      select.createEl("option", { text: name, attr: { value: id } });
    }
    if (selected) select.value = selected;
    return select;
  }

  taskColorPicker(parent, label, initial) {
    const select = dropdown(parent);
    select.setAttribute("aria-label", label);
    for (const [name, value] of taskCalendars.TASK_COLORS) {
      select.createEl("option", { text: name, attr: { value } });
    }
    select.value = initial;
    return select;
  }

  createTaskCalendar(onCreate, creator = null) {
    const dialog = creator?.dialog ?? this.openDialog("New task calendar");
    const panel = creator?.panel ?? dialog;
    if (creator) panel.createEl("p", { text: "Create a task calendar to store your task events." });
    const form = panel.createEl("form", { cls: "eventzoid-event-form" });
    const name = inputField(form, "Name", "text", "");
    name.required = true;
    const used = new Set(this.plugin.taskStore.calendars.map(({ color }) => color.toUpperCase()));
    const options = taskCalendars.TASK_COLORS;
    const colorRow = form.createEl("label", { cls: "eventzoid-task-calendar-row", text: "Color" });
    const dot = colorRow.createSpan({ cls: "eventzoid-source-dot", attr: { "aria-hidden": "true" } });
    const color = this.taskColorPicker(colorRow, "Calendar color", (options.find(([, value]) => !used.has(value)) ?? options[0])[1]);
    const preview = () => dot.style.setProperty("--eventzoid-event-color", color.value);
    color.addEventListener("change", preview);
    preview();
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = dialogs.submit(form, dialog, "Create calendar");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      try {
        const id = await this.plugin.taskStore.create(name.value, color.value);
        await this.plugin.refreshTaskCalendars();
        if (!creator) dialog.close();
        onCreate(id);
      } catch (error) {
        status.setText(error.message || "Could not create the task calendar.");
        save.disabled = false;
      }
    });
    if (!creator) {
      dialog.showModal();
      name.focus();
    }
  }

}

class EventInspector {
  constructor(owner) {
    this.owner = owner;
    this.plugin = owner.plugin;
    this.app = owner.app;
    this.creating = false;
    this.contextRevision = 0;
    this.panel = owner.contentEl.createEl("aside", {
      cls: "eventzoid-event-inspector",
      attr: { id: "eventzoid-inspector-" + randomUUID(), "aria-label": "Event details and notes" },
    });
    this.panel.hidden = true;
    if (owner instanceof DayView || owner instanceof EventZoidView) this.addResizeHandle();
    const toolbar = this.panel.createDiv("eventzoid-inspector-toolbar");
    toolbar.createSpan({ text: "Event details" });
    this.closeButton = toolbar.createEl("button", {
      cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": "Close event panel", title: "Close event panel" },
    });
    setIcon(this.closeButton, "x");
    this.closeButton.addEventListener("click", () => this.hide());
    this.context = this.panel.createDiv("eventzoid-sidebar");
    this.panel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.hide();
    });
  }

  addResizeHandle() {
    const handle = this.panel.createDiv({
      cls: "eventzoid-inspector-resize",
      attr: {
        role: "separator", tabindex: "0", "aria-orientation": "vertical",
        "aria-label": "Resize event details sidebar", "aria-controls": this.panel.id,
      },
    });
    const minPixels = 200, maxPixels = 720;
    const minPercent = 42, maxPercent = 70;
    const currentWidth = () => this.panel.getBoundingClientRect().width;
    const direction = () => this.panel.ownerDocument.defaultView.getComputedStyle(this.panel).direction === "rtl" ? 1 : -1;
    const bounds = () => {
      const { clientWidth } = this.owner.contentEl;
      return {
        min: Math.min(minPixels, clientWidth * minPercent / 100),
        max: Math.min(maxPixels, clientWidth * maxPercent / 100),
      };
    };
    const updateValue = () => {
      const { min, max } = bounds();
      handle.setAttribute("aria-valuemin", String(Math.round(min)));
      handle.setAttribute("aria-valuemax", String(Math.round(max)));
      handle.setAttribute("aria-valuenow", String(Math.round(currentWidth())));
    };
    const resize = (width) => {
      const { min, max } = bounds();
      const next = Math.max(min, Math.min(max, width));
      this.panel.style.setProperty("--eventzoid-inspector-width",
        `clamp(min(${minPixels}px, ${minPercent}%), ${next}px, min(${maxPixels}px, ${maxPercent}%))`);
      updateValue();
    };
    let drag;
    handle.addEventListener("focus", updateValue);
    handle.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      drag = { id: event.pointerId, x: event.clientX, width: currentWidth(), direction: direction() };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (drag?.id === event.pointerId) resize(drag.width + (event.clientX - drag.x) * drag.direction);
    });
    handle.addEventListener("lostpointercapture", () => { drag = null; });
    handle.addEventListener("keydown", (event) => {
      const { min, max } = bounds();
      const step = (event.shiftKey ? 40 : 10) * direction();
      let width;
      switch (event.key) {
        case "ArrowLeft": width = currentWidth() - step; break;
        case "ArrowRight": width = currentWidth() + step; break;
        case "Home": width = min; break;
        case "End": width = max; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      resize(width);
    });
  }

  setContext(event, day, trigger) {
    this.contextRevision++;
    this.subtasks = null;
    this.descriptionEditor = null;
    this.event = event;
    this.day = day;
    this.trigger = trigger;
    this.panel.hidden = false;
    this.renderContext();
    this.closeButton.focus();
  }

  hide(restoreFocus = true) {
    this.contextRevision++;
    this.panel.hidden = true;
    this.event = null;
    this.descriptionEditor = null;
    this.trashDialog?.close();
    if (restoreFocus) {
      const target = this.trigger?.isConnected ? this.trigger : this.owner.scroller;
      target?.focus({ preventScroll: true });
    }
    this.trigger = null;
  }

  dispose() {
    this.disposed = true;
    this.hide(false);
    this.panel.remove();
  }

  refreshGoogleEvent(groups) {
    const current = this.event;
    if (current?.source !== "google") return;
    const group = groups.find(({ source }) => source.id === current.calendarId);
    const event = group?.events.find(({ eventId }) => eventId === current.eventId);
    if (!event) return this.hide(false);
    if (event.etag === current.etag) return;
    this.event = event;
    this.renderContext();
  }

  renderContext() {
    if (this.panel.hidden || this.disposed) return;
    const active = this.panel.ownerDocument.activeElement;
    const editing = this.descriptionEditor?.contains(active);
    this.descriptionTrigger = null;
    this.context.empty();
    if (this.event?.source === "shadow") {
      const { shadowId, occurrence } = this.event;
      if (this.plugin.isTaskHidden(shadowId)) { this.hide(false); return; }
      const entry = this.plugin.taskStore?.entries.get(shadowId);
      if (entry && !entry.record) {
        this.event = this.plugin.unscheduledTaskEvent(entry);
      } else {
        const current = this.plugin.getShadow(shadowId);
        const day = civilDate(this.day);
        this.event = current && visibleShadows([current], day, addDays(day, 1))
          .map((candidate) => this.plugin.decorateLocalEvent(candidate))
          .find((candidate) => !candidate.series || candidate.occurrence === occurrence);
      }
    }
    const event = this.event;
    if (!event) {
      this.context.createEl("p", { cls: "eventzoid-muted", text: "This event is no longer available." });
      return;
    }
    const showFamily = event.taskCalendarId && this.owner.tab !== "tags";
    if (showFamily && event.parentTaskId) this.renderParent(event.parentTaskId);
    const header = this.context.createDiv("eventzoid-sidebar-event");
    if (event.color) header.style.setProperty("--eventzoid-event-color", event.color);
    header.toggleClass("is-shadow", event.source === "shadow" && !event.taskCalendarId);
    header.toggleClass("is-task-event", Boolean(event.taskCalendarId));
    header.createEl("h3", { text: event.taskLabel || event.title });
    const managed = event.taskCalendarId && this.plugin.taskStore.entries.get(event.shadowId);
    const fields = renderEventDetails(header, event, managed?.editableRecord
      ? fields => this.renderTaskDescription(header, fields, event, managed.editableRecord) : null);
    if (editing && active.isConnected) active.focus({ preventScroll: true });
    const project = managed && this.plugin.projects?.find(managed.editableRecord.projectId);
    if (project) this.plugin.projects.shortcut(eventField(fields, "Project"), project);
    const contact = managed && this.plugin.contacts?.find(managed.editableRecord.contactId);
    if (contact) this.plugin.contacts.shortcut(eventField(fields, this.plugin.contacts.kindOf(contact).label), contact);
    if (event.tags?.length && event.taskCalendarId) this.plugin.renderTaskTags(eventField(fields, "Tags"), event.tags);
    if (event.series && managed?.history?.length) {
      const history = header.createEl("details", { cls: "eventzoid-completions" });
      history.createEl("summary", { text: "Completion history · " + managed.history.length });
      for (const log of [...managed.history].reverse()) {
        history.createDiv({ text: log.day + " · " + new Date(log.checkedAt).toLocaleString() });
      }
    }
    this.renderEventActions(event);
    if (event.seriesNoteKey) {
      this.renderNoteSection("This time", event.noteKey, "This occurrence");
      this.renderNoteSection("Series", event.seriesNoteKey, "Series");
    } else {
      this.renderNoteSection("Event notes", event.noteKey, "Event");
    }
    if (showFamily) this.renderSubtasks(event);
  }

  renderTaskDescription(header, fields, event, record) {
    if (this.descriptionEditor) {
      header.append(this.descriptionEditor);
      return;
    }
    const text = event.description ?? "";
    const populated = Boolean(text.trim());
    const row = populated ? eventField(fields, "Description", "eventzoid-description-row") : header;
    if (populated) row.createDiv({ cls: "eventzoid-description", text });
    const label = populated ? "Edit description" : "Add description";
    const trigger = row.createEl("button", {
      cls: "eventzoid-description-action", attr: { type: "button", title: label, "aria-label": label },
    });
    setIcon(trigger, populated ? "pencil" : "plus");
    if (!populated) trigger.createSpan({ text: label });
    this.descriptionTrigger = trigger;
    trigger.addEventListener("click", () => {
      const editor = this.descriptionEditor = header.createDiv("eventzoid-description-editor");
      const occurrence = event.series ? event.occurrence : null;
      if (occurrence) editor.createSpan({ cls: "eventzoid-muted",
        text: record.exceptions?.[occurrence] ? "This occurrence only" : "Series description" });
      const field = editor.createEl("textarea", { attr: {
        rows: "3", "aria-label": "Task description", placeholder: "Description",
      } });
      field.value = text;
      const actions = editor.createDiv("eventzoid-description-actions");
      const cancel = actions.createEl("button", { cls: "eventzoid-description-action", text: "Cancel", attr: { type: "button" } });
      const save = actions.createEl("button", { cls: "eventzoid-cta is-compact", text: "Save", attr: { type: "button" } });
      const close = () => {
        if (this.descriptionEditor !== editor) return;
        this.descriptionEditor = null;
        this.renderContext();
        this.descriptionTrigger?.focus({ preventScroll: true });
      };
      const submit = async () => {
        if (field.readOnly || this.descriptionEditor !== editor) return;
        const description = field.value.trim();
        if (description === text.trim()) return close();
        field.readOnly = cancel.disabled = save.disabled = true;
        try {
          await this.plugin.taskStore.editDescription(record, occurrence, description);
          await this.plugin.refreshTaskCalendars();
          close();
        } catch (error) {
          field.readOnly = cancel.disabled = save.disabled = false;
          new Notice(error.message);
          if (field.isConnected) field.focus();
        }
      };
      cancel.addEventListener("click", close);
      save.addEventListener("click", submit);
      editor.addEventListener("keydown", key => {
        if (key.isComposing) return;
        if (key.key === "Escape") {
          key.preventDefault();
          key.stopPropagation();
          if (!field.readOnly) close();
        } else if (key.key === "Enter" && (key.metaKey || key.ctrlKey)) {
          key.preventDefault();
          key.stopPropagation();
          submit();
        }
      });
      this.renderContext();
      field.focus();
    });
  }

  renderParent(id) {
    const entry = this.plugin.taskStore.entries.get(id);
    if (!entry || !this.plugin.isTaskCalendarVisible(entry.calendar)) return;
    const parent = this.plugin.relatedTaskEvent(entry, civilDate(this.day));
    if (!parent) return;
    const section = this.context.createEl("section", { cls: "eventzoid-subtasks eventzoid-parent-task",
      attr: { "aria-label": "Parent task" } });
    section.createEl("h4", { text: "Parent task" });
    const list = section.createDiv("eventzoid-day-task-list");
    new taskList.TaskList(this.owner, list, () => this.renderContext(), section,
      { deferComposer: true, inspector: true, parentOnly: true }).render([parent], this.day);
  }

  renderSubtasks(event) {
    const children = this.plugin.includeDaySubtasks([event], civilDate(this.day)).slice(1);
    if (!children.length) return;
    const section = this.context.createEl("section", { cls: "eventzoid-subtasks", attr: { "aria-label": "Subtasks" } });
    section.createDiv("eventzoid-note-toolbar").createEl("h4", { text: "Subtasks" });
    if (!this.subtasks) {
      const list = section.createDiv("eventzoid-day-task-list");
      this.subtasks = new taskList.TaskList(this.owner, list, () => this.renderContext(), section,
        { deferComposer: true, inspector: true });
    } else {
      section.append(this.subtasks.element);
    }
    this.subtasks.render(children, this.day);
  }

  renderEventActions(event) {
    const actions = [];
    if (typeof event.meeting === "string" && /^https:\/\//i.test(event.meeting)) {
      actions.push({
        icon: "video", label: "Join meeting",
        run: () => openBrowser(event.meeting).catch(() => new Notice("Could not open the meeting link.")),
      });
    }
    if (this.plugin.canReschedule(event)) {
      actions.push({
        icon: "calendar-clock", label: "Reschedule",
        run: (click) => this.plugin.openRescheduleDialog(this.panel, event, event, { initiator: click.currentTarget }),
      });
    }
    if (event.taskCalendarId) {
      actions.push({
        icon: "file-text", label: "Open task",
        run: () => this.plugin.openTaskSource(event.shadowId).catch(() => new Notice("Could not open the task note.")),
      });
    }
    if (event.source === "google") {
      if (event.googleLink) {
        actions.push({
          icon: "external-link", label: "Open in Google Calendar",
          run: () => openBrowser(event.googleLink).catch(() => new Notice("Could not open the Google Calendar event.")),
        });
      }
      if (this.plugin.canEditGoogleEvent(event)) {
        actions.push({
          icon: "pencil", label: "Edit Google event",
          run: () => this.plugin.eventEditorFor(this.owner).editGoogleDetails(event),
        }, {
          icon: "trash-2", label: "Delete Google event", destructive: true,
          run: () => this.plugin.eventEditorFor(this.owner).confirmDeleteGoogleEvent(event),
        });
      }
    }
    if (event.taskCalendarId && !event.series && (!event.taskDone || event.taskCancelled)) {
      actions.push({
        icon: event.taskCancelled ? "undo-2" : "circle-slash",
        label: event.taskCancelled ? "Restore task" : "Cancel task",
        run: async () => {
          try {
            await this.plugin.taskStore.setCancelled(event.shadowId, !event.taskCancelled);
            await this.plugin.refreshTaskCalendars();
          } catch (error) { new Notice(error.message); }
        },
      });
    }
    if (event.source === "shadow") {
      const label = event.taskCalendarId ? "task event" : "shadow event";
      actions.push({
        icon: "pencil", label: "Edit " + label,
        run: () => this.plugin.eventEditorFor(this.owner).chooseScope(event, "edit"),
      }, {
        icon: "trash-2", label: "Delete " + label, destructive: true,
        run: () => this.plugin.eventEditorFor(this.owner).chooseScope(event, "delete"),
      });
    }
    if (!actions.length) return;
    const toolbar = this.context.createDiv({
      cls: "eventzoid-sidebar-event-actions", attr: { role: "group", "aria-label": "Event actions" },
    });
    for (const { icon, label, destructive, run } of actions) {
      const button = toolbar.createEl("button", {
        cls: "eventzoid-sidebar-event-action" + (destructive ? " is-destructive" : ""),
        attr: { type: "button", "aria-label": label, title: label },
      });
      setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
      // Keep just the verb visible. The tooltip and accessible name identify the target.
      if (!destructive) button.createSpan({ cls: "eventzoid-action-label", text: label.split(" ")[0] });
      button.addEventListener("click", run);
    }
  }

  renderNoteSection(title, eventKey, type) {
    const recurring = type !== "Event";
    const section = this.context.createEl("section", { attr: { "aria-label": title } });
    const toolbar = section.createDiv("eventzoid-note-toolbar");
    toolbar.createEl("h4", { text: title });
    const add = toolbar.createEl("button", {
      cls: "eventzoid-cta",
      attr: { type: "button", "aria-label": "New note · " + title },
    });
    if (this.event.taskCalendarId) {
      setIcon(add.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
      add.createSpan({ text: recurring ? "Note" : "New note" });
    } else {
      add.setText(recurring ? "+ Note" : "New note");
    }
    add.disabled = this.creating;
    add.addEventListener("click", async () => {
      if (this.creating) return;
      this.creating = true;
      const { day, event, contextRevision } = this;
      this.renderContext();
      try {
        const file = await this.plugin.createDatedNote(day, eventKey, type);
        if (day === this.day && contextRevision === this.contextRevision && event?.noteKey === this.event?.noteKey) {
          await this.openNote(file, true);
        }
      } catch {
        new Notice("Could not create the note.");
      } finally {
        this.creating = false;
        this.renderContext();
      }
    });
    const notes = this.plugin.notesFor(this.day, eventKey);
    if (!notes.length) {
      section.createEl("p", { cls: "eventzoid-muted", text: "No notes yet." });
      return;
    }
    const list = section.createEl("ul", { cls: "eventzoid-sidebar-note-list" });
    for (const note of notes) {
      const row = list.createEl("li");
      const button = row.createEl("button", { cls: "eventzoid-sidebar-note-open", attr: { type: "button", title: note.basename } });
      setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), "file-text");
      button.createSpan({ cls: "eventzoid-sidebar-note-name", text: note.basename });
      button.addEventListener("click", () => this.openNote(note));
      const label = "Move " + note.basename + " to Trash";
      const remove = row.createEl("button", {
        cls: "eventzoid-sidebar-note-delete", attr: { type: "button", "aria-label": label, title: label },
      });
      setIcon(remove, "trash-2");
      remove.addEventListener("click", () => this.confirmNoteTrash(note)
        .catch(() => new Notice("Could not open the Trash confirmation.")));
    }
  }

  async confirmNoteTrash(note) {
    const path = note.path;
    this.trashDialog?.close();
    const modal = dialogs.create(this.panel, "Move note to Trash?");
    modal.addClass("is-compact");
    this.trashDialog = modal;
    modal.addEventListener("close", () => { if (this.trashDialog === modal) this.trashDialog = null; });
    modal.createEl("p", { text: path });
    const { actions, cancel } = dialogs.footer(modal, modal);
    const move = actions.createEl("button", { text: "Move to Trash", cls: "mod-warning", attr: { type: "button" } });
    move.addEventListener("click", async () => {
      const { vault } = this.app;
      if (note.path !== path || vault.getFileByPath(path) !== note) {
        modal.close();
        new Notice("This note has moved or is already gone.");
        return;
      }
      move.disabled = true;
      try {
        await vault.trash(note, true);
        modal.close();
      } catch {
        new Notice("Could not move the note to Trash.");
        move.disabled = false;
      }
    });
    modal.showModal();
    cancel.focus();
  }

  async openNote(file, isNew = false) {
    if (this.disposed || this.panel.hidden) return;
    this.contextRevision++;
    try {
      await this.plugin.openNoteBeside(file, this.owner.leaf, isNew, { newTab: true });
    } catch {
      new Notice("Could not open the note in Obsidian’s editor.");
    }
  }
}

module.exports = class EventZoidPlugin extends Plugin {
  async onload() {
    this.mobile = Boolean(Platform?.isMobile);
    const data = (await this.loadData()) ?? {};
    this.applySettings(data);
    this.showPrivateTaskCalendars = false;
    this.stateWrites = Promise.resolve();
    if (!this.mobile) {
      this.weather = new Weather();
      this.llama = new LlamaClient();
    }
    this.notes = new Map();
    this.noteEditors = new WeakMap();
    if (!this.mobile) this.google = new GoogleCalendar(this.app.secretStorage);
    this.habits = new RoutineStore(this.app.vault, (path) => this.ensureNoteFolder(path));
    this.taskStore = new taskCalendars.TaskCalendarStore(this.app.vault, (path) => this.ensureNoteFolder(path), calendar,
      () => ({ taskFormat: "dataview", automaticDates: true }));
    this.stopped = false;
    this.noteTasks = new noteTasks.NoteTasks(this.app, taskCalendars.taskText, () => {
      if (this.stopped) return;
      globalThis.clearTimeout(this.inboxRefresh);
      this.inboxRefresh = globalThis.setTimeout(() => {
        for (const { view } of this.app.workspace.getLeavesOfType(INBOX_VIEW_TYPE)) {
          if (view instanceof InboxView && view.tab !== "upcoming") view.render();
        }
      }, 80);
    });
    const indexTasks = (file, cache, text) => this.noteTasks.index(file, cache, text)
      .catch(error => console.error("EventZoid could not index", file.path, error));

    if (this.mobile) {
      this.registerTaskViews();
      this.registerView(SCRATCH_VIEW_TYPE, leaf => new ScratchView(leaf, this));
      this.projects = new projects.Projects(this, data.projects);
      this.contacts = new contacts.Contacts(this, data.contacts);
      this.addCommand({ id: "scratch", name: "Open Memo", callback: () => this.openMode(SCRATCH_VIEW_TYPE) });
      this.addCommand({ id: "scratch-new", name: "New memo", callback: () => this.openNewScratchNote() });
      this.addRibbonIcon("notebook-pen", "Open EventZoid Memo", () => this.openMode(SCRATCH_VIEW_TYPE));
      this.addCommand({ id: "inbox", name: "Open Inbox", callback: () => this.openInbox() });
      this.addCommand({ id: "task-new", name: "New task", callback: () => this.openInbox({ focusTask: true }) });
      this.addCommand({ id: "day", name: "Open Day", callback: () => this.openDay() });
      this.addRibbonIcon("inbox", "Open EventZoid Inbox", () => this.openInbox());
      this.addRibbonIcon("calendar-1", "Open EventZoid Day", () => this.openDay());
    } else {
      await this.registerDesktop(data);
    }

    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      this.app.workspace.detachLeavesOfType(LEGACY_NOTES_VIEW_TYPE);
      const files = this.app.vault.getMarkdownFiles();
      for (const file of files) this.indexNote(file);
      // Bound concurrent reads when opening a large vault.
      const scan = async () => {
        for (let i = 0; i < files.length && !this.stopped; i += 16) {
          await Promise.all(files.slice(i, i + 16).map(file => indexTasks(file)));
        }
      };
      void scan();
      this.redraw();
      // Wait for restored tabs before choosing today. Resuming the app or
      // switching from Inbox should leave a manually selected date alone.
      if (this.mobile) {
        return this.openDay(dateKey(new Date())).catch(error => {
          console.error("EventZoid could not open Day on startup", error);
          new Notice("Could not open EventZoid Day. Try the Open Day command.");
        });
      }
    });
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      indexTasks(file, cache, _data);
      if (this.indexNote(file, cache)) this.redraw();
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!(file instanceof TFile)) return;
      this.noteTasks.forget(file, oldPath);
      if (file.extension === "md") indexTasks(file);
      const previous = this.notes.get(oldPath);
      this.notes.delete(oldPath);
      const isMarkdown = file.extension.toLowerCase() === "md";
      // A rename keeps the frontmatter, and Obsidian may not have a cache entry at the new path yet.
      if (previous && isMarkdown) this.notes.set(file.path, { ...previous, file });
      if (previous || (isMarkdown && this.indexNote(file))) this.redraw();
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      this.noteTasks.forget(file);
      if (this.notes.delete(file.path)) this.redraw();
    }));
    const refreshTasks = (file, oldPath) => {
      if (taskCalendars.isTaskCalendarPath(file.path) || taskCalendars.isTaskCalendarPath(oldPath)
        || file.path === taskCalendars.TASK_FOLDER || oldPath === taskCalendars.TASK_FOLDER) {
        this.refreshTaskCalendars().catch((error) => console.error("EventZoid could not read task calendars", error));
      }
    };
    for (const event of ["create", "modify", "rename", "delete"]) this.registerEvent(this.app.vault.on(event, refreshTasks));
    await this.refreshTaskCalendars().catch((error) => console.error("EventZoid could not read task calendars", error));
  }

  mobileMenu(toolbar, current) {
    const button = toolbar.createEl("button", {
      cls: "clickable-icon eventzoid-mobile-menu",
      attr: { type: "button", "aria-label": "EventZoid views", "aria-haspopup": "menu" },
    });
    setIcon(button, "layout-grid");
    button.addEventListener("click", () => {
      const menu = new Menu();
      for (const [label, icon, open] of [
        ["Day", "calendar-1", () => this.openDay()],
        ["Inbox", "inbox", () => this.openInbox()],
        ["Memo", "notebook-pen", () => this.openMode(SCRATCH_VIEW_TYPE)],
        ["Projects", "folder-kanban", () => this.projects.open()],
        ["Contacts", "contact", () => this.contacts.open()],
      ]) {
        menu.addItem(item => item.setTitle(label).setIcon(icon).setChecked(label === current)
          .onClick(() => open().catch(() => new Notice("Could not open " + label + "."))));
      }
      const rect = button.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom });
    });
  }

  registerTaskViews() {
    this.registerView(DAY_VIEW_TYPE, (leaf) => new DayView(leaf, this));
    this.registerView(INBOX_VIEW_TYPE, (leaf) => new InboxView(leaf, this));
  }

  async registerDesktop(data) {
    this.registerView(VIEW_TYPE, (leaf) => new EventZoidView(leaf, this));
    this.registerView(SCRATCH_VIEW_TYPE, (leaf) => new ScratchView(leaf, this));
    this.registerTaskViews();
    this.projects = new projects.Projects(this, data.projects);
    this.contacts = new contacts.Contacts(this, data.contacts);
    brainDump.register(this);
    home.register(this);
    await integrations.register(this);
    this.addCommand({ id: "open", name: "Open week view", callback: () => this.openWeek() });
    this.addCommand({ id: "scratch", name: "Open Memo", callback: () => this.openMode(SCRATCH_VIEW_TYPE) });
    this.addCommand({ id: "scratch-new", name: "New memo", callback: () => this.openNewScratchNote() });
    this.addCommand({ id: "day", name: "Open Day", callback: () => this.openDay() });
    this.addCommand({
      id: "inbox", name: "Open Inbox and focus quick add",
      callback: () => this.openInbox({ focusTask: true }),
    });
    this.addCommand({ id: "task-new", name: "New task event", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) this.eventEditorFor(leaf.view).editEvent();
    } });
    this.addCommand({ id: "google-new", name: "New Google event", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) leaf.view.openAddEvent("google");
    } });
    this.addCommand({ id: "google", name: "Google Calendar sign-in", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) leaf.view.openAccount();
    } });
    this.addRibbonIcon("calendar-days", "Open EventZoid", () => this.openWeek());
    this.addRibbonIcon("notebook-pen", "Open EventZoid Memo", () => this.openMode(SCRATCH_VIEW_TYPE));
    this.addRibbonIcon("calendar-1", "Open EventZoid Day", () => this.openDay());
    this.addRibbonIcon("inbox", "Open EventZoid Inbox", () => this.openInbox());
    this.workspaceManager = workspaces.registerWorkspaces(this);
  }

  onunload() {
    this.stopped = true;
    globalThis.clearTimeout(this.inboxRefresh);
    this.rescheduleDialog?.close();
    this.rescheduleDialog = null;
    this.reschedulePreview = null;
    this.dumpModal?.close();
    this.workspaceManager?.dispose();
    this.google?.dispose();
    this.zoho?.reset();
  }

  eventEditorFor(view) { return view.eventEditor ??= new EventEditor(view); }

  openWeek() { return this.openMode(VIEW_TYPE); }

  openDay(day, origin) { return this.openMode(DAY_VIEW_TYPE, origin, day); }

  async openInbox({ focusTask = false, tag } = {}) {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(INBOX_VIEW_TYPE)[0] ??
      (this.mobile ? workspace.getLeaf("tab") : workspace.getRightLeaf(false));
    if (!leaf) return;
    if (leaf.getViewState().type !== INBOX_VIEW_TYPE) await leaf.setViewState({ type: INBOX_VIEW_TYPE, active: true });
    await workspace.revealLeaf(leaf);
    if (this.mobile || focusTask || tag) {
      await leaf.loadIfDeferred();
      if (leaf.view instanceof InboxView) {
        workspace.setActiveLeaf(leaf, { focus: false });
        if (tag) leaf.view.showTag(tag);
        else if (focusTask) leaf.view.focusTaskInput();
        else leaf.view.selectTab("inbox");
      }
    }
  }

  async openNewScratchNote(origin) {
    if (this.openingScratchNote) return;
    this.openingScratchNote = true;
    try {
      const leaf = await this.openMode(SCRATCH_VIEW_TYPE, origin);
      if (!(leaf.view instanceof ScratchView)) throw new Error("Memo view is unavailable.");
      await leaf.view.createNote();
    } catch {
      new Notice("Could not open a new memo.");
    } finally {
      this.openingScratchNote = false;
    }
  }

  async openMode(type, origin, day) {
    const { workspace } = this.app;
    let [leaf] = workspace.getLeavesOfType(type);
    const existing = Boolean(leaf);
    if (!leaf) {
      if (origin) workspace.setActiveLeaf(origin, { focus: false });
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type, active: true, ...(day && { state: { day } }) });
    }
    await workspace.revealLeaf(leaf);
    if (existing && type === DAY_VIEW_TYPE) {
      await leaf.loadIfDeferred();
      if (leaf.view instanceof DayView && (!this.mobile || leaf.view.loadedDay !== (day ?? leaf.view.key))) {
        await leaf.view.showDay(day ?? leaf.view.key);
      }
    }
    if (type === SCRATCH_VIEW_TYPE) await leaf.loadIfDeferred();
    workspace.setActiveLeaf(leaf, { focus: !this.mobile });
    return leaf;
  }

  async showEventNotes(event, day, leaf, trigger) {
    const view = leaf.view;
    if (!(view instanceof EventZoidView || view instanceof DayView || view instanceof InboxView || view instanceof projects.DirectoryView || view instanceof home.HomeView)
      || !view.contentEl.isConnected) return;
    view.eventInspector ??= new EventInspector(view);
    view.eventInspector.setContext(event, day ?? dateKey(new Date()), trigger);
  }

  rightNotePane(origin) {
    const { workspace } = this.app;
    const originEl = origin.view.containerEl;
    const from = originEl.getBoundingClientRect();
    if (!from.width || !from.height) return null;

    const root = origin.getRoot();
    let nearest = null;
    let nearestLeft = Infinity;
    let bestOverlap = 0;
    const consider = (leaf) => {
      if (leaf.parent === origin.parent || leaf.getRoot() !== root) return;
      const el = leaf.view.containerEl;
      if (el.ownerDocument !== originEl.ownerDocument) return;
      const bounds = el.getBoundingClientRect();
      if (!bounds.width || bounds.left < from.right - 1) return;
      const overlap = Math.min(from.bottom, bounds.bottom) - Math.max(from.top, bounds.top);
      if (overlap <= 0 || bounds.left > nearestLeft || (bounds.left === nearestLeft && overlap <= bestOverlap)) return;
      nearest = leaf;
      nearestLeft = bounds.left;
      bestOverlap = overlap;
    };
    if (root === workspace.rootSplit) workspace.iterateRootLeaves(consider);
    else workspace.iterateAllLeaves(consider);
    return nearest;
  }

  async openNoteBeside(file, origin, isNew, { newTab = false } = {}) {
    const { workspace } = this.app;
    const markdownLeaves = workspace.getLeavesOfType("markdown");
    const group = origin.parent;
    let leaf;
    let alreadyOpen = false;
    if (newTab) {
      const right = this.rightNotePane(origin);
      if (right) {
        leaf = markdownLeaves.find((candidate) => candidate.parent === right.parent &&
          (candidate.view.file?.path ?? candidate.getViewState().state?.file) === file.path);
        alreadyOpen = Boolean(leaf);
        if (!leaf) {
          workspace.setActiveLeaf(right, { focus: false });
          leaf = workspace.getLeaf("tab");
        }
      } else {
        leaf = workspace.createLeafBySplit(origin, "vertical", false);
      }
    } else {
      const previous = this.noteEditors.get(group);
      leaf = previous?.leaf;
      if (!markdownLeaves.includes(leaf) || leaf.view.file !== previous.file || (leaf.getViewState().pinned && previous.file !== file)) {
        const companion = [VIEW_TYPE, DAY_VIEW_TYPE].some((type) => workspace.getLeavesOfType(type).includes(origin));
        leaf = companion ? workspace.createLeafBySplit(origin, "vertical") : workspace.getLeaf("tab");
      }
    }
    if (!alreadyOpen) await leaf.openFile(file, { active: true, state: { mode: "source" } });
    if (!newTab) this.noteEditors.set(group, { leaf, file });
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    if (!alreadyOpen && leaf.view instanceof MarkdownView) {
      const { editor } = leaf.view;
      if (isNew) editor.setCursor(editor.lastLine(), 0);
      editor.focus();
    }
  }

  weekViews() {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((leaf) => leaf.view).filter((view) => view instanceof EventZoidView && view.heading);
  }

  dayViews() {
    return this.app.workspace.getLeavesOfType(DAY_VIEW_TYPE)
      .map((leaf) => leaf.view).filter((view) => view instanceof DayView);
  }

  openDayDates() {
    return new Set(this.dayViews().map(({ loadedDay }) => loadedDay).filter(Boolean));
  }

  refreshDayHighlights() {
    const openDays = this.openDayDates();
    for (const view of this.weekViews()) view.updateDayHighlights(openDays);
  }

  redraw() {
    this.projects?.refresh();
    this.contacts?.refresh?.();
    for (const view of this.homeViews?.() ?? []) {
      view.render();
      view.eventInspector?.renderContext();
    }
    if (this.isTaskHidden(this.rescheduleTaskId)) {
      this.reschedulePreview = null;
      this.rescheduleDialog?.close();
    }
    if (this.isTaskHidden(this.eventDrag?.event.shadowId)) this.eventDrag = null;
    for (const view of this.weekViews()) {
      view.eventEditor?.closeHiddenTaskDialog();
      view.render();
      view.refreshSearchResults?.();
      view.eventInspector?.renderContext();
    }
    for (const view of this.dayViews()) {
      view.eventEditor?.closeHiddenTaskDialog();
      view.renderAllDayEvents();
      view.eventInspector?.renderContext();
    }
    for (const { view } of this.app.workspace.getLeavesOfType(INBOX_VIEW_TYPE)) {
      if (!(view instanceof InboxView)) continue;
      view.eventEditor?.closeHiddenTaskDialog();
      view.render();
      view.eventInspector?.renderContext();
    }
  }

  reloadGoogle() {
    return Promise.all([...this.weekViews(), ...this.dayViews(), ...(this.homeViews?.() ?? [])].map((view) => view.reloadGoogle()));
  }

  clearGoogle() {
    for (const view of [...this.weekViews(), ...this.dayViews(), ...(this.homeViews?.() ?? [])]) {
      view.eventInspector?.refreshGoogleEvent([]);
    }
    return this.reloadGoogle();
  }

  async fetchGoogleGroups(first, after, calendars) {
    const visible = calendars.filter((source) => googleCalendarVisible(source, this.googleVisibility));
    const groups = await this.google.weekEvents(first, after, visible);
    return groups.map(({ source, items }) => ({
      source, events: items.map((item) => normalizeGoogleEvent(item, source)).filter(Boolean),
    }));
  }

  visibleGoogleEvents(groups) {
    return groups.filter(({ source }) => googleCalendarVisible(source, this.googleVisibility))
      .flatMap(({ events }) => events);
  }

  canReschedule(event) {
    return !event.taskUnscheduled && !this.isTaskHidden(event.shadowId) && (event.source === "shadow" || (event.source === "google" && event.calendarWritable && event.timeWritable
      && Boolean(event.etag) && this.google.canCreateEvents()));
  }

  canEditGoogleEvent(event) {
    return Boolean(event.calendarId && event.eventId && event.source === "google" && this.canReschedule(event));
  }

  updateGoogleInspectors(event, updated) {
    for (const view of [...this.weekViews(), ...this.dayViews()]) {
      const inspector = view.eventInspector;
      if (inspector?.event?.source !== "google" || inspector.event.calendarId !== event.calendarId || inspector.event.eventId !== event.eventId) continue;
      if (updated) {
        inspector.event = updated;
        inspector.renderContext();
      } else {
        inspector.hide(false);
      }
    }
  }

  previewEvents(events, includeAllDay) {
    const preview = this.reschedulePreview;
    if (!preview) return events;
    const remaining = events.filter((event) => event.noteKey !== preview.event.noteKey);
    return preview.next.allDay && !includeAllDay ? remaining : [...remaining, preview.next];
  }

  updateReschedulePreview(event, next, dropDay) {
    this.reschedulePreview = next ? { event, next: { ...event, ...next, isReschedulePreview: true }, dropDay } : null;
    if (!this.app?.workspace) return;
    for (const view of this.weekViews()) view.render();
    for (const view of this.dayViews()) view.renderAllDayEvents();
  }

  occurrenceNotesExist(event) {
    const key = event.seriesNoteKey;
    if (!key) return false;
    const prefix = key.slice(0, -1) + ",";
    return [...this.notes?.values() ?? []].some((note) => note.eventKey?.startsWith(prefix));
  }

  shadowSeriesChange(event, next, series = this.getShadow(event.shadowId)) {
    if (Object.keys(series?.exceptions ?? {}).length) {
      return { reason: "This series contains edited or skipped dates. Change just this event." };
    }
    const change = shiftShadowSeries(series, event, next);
    if (!change) return { reason: "This repeat pattern cannot safely be changed as a series." };
    if (change.anchorsChange && this.occurrenceNotesExist(event)) {
      return { reason: "Individual occurrences have linked notes. Change just this event to keep them linked." };
    }
    return change;
  }

  googleSeriesChange(event, next, master) {
    if (!master) return { reason: "Could not read the Google series." };
    if (event.startMs < Date.now() || next.startMs < Date.now()) {
      return { reason: "This change would alter Google series history. Change just this event." };
    }
    if (!event.allDay && master.start?.timeZone !== displayZone) {
      return { reason: "This series uses a different time zone. Change just this event here." };
    }
    const day = (ms) => civilIndex(new Date(ms));
    const shift = day(next.startMs) - day(event.startMs);
    const recurrence = googleSeriesRule(master.recurrence, shift);
    if (!recurrence) return { reason: "This Google repeat rule cannot safely be shifted as a series." };
    if (next.startMs !== event.startMs && this.occurrenceNotesExist(event)) {
      return { reason: "Individual occurrences have linked notes. Change just this event to keep them linked." };
    }
    return { recurrence };
  }

  async applyReschedule(event, next, scope, checkedMaster = null) {
    if (event.source === "zoho") throw new Error("Zoho Calendar is read-only.");
    if (event.source === "shadow") {
      if (event.series && scope === "series") return this.rescheduleShadowSeries(event, next);
      return this.saveShadow(event, event.series ? "occurrence" : "series", next, readRepeat(null, next));
    }
    if (scope === "series" && event.series) {
      const current = await this.google.masterForReschedule(event);
      if (current.etag !== checkedMaster?.etag) throw new Error("The Google series changed. Refresh and try again.");
      const change = this.googleSeriesChange(event, next, current);
      if (change.reason) throw new Error(change.reason);
      await this.google.reschedule({ ...event, eventId: current.id, etag: current.etag },
        googleEventTimes({ ...next, startZone: current.start?.timeZone, endZone: current.end?.timeZone }, displayZone), change.recurrence);
    } else {
      await this.google.reschedule(event, googleEventTimes(next, displayZone));
    }
    await this.reloadGoogle();
  }

  openRescheduleDialog(parent, event, proposed = event, options = {}) {
    if (!this.canReschedule(event)) return;
    this.rescheduleDialog?.close();
    const gesture = Boolean(options.position);
    const action = options.boundary ? (event.series ? "Change repeating event duration" : "Change event duration")
      : (event.series ? "Reschedule repeating event" : "Reschedule event");
    let busy = false;
    const dialog = dialogs.create(parent, action, () => !busy);
    this.rescheduleDialog = dialog;
    this.rescheduleTaskId = event.taskCalendarId ? event.shadowId : null;
    if (gesture) {
      dialog.addClass("eventzoid-reschedule-popup");
      dialog.addClass("is-compact");
    }
    let googleMaster = null;
    let masterPending = false;
    let masterReason = "";
    dialog.addEventListener("close", () => {
      if (this.rescheduleDialog !== dialog) return;
      this.rescheduleDialog = null;
      this.rescheduleTaskId = null;
      if (gesture) this.updateReschedulePreview(event, null);
      const initiator = options.initiator;
      if (initiator?.isConnected) initiator.focus();
      else if (gesture) this.app?.workspace && this.focusRescheduledEvent(event);
    });
    dialog.createEl("p", { text: event.title });
    if (event.source === "google") {
      dialog.createEl("p", { text: "Saves to " + event.calendar + " without guest update emails.", cls: "eventzoid-muted" });
    }
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const field = options.boundary || "start";
    const original = new Date(event[field + "Ms"]);
    let dateInput;
    let timeInput;
    if (!gesture) {
      dateInput = createPickerField(form, {
        label: "New " + field + " date", type: "date", value: dateKey(new Date(proposed[field + "Ms"])), attr: { required: "" },
      });
      if (!event.allDay) {
        timeInput = createPickerField(form, {
          label: "New " + field + " time", type: "time", value: clock(proposed[field + "Ms"]),
          attr: { required: "", ...(options.boundary && { step: "900" }) },
          durationFor: field === "end" ? (time) => (dateAndTime(dateInput.value + "T" + time) - event.startMs) / 60000 : undefined,
        });
      }
    }
    const preview = form.createEl("p", { cls: "eventzoid-muted", attr: { "aria-live": "polite" } });
    const reason = form.createEl("p", { cls: "eventzoid-muted eventzoid-series-reason", attr: { "aria-live": "polite" } });
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const actions = form.createDiv("eventzoid-dialog-actions");
    const cancel = actions.createEl("button", { text: "Cancel", attr: { type: "button" } });
    const entire = event.series ? actions.createEl("button", { text: "All events in series", attr: { type: "button" } }) : null;
    const one = actions.createEl("button", {
      text: event.series ? "Only this event" : options.boundary ? "Save duration" : "Reschedule",
      cls: "eventzoid-cta", attr: { type: "submit" },
    });
    const read = () => {
      if (!dateInput) return proposed;
      const minute = timeInput ? minutesOfDay(timeInput.value) : null;
      if (!options.boundary) return moveEventToDay(event, dateKey(original), dateInput.value, minute);
      const day = civilDate(dateInput.value);
      if (!day || !Number.isFinite(minute)) return null;
      const minutes = (civilIndex(day) - civilIndex(original)) * 1440 + minute - clockMinutes(original);
      return resizeTimedEvent(event, options.boundary, minutes);
    };
    const closeButton = dialog.querySelector?.('button[aria-label="Close"]');
    const refresh = () => {
      const next = read();
      const changed = next && (next.startMs !== event.startMs || next.endMs !== event.endMs);
      preview.setText(next ? eventWhen(next) : options.boundary
        ? "Use a valid local time and keep at least 15 minutes." : "Choose a valid date and time.");
      one.disabled = !changed || busy;
      reason.hidden = true;
      if (entire) {
        const problem = masterPending ? "Checking the Google series…" : masterReason || (next && (event.source === "shadow"
          ? this.shadowSeriesChange(event, next).reason : this.googleSeriesChange(event, next, googleMaster).reason));
        entire.disabled = !changed || busy || Boolean(problem);
        reason.hidden = !problem;
        reason.setText(problem || "");
      }
    };
    const commit = async (scope) => {
      if (busy || (scope === "series" ? entire?.disabled : one.disabled)) return;
      const next = read();
      if (!next) return;
      busy = cancel.disabled = true;
      if (closeButton) closeButton.disabled = true;
      refresh();
      try {
        await this.applyReschedule(event, next, scope, googleMaster);
        busy = false;
        dialog.close();
        new Notice(scope === "series" ? "Series updated." : options.boundary ? "Event duration updated." : "Event rescheduled.");
      } catch (error) {
        status.setText(error.message || "Could not save this event change.");
        busy = cancel.disabled = false;
        if (closeButton) closeButton.disabled = false;
        if (event.source === "google") {
          await this.reloadGoogle();
          one.disabled = true;
          if (entire) entire.disabled = true;
        } else refresh();
      }
    };
    form.addEventListener("input", refresh);
    cancel.addEventListener("click", () => { if (!busy) dialog.close(); });
    form.addEventListener("submit", (e) => { e.preventDefault(); return commit("occurrence"); });
    entire?.addEventListener("click", () => commit("series"));
    if (entire && event.source === "google") {
      if (event.startMs < Date.now()) masterReason = "This change would alter Google series history. Change just this event.";
      else {
        masterPending = true;
        this.google.masterForReschedule(event).then((master) => {
          googleMaster = master;
        }).catch((error) => { masterReason = error.message || "Could not check the Google series."; })
          .finally(() => { masterPending = false; if (dialog.open) refresh(); });
      }
    }
    refresh();
    dialog.showModal();
    if (gesture) {
      const position = options.position;
      const win = dialog.ownerDocument?.defaultView;
      const bounds = dialog.getBoundingClientRect?.();
      if (win && bounds && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        const x = Math.max(12, Math.min(win.innerWidth - bounds.width - 12, position.x + 12));
        const y = Math.max(12, Math.min(win.innerHeight - bounds.height - 12, position.y + 12));
        dialog.style.left = x + "px";
        dialog.style.top = y + "px";
      }
      this.updateReschedulePreview(event, proposed, options.dropDay);
      cancel.focus?.();
    }
  }

  focusRescheduledEvent(event) {
    for (const view of [...this.weekViews(), ...this.dayViews()]) {
      const card = [...view.contentEl.querySelectorAll("[data-eventzoid-focus-key]")]
        .find((button) => button.dataset.eventzoidFocusKey === event.noteKey);
      if (card) { card.focus({ preventScroll: true }); return; }
    }
    this.weekViews()[0]?.scroller?.focus({ preventScroll: true });
  }

  renderTaskTags(parent, tags) {
    const links = parent.createSpan("eventzoid-task-tags");
    for (const tag of tags) {
      const link = links.createEl("button", { cls: "eventzoid-task-tag", text: "#" + tag,
        attr: { type: "button", title: "Show tasks tagged #" + tag } });
      link.addEventListener("click", (click) => {
        click.stopPropagation();
        this.openInbox({ tag }).catch(() => new Notice("Could not open tagged tasks."));
      });
    }
  }

  eventCard(parent, event, day, onClick, height = 0, dragGeometry = null) {
    const canDrag = !this.mobile && !event.isReschedulePreview && this.canReschedule(event) && (event.allDay || dragGeometry);
    const resize = Boolean(canDrag && !event.allDay && dragGeometry?.parent && dragGeometry.minuteHeight > 0);
    const frame = resize ? parent.createDiv("eventzoid-event-frame") : null;
    const tagged = (event.taskCalendarId || event.noteTask) && event.tags?.length && !event.isReschedulePreview;
    const card = (frame ?? parent).createEl(event.isReschedulePreview || tagged ? "div" : "button", {
      cls: "eventzoid-event " + (event.allDay ? "eventzoid-pill" : "eventzoid-card")
        + (event.isReschedulePreview ? " is-reschedule-preview" : ""),
      attr: event.isReschedulePreview ? { "aria-hidden": "true" } :
        { ...(tagged ? { role: "group", tabindex: "-1" } : { type: "button" }), "aria-label": event.title, title: event.title + " · " + event.calendar,
          "data-eventzoid-focus-key": event.noteKey ?? event.key ?? "" },
    });
    card.toggleClass("is-shadow", event.source === "shadow" && !event.taskCalendarId);
    card.toggleClass("is-task-event", Boolean(event.taskCalendarId));
    card.toggleClass("is-task-done", Boolean(event.taskDone));
    if (event.color) card.style.setProperty("--eventzoid-event-color", event.color);
    const copy = card.createSpan("eventzoid-event-copy");
    if (tagged) {
      copy.createEl("button", { cls: "eventzoid-event-title", text: event.taskLabel || event.title,
        attr: { type: "button", "aria-label": event.title } });
      this.renderTaskTags(copy, event.tags);
    } else copy.createSpan({ cls: "eventzoid-event-title", text: event.title });
    if (height >= 31) {
      copy.createSpan({ cls: "eventzoid-event-time", text: clock(event.startMs) + "–" + clock(event.endMs) });
    }
    const count = this.mobile || event.noteTask ? 0 : this.notesForCard(event, day).length;
    if (count) {
      card.setAttribute("aria-description", count + (count === 1 ? " event note" : " event notes"));
      const badge = card.createSpan({ cls: "eventzoid-note-count", attr: { "aria-hidden": "true" } });
      setIcon(badge.createSpan(), "file-text");
      badge.createSpan({ text: String(count) });
    }
    if (event.isReschedulePreview) return card;
    card.addEventListener("click", onClick);
    if (canDrag) {
      card.draggable = true;
      card.addEventListener("dragstart", (drag) => {
        if (!drag.dataTransfer || (dragGeometry && !dragGeometry.minuteHeight)) { drag.preventDefault(); return; }
        const grabbed = dragGeometry
          ? dragGeometry.start + (drag.clientY - card.getBoundingClientRect().top) / dragGeometry.minuteHeight
          : null;
        this.eventDrag = { event, day, grabbed, initiator: card };
        drag.dataTransfer.effectAllowed = "move";
        drag.dataTransfer.setData("text/x-eventzoid-event", "1");
      });
      card.addEventListener("dragend", () => {
        this.eventDrag = null;
        for (const view of this.weekViews()) view.clearDropSlotPreview();
      });
    }
    if (resize) this.addResizeHandles(frame, event, day, dragGeometry, height);
    return frame ?? card;
  }

  addResizeHandles(frame, event, day, geometry, height) {
    const date = civilDate(day);
    const midnight = startOfDay(date).getTime();
    const dayEnd = startOfDay(addDays(date, 1)).getTime();
    for (const boundary of ["start", "end"]) {
      const ms = event[boundary + "Ms"];
      const at = ms === dayEnd ? 1440 : clockMinutes(new Date(ms));
      // A clipped edge is not the event's real boundary.
      if ((boundary === "start" ? (ms < midnight || ms >= dayEnd) : (ms <= midnight || ms > dayEnd)) ||
        at < geometry.from || at > geometry.to) continue;
      const title = "Change " + boundary + " time for " + event.title;
      const handle = frame.createEl("button", {
        cls: "eventzoid-resize-handle is-" + boundary, attr: { type: "button", "aria-label": title, title },
      });
      let tracking = null;
      let ignoreClick = false;
      const reset = () => {
        const previous = tracking;
        tracking = null;
        if (!previous) return null;
        frame.style.top = previous.top;
        frame.style.height = previous.height;
        frame.classList.remove("is-resizing");
        return previous;
      };
      handle.addEventListener("pointerdown", (pointer) => {
        if (pointer.button !== 0 || !pointer.isPrimary) return;
        pointer.stopPropagation();
        pointer.preventDefault();
        handle.focus({ preventScroll: true });
        tracking = { id: pointer.pointerId, y: pointer.clientY, top: frame.style.top, height: frame.style.height, next: null };
        handle.setPointerCapture(pointer.pointerId);
      });
      handle.addEventListener("pointermove", (pointer) => {
        if (!tracking || tracking.id !== pointer.pointerId) return;
        const dy = pointer.clientY - tracking.y;
        if (Math.abs(dy) < 3 && !tracking.next) return;
        const next = resizeTimedEvent(event, boundary, dy / geometry.minuteHeight);
        if (!next) return;
        tracking.next = next;
        const span = spanForDay(next, date, { from: geometry.from, to: geometry.to });
        if (!span) return;
        frame.classList.add("is-resizing");
        const duration = geometry.to - geometry.from;
        frame.style.top = ((span.start - geometry.from) * 100 / duration) + "%";
        frame.style.height = ((span.end - span.start) * 100 / duration) + "%";
      });
      handle.addEventListener("pointerup", (pointer) => {
        if (!tracking || tracking.id !== pointer.pointerId) return;
        const previous = reset();
        ignoreClick = true;
        handle.ownerDocument.defaultView.setTimeout(() => { ignoreClick = false; }, 0);
        pointer.preventDefault();
        const next = previous.next;
        if (next && (next.startMs !== event.startMs || next.endMs !== event.endMs)) {
          this.openRescheduleDialog(geometry.parent, event, next, {
            position: { x: pointer.clientX, y: pointer.clientY }, boundary, initiator: handle,
          });
        } else if (Math.abs(pointer.clientY - previous.y) < 3) {
          this.openRescheduleDialog(geometry.parent, event, event, { boundary, initiator: handle });
        }
      });
      handle.addEventListener("pointercancel", reset);
      handle.addEventListener("lostpointercapture", reset);
      handle.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || !tracking) return;
        e.preventDefault();
        e.stopPropagation();
        const { id } = reset();
        if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      });
      handle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!ignoreClick) this.openRescheduleDialog(geometry.parent, event, event, { boundary, initiator: handle });
      });
      if (height < 26) handle.classList.add("is-tight");
    }
  }

  indexNote(file, cache = this.app.metadataCache.getFileCache(file)) {
    if (!cache) return false;
    const { frontmatter } = cache;
    const type = frontmatter?.[TYPE_PROPERTY];
    if (type && !["Day note", "Event", "This occurrence", "Series"].includes(type)) return this.notes.delete(file.path);
    const day = civilDate(frontmatter?.[DATE_PROPERTY]) ? frontmatter[DATE_PROPERTY] : null;
    const eventValue = frontmatter?.[EVENT_PROPERTY];
    const eventKey = typeof eventValue === "string" && eventValue.trim() ? eventValue : null;
    if (!day && !eventKey) return this.notes.delete(file.path);
    const previous = this.notes.get(file.path);
    if (previous?.day === day && previous?.eventKey === eventKey) return false;
    this.notes.set(file.path, { file, day, eventKey });
    return true;
  }

  notesFor(day, eventKey = null) {
    return [...this.notes.values()].filter((note) => eventKey ? note.eventKey === eventKey : !note.eventKey && note.day === day)
      .map((note) => note.file).sort((a, b) => b.stat.ctime - a.stat.ctime || a.path.localeCompare(b.path));
  }

  notesForCard(event, day) {
    return [
      ...this.notesFor(day, event.noteKey),
      ...(event.seriesNoteKey ? this.notesFor(day, event.seriesNoteKey) : []),
    ];
  }

  async createDatedNote(day, eventKey, type) {
    if (!civilDate(day)) throw new Error("Choose a calendar date first.");
    const folder = NOTE_FOLDER + "/" + day;
    await this.ensureNoteFolder(NOTE_FOLDER);
    const dateLine = DATE_PROPERTY + ": " + JSON.stringify(day) + "\n";
    const eventLine = eventKey ? EVENT_PROPERTY + ": " + JSON.stringify(eventKey) + "\n" : "";
    const typeLine = TYPE_PROPERTY + ": " + JSON.stringify(type) + "\n";
    const file = await this.createUniqueFile(folder, "Untitled note", "md", "---\n" + dateLine + eventLine + typeLine + "---\n\n");
    this.notes.set(file.path, { file, day, eventKey });
    this.redraw();
    return file;
  }

  createScratchNote() {
    const content = `---\n${DATE_PROPERTY}: "${dateKey(new Date())}"\n${TYPE_PROPERTY}: Memo\n---\n\n`;
    return this.createUniqueFile(SCRATCH_FOLDER, "Untitled memo", "md", content);
  }

  requireCanvas() {
    if (this.app.viewRegistry?.getTypeByExtension?.("canvas") !== "canvas") {
      throw new Error("Enable Canvas under Settings → Core plugins.");
    }
  }

  createScratchCanvas() {
    this.requireCanvas();
    return this.createUniqueFile(SCRATCH_FOLDER, "Untitled canvas", "canvas", '{"nodes":[],"edges":[]}\n');
  }

  async ensureNoteFolder(path) {
    const { vault } = this.app;
    if (vault.getAbstractFileByPath(path)) return;
    try {
      await vault.createFolder(path);
    } catch (error) {
      if (!vault.getAbstractFileByPath(path)) throw error;
    }
  }

  async createUniqueFile(folder, basename, extension, content) {
    const { vault } = this.app;
    await this.ensureNoteFolder(folder);
    for (let suffix = 1; suffix <= 1000; suffix++) {
      const filePath = folder + "/" + basename + (suffix === 1 ? "" : " " + suffix) + "." + extension;
      if (vault.getAbstractFileByPath(filePath)) continue;
      try {
        return await vault.create(filePath, content);
      } catch (error) {
        if (!vault.getAbstractFileByPath(filePath)) throw error;
      }
    }
    throw new Error("Could not find an available file name.");
  }

  renderHabitPlacement(parent) {
    const label = parent.createEl("label", { cls: "eventzoid-habit-placement", text: "Habit placement" });
    const placement = dropdown(label);
    for (const [value, text] of WEEK_HABIT_PLACEMENTS) {
      placement.createEl("option", { attr: { value }, text });
    }
    this.bindCalendarPreference(placement, "value", "weekHabitPlacement");
  }

  bindCalendarPreference(control, property, setting) {
    control[property] = this[setting];
    control.addEventListener("change", async () => {
      const value = control[property];
      control.disabled = true;
      try {
        await this.queueSave((state) => { state[setting] = value; });
      } catch {
        control[property] = this[setting];
        new Notice("Could not save your calendar setting.");
      } finally {
        control.disabled = false;
      }
    });
  }

  applySettings(data) {
    this.schedule = readSchedule(data.schedule);
    const placement = data.showRoutines === false ? "hidden" : data.weekHabitPlacement;
    this.weekHabitPlacement = WEEK_HABIT_PLACEMENTS.some(([mode]) => mode === placement) ? placement : "header";
    this.dimPastWeekEvents = data.dimPastWeekEvents !== false;
    this.shadows = Array.isArray(data.shadows) ? data.shadows : [];
    this.taskVisibility = Object.fromEntries(Object.entries(data.taskVisibility ?? {})
      .filter(([, visible]) => typeof visible === "boolean"));
    this.googleVisibility = Object.fromEntries(Object.entries(data.googleVisibility ?? {})
      .filter(([, visible]) => typeof visible === "boolean"));
    if (!this.mobile) {
      this.weatherLocation = readWeatherLocation(data.weatherLocation);
      this.assistModel = typeof data.assistModel === "string" ? data.assistModel : "";
      this.assistSettings = Object.fromEntries(Object.entries(data.assistSettings ?? {})
        .filter(([, settings]) => settings && typeof settings === "object"));
      this.savedWorkspaces = workspaces.readWorkspaces(data.savedWorkspaces);
    }
    this.projects?.reload?.(data);
    this.contacts?.reload?.(data);
  }

  // Read inside the queue so that prior saves and changes from other devices
  // are included. Keep unknown settings and raw records intact on disk.
  queueSave(update) {
    const write = this.stateWrites.then(async () => {
      const data = (await this.loadData()) ?? {};
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Cannot read EventZoid settings.");
      }
      if (update) {
        await update(data);
        await this.saveData(data);
      }
      this.applySettings(data);
      this.redraw();
    });
    this.stateWrites = write.catch(() => {});
    return write;
  }

  onExternalSettingsChange() {
    return this.queueSave().catch(() => new Notice("Could not reload EventZoid settings."));
  }

  saveSchedule(schedule) {
    return this.queueSave((state) => { state.schedule = schedule; });
  }

  saveGoogleVisibility(changes) {
    return this.queueSave((state) => { state.googleVisibility = { ...state.googleVisibility, ...changes }; });
  }

  saveAssistModel(model) {
    return this.queueSave((state) => { state.assistModel = model; });
  }

  assistSettingsFor(model) {
    return readAssistSettings(Object.hasOwn(this.assistSettings, model) ? this.assistSettings[model] : undefined);
  }

  saveAssistSettings(model, settings) {
    return this.queueSave((state) => {
      state.assistSettings = { ...state.assistSettings, [model]: readAssistSettings(settings) };
    });
  }

  async saveWeatherLocation(location) {
    await this.queueSave((state) => { state.weatherLocation = location; });
    for (const view of this.weekViews()) view.reloadWeather();
  }

  async refreshTaskCalendars() {
    if (!await this.taskStore.refresh()) return;
    const damaged = this.taskStore.calendars.filter(item => item.invalidIds?.size).map(item => item.file.path);
    if (damaged.length && this.invalidCalendars !== damaged.join("\n")) {
      new Notice("EventZoid skipped damaged tasks. Repair task metadata before editing: " + damaged.join(", "));
    }
    this.invalidCalendars = damaged.join("\n");
    this.redraw();
  }

  isTaskHidden(id) {
    return !this.showPrivateTaskCalendars && Boolean(this.taskStore?.entries?.get(id)?.calendar.isPrivate);
  }

  isTaskCalendarVisible(calendar) {
    return this.taskVisibility[calendar.id] !== false && (!calendar.isPrivate || this.showPrivateTaskCalendars);
  }

  decorateLocalEvent(event) {
    const entry = this.taskStore?.entries.get(event.shadowId);
    if (!entry) return event;
    const { text, tags } = taskCalendars.taskText(event.title);
    const logged = event.series && entry.history?.length;
    const taskDone = logged ? entry.history.some(item => item.day === event.occurrence) : /^[xX]$/.test(entry.status);
    return { ...event, taskLabel: text, tags, taskCalendarId: entry.calendar.id, calendar: entry.calendar.name, parentTaskId: entry.parentId,
      color: entry.calendar.color, taskDone: taskDone || entry.status === "-", taskCancelled: entry.status === "-",
      taskInProgress: entry.inProgress, taskTreeDone: entry.treeDone };
  }

  visibleLocalEvents(first, lastExclusive) {
    const entries = this.taskStore.entries;
    const records = this.mobile ? [] : this.shadows.filter((record) => !entries.has(record?.id));
    for (const { record, calendar } of entries.values()) {
      if (record && this.taskVisibility[calendar.id] !== false && !this.isTaskHidden(record.id)) records.push(record);
    }
    return visibleShadows(records, first, lastExclusive).map((event) => this.decorateLocalEvent(event));
  }

  unscheduledTaskEvent(entry) {
    const { id, title, description, location } = entry.editableRecord;
    return this.decorateLocalEvent({ title, description, location, shadowId: id, noteKey: JSON.stringify(["shadow", id]),
      source: "shadow", taskUnscheduled: true, allDay: false, series: false });
  }

  *taskTagSources(includeCompleted = false) {
    for (const entry of this.taskStore.entries.values()) {
      if ((!includeCompleted && entry.treeDone) || !this.isTaskCalendarVisible(entry.calendar)) continue;
      const { title } = entry.editableRecord;
      yield { entry, tags: taskCalendars.taskText(title).tags };
      // An individually edited occurrence can have its own title and tags.
      for (const [occurrence, fields] of Object.entries(entry.record?.exceptions ?? {})) {
        if (!fields?.title || fields.title === title) continue;
        if (!includeCompleted && entry.history?.some(item => item.day === occurrence)) continue;
        const day = civilDate(fields.start?.slice(0, 10));
        if (day) yield { entry, tags: taskCalendars.taskText(fields.title).tags, occurrence, day };
      }
    }
  }

  taskTagNames({ includeCompleted = false } = {}) {
    const names = new Map();
    for (const { tags } of this.taskTagSources(includeCompleted)) {
      for (const tag of tags) names.set(tag.toLowerCase(), tag);
    }
    for (const { tags, taskTreeDone } of this.noteTasks?.events() ?? []) {
      if (!includeCompleted && taskTreeDone) continue;
      for (const tag of tags) names.set(tag.toLowerCase(), tag);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }

  taggedTasks(tag = "") {
    const today = new Date();
    const matches = (name) => !tag || name.toLowerCase() === tag.toLowerCase();
    const tasks = new Map();
    for (const { entry, tags, occurrence, day } of this.taskTagSources()) {
      if (tasks.has(entry) || !tags.some(matches)) continue;
      if (occurrence) {
        const event = visibleShadows([entry.record], day, addDays(day, 1)).find((item) => item.occurrence === occurrence);
        if (event) tasks.set(entry, { ...this.decorateLocalEvent(event), relatedDay: dateKey(day) });
      } else {
        const task = this.relatedTaskEvent(entry, today);
        if (task?.tags.some(matches)) tasks.set(entry, task);
        else if (entry.record) {
          // Look past skipped or renamed occurrences for a matching series member.
          const first = civilDate(entry.record.start.slice(0, 10));
          const checked = new Set(entry.history?.map(item => item.day));
          const after = addDays(first, 7 * (1 + checked.size + Object.keys(entry.record.exceptions ?? {}).length));
          const event = visibleShadows([entry.record], first, after).find((item) =>
            !checked.has(item.occurrence) && taskCalendars.taskText(item.title).tags.some(matches));
          if (event) tasks.set(entry, { ...this.decorateLocalEvent(event), relatedDay: dateKey(new Date(event.startMs)) });
        }
      }
    }
    for (const event of this.noteTasks?.events() ?? []) {
      if (!event.taskTreeDone && event.tags.some(matches)) tasks.set(event.shadowId, event);
    }
    return [...tasks.values()];
  }

  inboxTasks(includeCompleted = false) {
    const tasks = [];
    let completedCount = 0;
    for (const entry of this.taskStore.entries.values()) {
      if (!this.isTaskCalendarVisible(entry.calendar)) continue;
      // Count from the index. Resolving dated occurrences and building rows waits for expansion.
      if (entry.treeDone) {
        completedCount++;
        if (!includeCompleted) continue;
      }
      if (!entry.record) tasks.push(this.unscheduledTaskEvent(entry));
      else if (entry.treeDone) {
        const event = this.relatedTaskEvent(entry, civilDate(entry.record.start.slice(0, 10)));
        if (event) tasks.push(event);
      }
    }
    for (const event of this.noteTasks?.events() ?? []) {
      if (event.taskTreeDone) {
        completedCount++;
        if (!includeCompleted) continue;
      }
      tasks.push(event);
    }
    return { tasks, completedCount };
  }

  openTaskEntries() {
    return [...this.taskStore.entries.values()].filter(({ calendar, treeDone }) => !treeDone && this.isTaskCalendarVisible(calendar));
  }

  overdueTasks(today, entries = this.openTaskEntries()) {
    const todayKey = dateKey(today);
    const from = startOfDay(today).getTime();
    return entries.map(({ record, pending, history }) => {
      if (!record) return null;
      if (!history || !record.repeat || record.repeat.type === "none") return latestOverdueTask(record, today);
      if (!pending || pending.date >= todayKey) return null;
      const date = civilDate(pending.date);
      return visibleShadows([record], date, addDays(date, 1)).find(event =>
        event.occurrence === pending.day && event.endMs <= from);
    }).filter(Boolean)
      .sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title))
      .map(event => this.datedTaskEvent(event));
  }

  datedTaskEvent(event) {
    return { ...this.decorateLocalEvent(event), relatedDay: dateKey(new Date(event.startMs)) };
  }

  upcomingTasks(today, dayCount) {
    const todayKey = dateKey(today);
    const from = startOfDay(today).getTime();
    const after = addDays(today, dayCount);
    const groups = new Map(Array.from({ length: dayCount }, (_, index) => [dateKey(addDays(today, index)), []]));
    const entries = this.openTaskEntries();
    const scheduled = entries.filter(({ record }) => record);
    const overdue = this.overdueTasks(today, scheduled);
    for (const event of visibleShadows(scheduled.map(({ record }) => record), today, after)
      .sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title))) {
      const task = this.datedTaskEvent(event);
      if (task.series && task.taskDone) continue;
      groups.get(task.startMs < from ? todayKey : task.relatedDay)?.push(task);
    }
    const children = new Map();
    for (const entry of entries) {
      if (entry.record || !entry.parentId) continue;
      if (!children.has(entry.parentId)) children.set(entry.parentId, []);
      children.get(entry.parentId).push(entry);
    }
    for (const tasks of [overdue, ...groups.values()]) {
      const seen = new Set(tasks.map(({ shadowId }) => shadowId));
      for (const { shadowId } of tasks) {
        for (const child of children.get(shadowId) ?? []) {
          const { id } = child.editableRecord;
          if (seen.has(id)) continue;
          seen.add(id);
          tasks.push(this.unscheduledTaskEvent(child));
        }
      }
    }
    return { overdue, groups };
  }

  includeDaySubtasks(events, date) {
    if (!events.length) return events;
    const children = new Map();
    for (const entry of this.taskStore.entries.values()) {
      const { parentId, calendar } = entry;
      if (!parentId || this.taskVisibility[calendar.id] === false || this.isTaskHidden(entry.editableRecord.id)) continue;
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(entry);
    }
    const tasks = [...events];
    const seen = new Set(tasks.map(({ shadowId }) => shadowId));
    for (const parent of tasks) {
      for (const entry of children.get(parent.shadowId) ?? []) {
        const { id } = entry.editableRecord;
        if (seen.has(id)) continue;
        const event = this.relatedTaskEvent(entry, date);
        if (!event) continue;
        tasks.push(event);
        seen.add(id);
      }
    }
    return tasks;
  }

  relatedTaskEvent(entry, date) {
    const { record } = entry;
    if (!record) return this.unscheduledTaskEvent(entry);
    if (entry.pending) {
      const current = civilDate(entry.pending.date);
      const event = visibleShadows([record], current, addDays(current, 1))
        .find(item => item.occurrence === entry.pending.day);
      if (event) return { ...this.decorateLocalEvent(event), relatedDay: entry.pending.date };
    }
    const anchor = civilDate(record.start.slice(0, 10));
    if (!anchor) return null;
    const until = civilDate(record.repeat?.until);
    const nearby = until && until < date ? until : date < anchor ? anchor : date;
    const recurring = record.repeat?.type === "daily" || record.repeat?.type === "weekly";
    const occurrences = recurring ? visibleShadows([record], addDays(nearby, -7), addDays(nearby, 8)) : [];
    const dayStart = startOfDay(date).getTime();
    occurrences.sort((a, b) => Math.abs(a.startMs - dayStart) - Math.abs(b.startMs - dayStart));
    const event = occurrences[0] ?? visibleShadows([record], anchor, addDays(anchor, recurring ? 8 : 1))[0];
    return event && { ...this.decorateLocalEvent(event), relatedDay: dateKey(new Date(event.startMs)) };
  }

  async openTaskSource(id) {
    const entry = this.taskStore.entries.get(id);
    if (!entry) throw new Error("This task no longer exists.");
    await this.app.workspace.openLinkText(entry.calendar.file.path + "#^eventzoid-" + id, "", true);
  }

  setNoteChecked(event, done) {
    return this.noteTasks.toggle(event.noteTask, done);
  }

  async setTaskChecked(id, done, occurrence) {
    await this.taskStore.setChecked(id, done, null, occurrence);
    await this.refreshTaskCalendars();
  }

  async moveTask(id, anchorId, position) {
    if (this.isTaskHidden(id) || this.isTaskHidden(anchorId)) throw new Error("Show private calendars to move these tasks.");
    await this.taskStore.moveTask(id, anchorId, position);
    await this.refreshTaskCalendars();
  }

  migrateShadows(calendarId) {
    return this.queueSave(async (state) => {
      const records = (state.shadows ?? []).map(shadowRecord);
      if (records.some((record) => !record)) throw new Error("A shadow event has invalid data. Its source records were kept.");
      await this.taskStore.import(calendarId, records);
      await this.taskStore.refresh();
      if (records.some(({ id }) => !this.taskStore.entries.get(id)?.record)) {
        throw new Error("Could not verify every imported task. The source records were kept.");
      }
      state.shadows = [];
    });
  }

  getShadow(id) {
    const entry = this.taskStore?.entries.get(id);
    if (entry) return entry.record;
    return this.shadows.find((event) => event?.id === id);
  }

  confirmCurrentShadow(series, event) {
    const day = civilDate(dateKey(new Date(event.startMs)));
    const current = visibleShadows([series], day, addDays(day, 1)).find((candidate) =>
      !candidate.series || candidate.occurrence === event.occurrence);
    if (!current || ["start", "end", "title", "location", "description", "allDay", "series"].some((key) => current[key] !== event[key])) {
      throw new Error("This event changed. Reopen it before rescheduling.");
    }
  }

  rescheduleShadowSeries(event, next) {
    return this.updateLocalEvent(event, null, (series) => {
      this.confirmCurrentShadow(series, event);
      const change = this.shadowSeriesChange(event, next, series);
      if (change.reason) throw new Error(change.reason);
      return { id: series.id, ...shadowFields(change.fields), repeat: change.repeat, exceptions: {} };
    });
  }

  async createTask(fields, { calendarId, repeat = readRepeat(null), parentId = null, id = randomUUID(), placement = null }) {
    const record = { id, ...shadowFields(fields), repeat, exceptions: {} };
    if (fields.projectId) {
      if (!this.projects.find(fields.projectId)) throw new Error("Choose an existing project.");
      record.projectId = fields.projectId;
    }
    if (fields.contactId) {
      if (!this.contacts.find(fields.contactId)) throw new Error("Choose an existing contact.");
      record.contactId = fields.contactId;
    }
    await this.taskStore.import(calendarId, [record], parentId, placement);
    return this.refreshTaskCalendars();
  }

  validateSeriesEdit(series, next) {
    if (!series.repeat || series.repeat.type === "none") return;
    const keepsDate = day => {
      const date = civilDate(day);
      return next.repeat.type !== "none" && next.start && date && calendar.matchesRepeat(next, date);
    };
    if (Object.keys(series.exceptions ?? {}).some(day => !keepsDate(day))) {
      throw new Error("This change would lose edited or skipped dates. Keep the affected dates in the series.");
    }
    const prefix = JSON.stringify(["shadow", series.id]).slice(0, -1) + ",";
    for (const { eventKey } of this.notes?.values() ?? []) {
      if (typeof eventKey !== "string" || !eventKey.startsWith(prefix)) continue;
      const day = /^"(\d{4}-\d{2}-\d{2})"\]$/.exec(eventKey.slice(prefix.length))?.[1];
      if (!keepsDate(day)) throw new Error("This change would detach linked notes. Keep the affected dates in the series.");
    }
  }

  async saveShadow(event, scope, fields, repeat, { calendarId = null, snapshot = null } = {}) {
    if (!event) return this.createTask(fields, { calendarId, repeat });
    return this.updateLocalEvent(event, calendarId, (series) => {
      if (snapshot && JSON.stringify(series) !== JSON.stringify(snapshot)) {
        throw new Error("This task changed. Reopen it before saving.");
      }
      if (!snapshot || scope === "occurrence") this.confirmCurrentShadow(series, event);
      if (scope === "occurrence") {
        if (!series.repeat || series.repeat.type === "none") throw new Error("This event is no longer recurring.");
        return { ...series, exceptions: { ...series.exceptions, [event.occurrence]: shadowFields(fields) } };
      }
      const exceptions = repeat.type !== "none" ? series.exceptions ?? {} : {};
      const next = { id: series.id, ...shadowFields(fields), repeat, exceptions };
      this.validateSeriesEdit(series, next);
      if (fields.projectId !== undefined) {
        if (fields.projectId && !this.projects.find(fields.projectId)) throw new Error("Choose an existing project.");
        next.projectId = fields.projectId;
      }
      if (fields.contactId !== undefined) {
        if (fields.contactId && !this.contacts.find(fields.contactId)) throw new Error("Choose an existing contact.");
        next.contactId = fields.contactId;
      }
      return next;
    });
  }

  deleteShadow(event, scope) {
    return this.updateLocalEvent(event, null, (series) => {
      if (scope !== "occurrence") return null;
      if (!series.repeat || series.repeat.type === "none") throw new Error("This event is no longer recurring.");
      return { ...series, exceptions: { ...series.exceptions, [event.occurrence]: null } };
    });
  }

  async updateLocalEvent(event, calendarId, update) {
    if (event.taskCalendarId || this.taskStore?.entries.has(event.shadowId)) {
      await this.taskStore.update(event.shadowId, calendarId, update, event.taskCalendarId);
      return this.refreshTaskCalendars();
    }
    return this.queueSave((state) => {
      const i = state.shadows?.findIndex((series) => series?.id === event.shadowId) ?? -1;
      if (i === -1) throw new Error("This event no longer exists.");
      const next = update(state.shadows[i]);
      if (next) state.shadows[i] = next;
      else state.shadows.splice(i, 1);
    });
  }
};

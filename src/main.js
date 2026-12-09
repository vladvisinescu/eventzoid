const { ItemView, MarkdownView, Plugin, Notice, TFile, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");

const {
  DAYS, readSchedule, visibleTimeRange, minutesOfDay, addDays, mondayOf, sameDay, dateKey,
  startOfDay, clockMinutes, clock, timeLabel, isoWeek, civilDate, spanForDay, placeTimed, placeAllDay,
  readShadowFields, readRepeat, shadowFields, visibleShadows, googleCalendarDisplay, googleEventResource, normalizeGoogleEvent,
} = calendar;
const {
  GoogleCalendar, googleCalendarVisible, googleCalendarWritable, parseGoogleClient, openBrowser, GOOGLE_SETUP_URL, CALENDAR_API_SETUP,
} = google;
const { ScratchView, SCRATCH_VIEW_TYPE, SCRATCH_FOLDER } = scratch;
const { Weather, readWeatherLocation, WEATHER_SOURCE } = weather;
const { DayView, DAY_VIEW_TYPE, TYPE_PROPERTY } = day;
const { RoutineStore, routineMarkerSpan, windowHours } = habits;
const { ASSIST_FIELDS, LlamaClient, readAssistSettings, readWeekNotes } = assist;

const VIEW_TYPE = "eventzoid-week";
const NOTES_VIEW_TYPE = "eventzoid-day-notes";
const NOTE_FOLDER = "EventZoid Notes";
const DATE_PROPERTY = "eventzoid-date";
const EVENT_PROPERTY = "eventzoid-event";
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

function renderEventDetails(parent, event) {
  const meta = parent.createDiv("eventzoid-event-meta");
  meta.createSpan("eventzoid-source-dot");
  meta.createSpan({ text: event.calendar });
  parent.createEl("p", { text: eventWhen(event) });
  if (event.location) parent.createEl("p", { text: event.location });
  if (typeof event.meeting === "string" && /^https:\/\//i.test(event.meeting)) {
    const join = parent.createEl("button", { text: "Join meeting", attr: { type: "button" } });
    join.addEventListener("click", () => openBrowser(event.meeting).catch(() => new Notice("Could not open the meeting link.")));
  }
  if (event.description) {
    const template = parent.ownerDocument.createElement("template");
    template.innerHTML = event.description.replace(/<br\s*\/?\s*>|<\/(?:p|div)>/gi, "\n");
    for (const el of template.content.querySelectorAll("script,style")) el.remove();
    parent.createEl("p", { cls: "eventzoid-description", text: template.content.textContent.trim() });
  }
}

class EventZoidView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.calendarDay = new Date();
    this.week = mondayOf(this.calendarDay);
    this.events = [];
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
    const toolbar = this.contentEl.createDiv("eventzoid-toolbar");
    const period = toolbar.createDiv("eventzoid-period");
    const headingId = "eventzoid-week-heading-" + randomUUID();
    this.heading = period.createEl("h2", { attr: { id: headingId, "aria-live": "polite" } });
    this.weekLabel = period.createSpan("eventzoid-week-number");
    const controls = toolbar.createDiv("eventzoid-controls");
    this.iconButton(controls, "Previous week", "chevron-left", () => this.go(addDays(this.calendarDay, -7)));
    controls.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.go(new Date()));
    this.iconButton(controls, "Next week", "chevron-right", () => this.go(addDays(this.calendarDay, 7)));
    this.plugin.renderModes(controls, this.leaf);

    const actions = toolbar.createDiv("eventzoid-controls eventzoid-actions");
    actions.createSpan({ cls: "eventzoid-zone", text: displayZone });
    this.iconButton(actions, "New shadow event", "plus", () => this.editEvent());
    this.iconButton(actions, "New Google event", "calendar-plus", () => this.openGoogleEvent());
    const calendars = this.iconButton(actions, "Calendars", "list-filter", () => this.openCalendars());
    calendars.createSpan({ cls: "eventzoid-calendars-label", text: "Calendars" });
    this.accountButton = this.iconButton(actions, "Google Calendar", "cloud", () => this.openAccount());
    this.status = this.contentEl.createDiv({ cls: "eventzoid-status", attr: { role: "status" } });
    this.iconButton(actions, "Find an event this week", "search", () => this.openSearch());
    this.addAssist(actions);
    this.iconButton(actions, "Weather location", "cloud-sun", () => this.openWeatherLocation());
    this.iconButton(actions, "Work hours", "settings-2", () => this.openSchedule());

    this.scroller = this.contentEl.createDiv({
      cls: "eventzoid-scroll",
      attr: {
        tabindex: "0", role: "region", "aria-labelledby": headingId,
        "aria-description": "Week time grid. Double-click an empty slot to create a shadow event.",
      },
    });
    const table = this.scroller.createDiv("eventzoid-table");
    const head = table.createDiv("eventzoid-head");
    this.headers = head.createDiv("eventzoid-row eventzoid-header");
    this.headers.createDiv("eventzoid-corner");
    this.dateLabels = DAYS.map(() => this.headers.createDiv("eventzoid-date"));
    this.allDay = head.createDiv({
      cls: "eventzoid-row eventzoid-all-day", attr: { title: "Double-click an empty day here to create an all-day shadow event." },
    });
    this.allDay.addEventListener("dblclick", (event) => {
      if (event.target !== this.allDay) return;
      const index = this.dateLabels.findIndex((header) => {
        const { left, right } = header.getBoundingClientRect();
        return event.clientX >= left && event.clientX < right;
      });
      if (index < 0) return;
      const day = dateKey(addDays(this.week, index));
      this.editEvent(null, "series", { allDay: true, start: day, end: day });
    });

    this.body = table.createDiv("eventzoid-row eventzoid-body");
    this.times = this.body.createDiv("eventzoid-times");
    this.columns = DAYS.map((_, index) => {
      const column = this.body.createDiv("eventzoid-day");
      column.createDiv({ cls: "eventzoid-band", attr: { "aria-hidden": "true" } });
      const timed = column.createDiv({
        cls: "eventzoid-timed", attr: { title: "Double-click an empty time to create a shadow event." },
      });
      timed.addEventListener("dblclick", (event) => {
        if (event.target !== timed) return;
        const { top, height } = timed.getBoundingClientRect();
        if (!height) return;
        const { from, to } = this.timeRange;
        const minute = from + (event.clientY - top) / height * (to - from);
        const snapped = Math.floor(minute / 15) * 15;
        const slot = Math.max(from, Math.min(to - 1, snapped));
        const start = startOfDay(addDays(this.week, index));
        start.setMinutes(slot);
        const end = new Date(start);
        end.setMinutes(end.getMinutes() + 60);
        this.editEvent(null, "series", {
          start: dateKey(start) + "T" + clock(start.getTime()),
          end: dateKey(end) + "T" + clock(end.getTime()),
        });
      });
      const now = column.createDiv({ cls: "eventzoid-now", attr: { "aria-hidden": "true" } });
      return { column, timed, now };
    });

    this.render();
    this.reloadRoutines();
    this.reloadGoogle();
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
      if (this.assistPopover?.matches(":popover-open")) this.positionAssist();
    });
    this.gridObserver.observe(this.body);
    this.minuteTimer = win.setInterval(() => this.updateToday(), 30000);
  }

  async onClose() {
    this.scroller?.ownerDocument.defaultView.clearInterval(this.minuteTimer);
    this.gridObserver?.disconnect();
    this.dialog?.close();
    this.assistLoad?.abort();
    this.assistSummary?.abort();
    this.assistPopover?.remove();
    this.fetchId++;
    this.routineLoadId++;
  }

  iconButton(parent, label, icon, callback) {
    const button = parent.createEl("button", {
      cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(button, icon);
    button.addEventListener("click", callback);
    return button;
  }

  getState() {
    return { ...super.getState(), day: dateKey(this.calendarDay) };
  }

  async setState(state, result) {
    await super.setState(state, result);
    const day = civilDate(state.day);
    if (!day || sameDay(day, this.calendarDay)) return;
    this.calendarDay = day;
    const week = mondayOf(day);
    if (sameDay(week, this.week)) return;
    this.googleGroups = [];
    this.weekRoutines = [];
    this.week = week;
    this.render();
    this.reloadRoutines();
    this.reloadGoogle();
    this.reloadWeather();
  }

  async go(day) {
    if (!day || sameDay(day, this.calendarDay)) return;
    const state = this.leaf.getViewState();
    await this.leaf.setViewState({ ...state, state: { ...state.state, day: dateKey(day) } });
    this.app.workspace.requestSaveLayout();
  }

  routineDays() {
    return Array.from({ length: DAYS.length + 1 }, (_, index) => dateKey(addDays(this.week, index - 1)));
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

  async reloadGoogle() {
    const id = ++this.fetchId;
    const google = this.plugin.google;
    this.accountButton.classList.toggle("is-connected", google.connected());
    if (!google.connected()) {
      this.googleGroups = [];
      this.googleCalendars = null;
      this.status.setText("Sign in to show Google Calendar events.");
      this.render();
      return;
    }
    this.status.setText("Loading Google Calendar…");
    this.status.classList.remove("is-error");
    try {
      const first = startOfDay(this.week);
      const after = startOfDay(addDays(this.week, 7));
      const calendars = await google.listCalendars();
      if (id !== this.fetchId) return;
      this.googleCalendars = calendars;
      const visible = calendars.filter((calendar) => googleCalendarVisible(calendar, this.plugin.googleVisibility));
      const groups = await google.weekEvents(first, after, visible);
      if (id !== this.fetchId) return;
      this.googleGroups = groups.map(({ source, items }) => ({
        source, events: items.map((item) => normalizeGoogleEvent(item, source)).filter(Boolean),
      }));
      this.status.empty();
      this.render();
    } catch (error) {
      if (id !== this.fetchId) return;
      this.status.setText(error.message || "Google Calendar is temporarily unavailable.");
      this.status.classList.add("is-error");
    }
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
    for (const [index, { column }] of this.columns.entries()) column.toggleClass("is-workday", days.includes(index));
  }

  updateToday() {
    const today = new Date();
    const { from, to } = this.timeRange;
    const minute = clockMinutes(today);
    const inRange = minute >= from && minute < to;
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

  render() {
    const dates = DAYS.map((_, index) => addDays(this.week, index));
    const first = dates[0];
    const last = dates[6];
    const period = first.getMonth() === last.getMonth()
      ? monthFormat.format(first) + " " + first.getFullYear()
      : dateFormat.formatRange(first, last) + " " + last.getFullYear();
    this.heading.setText(period);
    this.weekLabel.setText("Week " + isoWeek(first));

    const days = dates.map(dateKey);
    const start = startOfDay(first).getTime();
    const end = startOfDay(addDays(last, 1)).getTime();
    const googleEvents = this.googleGroups.filter(({ source }) => googleCalendarVisible(source, this.plugin.googleVisibility))
      .flatMap(({ events }) => events);
    this.events = [...googleEvents, ...visibleShadows(this.plugin.shadows, first, addDays(last, 1))]
      .filter((event) => event.startMs < end && event.endMs > start)
      .sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
    this.allDay.empty();
    this.allDay.createSpan({ cls: "eventzoid-all-day-label", text: "All-day" });
    for (const { event, first, after, lane } of placeAllDay(this.events, days)) {
      for (let col = first; col < after; col++) {
        const card = this.eventCard(this.allDay, event, days[col], 0);
        card.style.gridColumn = String(col + 2);
        card.style.gridRow = String(lane + 1);
      }
    }

    this.updateSchedule();
    const { from, to } = this.timeRange;
    const duration = to - from;
    this.renderedBodyHeight = this.body.clientHeight;
    const minuteHeight = this.columns[0].column.clientHeight / duration;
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
      timed.empty();
      const spans = this.events.filter((event) => !event.allDay)
        .map((event) => spanForDay(event, date, this.timeRange)).filter(Boolean);
      if (this.plugin.showRoutines && minuteHeight > 0) {
        const duration = 18 / minuteHeight;
        for (const entry of this.weekRoutines[index + 1] ?? []) {
          const span = routineMarkerSpan(entry, this.timeRange, duration);
          if (span) spans.push({ ...span, routineDay: days[index] });
        }
        for (const entry of this.weekRoutines[index] ?? []) {
          const span = routineMarkerSpan(entry, this.timeRange, duration, true);
          if (span && (index === 0 || !routineMarkerSpan(entry, this.timeRange, duration))) {
            spans.push({ ...span, routineDay: dateKey(addDays(date, -1)) });
          }
        }
      }
      for (const { event, routine, routineDay, start, end, lane, lanes } of placeTimed(spans)) {
        const card = routine ? this.routineCard(timed, routine, routineDay) :
          this.eventCard(timed, event, days[index], (end - start) * minuteHeight);
        card.style.top = ((start - from) * 100 / duration) + "%";
        card.style.height = ((end - start) * 100 / duration) + "%";
        card.style.left = "calc(" + lane * 100 / lanes + "% + 3px)";
        card.style.width = "calc(" + 100 / lanes + "% - 6px)";
      }
    }
    this.updateToday();
  }

  openDialog(title) {
    this.dialog?.close();
    const dialog = this.contentEl.createEl("dialog", {
      cls: "eventzoid-dialog", attr: { "aria-label": title },
    });
    this.dialog = dialog;
    const heading = dialog.createDiv("eventzoid-dialog-heading");
    heading.createEl("h3", { text: title });
    this.iconButton(heading, "Close", "x", () => dialog.close());
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }, true);
    dialog.addEventListener("close", () => {
      if (this.dialog === dialog) this.dialog = null;
      dialog.remove();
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
    const summarize = buttons.createEl("button", { text: "Sum week", cls: "mod-cta", attr: { type: "button" } });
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
    const save = form.createEl("button", { text: "Save model settings", cls: "mod-cta", attr: { type: "submit" } });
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
    const after = startOfDay(addDays(this.week, 7));
    const range = assistDateFormat.formatRange(first, addDays(this.week, 6));
    const dialog = this.openDialog("Week summary");
    dialog.addClass("eventzoid-summary-dialog");
    dialog.createEl("p", { cls: "eventzoid-muted", text: range });
    const status = dialog.createEl("p", { text: "Reading the week’s notes…", attr: { role: "status" } });
    const output = dialog.createEl("pre", { cls: "eventzoid-summary-text" });
    output.hidden = true;
    dialog.addEventListener("close", () => controller.abort());
    dialog.showModal();
    try {
      if (model !== this.plugin.assistModel) await this.plugin.saveAssistModel(model);
      const notes = await readWeekNotes(this.app.vault, first.getTime(), after.getTime(), controller.signal);
      if (!notes.length) { status.setText("No written notes were created during this week."); return; }
      status.setText("Summarizing " + notes.length + (notes.length === 1 ? " note…" : " notes…"));
      const summary = await this.plugin.llama.summarizeWeek(model, notes, range, controller.signal,
        (message) => status.setText(message), this.plugin.assistSettingsFor(model));
      if (controller.signal.aborted) return;
      status.setText("Based on " + notes.length + (notes.length === 1 ? " note" : " notes"));
      output.setText(summary);
      output.hidden = false;
    } catch (error) {
      if (!controller.signal.aborted) status.setText(error.message || "Could not summarize the week.");
    } finally {
      if (this.assistSummary === controller) this.assistSummary = null;
    }
  }

  openSearch() {
    const dialog = this.openDialog("Find an event this week");
    const input = dialog.createEl("input", {
      cls: "eventzoid-search-input",
      attr: { type: "search", "aria-label": "Event title or location", placeholder: "Event title or location" },
    });
    const results = dialog.createDiv("eventzoid-search-results");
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
    render();
    dialog.showModal();
    input.focus();
  }

  input(parent, labelText, type, value) {
    const label = parent.createEl("label");
    label.createSpan({ text: labelText });
    const field = label.createEl("input", { attr: { type } });
    field.value = value;
    return field;
  }

  openSchedule() {
    const dialog = this.openDialog("Work hours");
    const { schedule } = this.plugin;
    const form = dialog.createEl("form", { cls: "eventzoid-settings" });

    const weekdays = form.createEl("fieldset", { cls: "eventzoid-weekdays" });
    weekdays.createEl("legend", { text: "Workdays" });
    const dayInputs = DAYS.map((day, index) => {
      const label = weekdays.createEl("label");
      const input = label.createEl("input", { attr: { type: "checkbox" } });
      input.checked = schedule.days.includes(index);
      label.createSpan({ text: day });
      return input;
    });

    const times = form.createDiv("eventzoid-time-settings");
    const start = this.input(times, "Work starts", "text", schedule.start);
    const end = this.input(times, "Work ends", "text", schedule.end);

    const view = form.createEl("fieldset", { cls: "eventzoid-visible-settings" });
    view.createEl("legend", { text: "Visible hours" });
    const mode = view.createEl("select", { attr: { "aria-label": "Visible hours" } });
    for (const [value, text] of [["full", "Full day"], ["work", "Work hours"], ["custom", "Custom range"]]) {
      mode.createEl("option", { value, text });
    }
    mode.value = schedule.visible.mode;
    const visibleTimes = view.createDiv("eventzoid-time-settings");
    const visibleStart = this.input(visibleTimes, "Show from", "text", schedule.visible.start);
    const visibleEnd = this.input(visibleTimes, "Show until", "text", schedule.visible.end);
    const updateVisibleInputs = () => { visibleTimes.hidden = mode.value !== "custom"; };
    mode.addEventListener("change", updateVisibleInputs);
    updateVisibleInputs();
    for (const field of [start, end, visibleStart, visibleEnd]) field.maxLength = 5;
    form.createEl("p", {
      cls: "setting-item-description",
      text: "Use 24-hour times such as 09:00 or 17:30. Enter 24:00 for midnight at the end of the day.",
    });
    const save = form.createEl("button", { text: "Save schedule", cls: "mod-cta", attr: { type: "submit" } });
    const status = form.createDiv({ cls: "eventzoid-save-status", attr: { role: "status" } });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const startTime = start.value.trim();
      const endTime = end.value.trim();
      if (!(minutesOfDay(startTime) < minutesOfDay(endTime, true))) {
        status.setText("Enter valid work hours with the end later than the start.");
        return;
      }
      const customStart = visibleStart.value.trim();
      const customEnd = visibleEnd.value.trim();
      const validCustom = minutesOfDay(customStart) < minutesOfDay(customEnd, true);
      if (mode.value === "custom" && !validCustom) {
        status.setText("Enter a visible range with the end later than the start.");
        return;
      }

      save.disabled = true;
      status.empty();
      try {
        await this.plugin.saveSchedule({
          days: dayInputs.flatMap((input, index) => input.checked ? [index] : []),
          start: startTime,
          end: endTime,
          visible: {
            mode: mode.value,
            start: validCustom ? customStart : schedule.visible.start,
            end: validCustom ? customEnd : schedule.visible.end,
          },
        });
        dialog.close();
        new Notice("Week hours saved.");
      } catch {
        status.setText("Could not save the schedule.");
        save.disabled = false;
      }
    });
    dialog.showModal();
  }

  eventCard(parent, event, day, height) {
    const card = parent.createEl("button", {
      cls: "eventzoid-event " + (event.allDay ? "eventzoid-pill" : "eventzoid-card"),
      attr: { type: "button", "aria-label": event.title, title: event.title + " · " + event.calendar },
    });
    card.toggleClass("is-shadow", event.source === "shadow");
    if (event.color) card.style.setProperty("--eventzoid-event-color", event.color);
    const copy = card.createSpan("eventzoid-event-copy");
    copy.createSpan({ cls: "eventzoid-event-title", text: event.title });
    if (height >= 31) {
      copy.createSpan({ cls: "eventzoid-event-time", text: clock(event.startMs) + "–" + clock(event.endMs) });
    }
    const count = this.plugin.notesForCard(event, day).length;
    if (count) {
      card.setAttribute("aria-description", count + (count === 1 ? " event note" : " event notes"));
      const badge = card.createSpan({ cls: "eventzoid-note-count", attr: { "aria-hidden": "true" } });
      setIcon(badge.createSpan(), "file-text");
      badge.createSpan({ text: String(count) });
    }
    card.addEventListener("click", () => this.openEventSidebar(event, day));
    return card;
  }

  openEventSidebar(event, day) {
    this.go(civilDate(day)).then(() => this.plugin.showEventNotes(event, day, this.leaf))
      .catch(() => new Notice("Could not open the event sidebar."));
  }

  routineCard(parent, entry, day) {
    const when = entry.window ? entry.window.label + " · " + windowHours(entry.window) : entry.time;
    const label = entry.title + " · " + when + " · " + (entry.kind === "habit" ? "Habit" : "Medication");
    const card = parent.createEl("button", {
      cls: "eventzoid-event eventzoid-card eventzoid-routine-card",
      attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(card.createSpan({ attr: { "aria-hidden": "true" } }), entry.checkedAt ? "check-circle-2" : "circle");
    card.createSpan({ cls: "eventzoid-event-title", text: entry.title + (entry.window ? " · " + entry.window.label : "") });
    card.addEventListener("click", () => {
      this.plugin.openDay(day, this.leaf).then((leaf) => leaf.view.focusRoutine(entry.key))
        .catch(() => new Notice("Could not open the routine in Day."));
    });
    return card;
  }

  chooseScope(event, action) {
    if (!event.series) {
      if (action === "edit") this.editEvent(event, "series");
      else this.confirmDelete(event, "series");
      return;
    }
    const dialog = this.openDialog(action === "edit" ? "Edit recurring shadow event" : "Delete recurring shadow event");
    const choice = dialog.createDiv("eventzoid-dialog-actions");
    for (const [scope, label] of [["occurrence", "This occurrence"], ["series", "Whole series"]]) {
      choice.createEl("button", { text: label, attr: { type: "button" } })
        .addEventListener("click", () => {
          if (action === "edit") this.editEvent(event, scope);
          else this.confirmDelete(event, scope);
        });
    }
    dialog.showModal();
  }

  confirmDelete(event, scope) {
    const dialog = this.openDialog(scope === "occurrence" ? "Delete this occurrence?" :
      event.series ? "Delete the whole series?" : "Delete shadow event?");
    dialog.createEl("p", { text: event.title });
    dialog.createEl("p", { cls: "eventzoid-muted", text: "Dated notes stay in your vault." });
    const button = dialog.createEl("button", { text: "Delete", cls: "mod-warning", attr: { type: "button" } });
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
  }

  editEvent(event = null, scope = "series", draft = null) {
    const editingOccurrence = scope === "occurrence";
    const original = event && !editingOccurrence ? this.plugin.getShadow(event.shadowId) : event;
    if (event && !original) {
      new Notice("This shadow event no longer exists.");
      return;
    }
    const dialog = this.openDialog(event ? (editingOccurrence ? "Edit this occurrence" : event.series ? "Edit whole series" : "Edit shadow event") : "New shadow event");
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const { title, startDate, readFields } = this.eventFields(form, original ?? draft);
    const repeats = editingOccurrence ? null : this.repeatFields(form, original, startDate);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = form.createEl("button", { text: "Save shadow event", cls: "mod-cta", attr: { type: "submit" } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fields = readFields();
      if (!fields) {
        status.setText("Enter a title and a valid time range.");
        return;
      }
      const repeat = readRepeat(repeats?.(), fields);
      if (!repeat) {
        status.setText("Choose at least one weekday and a repeat end date on or after the start.");
        return;
      }
      save.disabled = true;
      try {
        await this.plugin.saveShadow(event, scope, fields, repeat);
        dialog.close();
        // Editing the series from a future occurrence keeps the viewed week in place.
        if (!event || editingOccurrence || !event.series) {
          await this.go(new Date(fields.startMs));
        }
      } catch (error) {
        status.setText(error.message || "Could not save the shadow event.");
        save.disabled = false;
      }
    });
    dialog.showModal();
    title.focus();
  }

  eventFields(form, original) {
    const title = this.input(form, "Title", "text", original?.title ?? "");
    title.required = true;
    const allDayLabel = form.createEl("label", { cls: "eventzoid-checkbox" });
    const allDay = allDayLabel.createEl("input", { attr: { type: "checkbox" } });
    allDay.checked = original?.allDay ?? false;
    allDayLabel.createSpan({ text: "All-day" });
    const today = new Date();
    const day = sameDay(this.week, mondayOf(today)) ? today : this.week;
    const defaultStart = this.plugin.schedule.start;
    const defaultEnd = startOfDay(day);
    defaultEnd.setMinutes(minutesOfDay(defaultStart) + 60);
    const [existingStart, existingStartTime] = (original?.start || "").split("T");
    const [existingEnd, existingEndTime] = (original?.end || "").split("T");
    const dates = form.createDiv("eventzoid-form-dates");
    const startDate = this.input(dates, "Start date", "date", existingStart || dateKey(day));
    const startTime = this.input(dates, "Start time", "time", existingStartTime || defaultStart);
    const endDate = this.input(dates, "End date", "date", existingEnd || dateKey(defaultEnd));
    const endTime = this.input(dates, "End time", "time", existingEndTime || clock(defaultEnd.getTime()));
    for (const field of [startDate, startTime, endDate, endTime]) field.required = true;
    const toggleTimes = () => {
      for (const field of [startTime, endTime]) {
        field.disabled = allDay.checked;
        field.parentElement.hidden = allDay.checked;
      }
    };
    allDay.addEventListener("change", toggleTimes);
    startDate.addEventListener("change", () => {
      if (endDate.value < startDate.value) endDate.value = startDate.value;
    });
    toggleTimes();
    const location = this.input(form, "Location", "text", original?.location || "");
    const descriptionField = form.createEl("label");
    descriptionField.createSpan({ text: "Description" });
    const description = descriptionField.createEl("textarea", { attr: { rows: "2" } });
    description.value = original?.description || "";
    return {
      title, startDate,
      readFields: () => readShadowFields({
        title: title.value, allDay: allDay.checked, location: location.value, description: description.value,
        start: startDate.value + (allDay.checked ? "" : "T" + startTime.value),
        end: endDate.value + (allDay.checked ? "" : "T" + endTime.value),
      }),
    };
  }

  repeatFields(form, original, startDate, forGoogle = false) {
    const label = form.createEl("label");
    label.createSpan({ text: "Repeat" });
    const select = label.createEl("select");
    const options = [["none", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]];
    if (forGoogle) options.push(["monthly", "Monthly"], ["yearly", "Yearly"]);
    for (const [value, text] of options) {
      select.createEl("option", { value, text });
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
    const until = this.input(form, "Repeat until (optional)", "date", original?.repeat?.until ?? "");
    const toggleRepeat = () => {
      group.hidden = select.value !== "weekly";
      until.parentElement.hidden = select.value === "none";
    };
    select.addEventListener("change", toggleRepeat);
    toggleRepeat();
    return () => ({
      type: select.value,
      weekdays: weekdays.filter(({ input }) => input.checked).map(({ weekday }) => weekday),
      until: select.value === "none" ? "" : until.value,
    });
  }

  async openGoogleEvent() {
    const connection = this.plugin.google;
    if (!connection.connected()) {
      this.openAccount();
      return;
    }
    if (!connection.canCreateEvents()) {
      this.openGooglePermissions();
      return;
    }

    const dialog = this.openDialog("New Google event");
    dialog.addClass("eventzoid-google-event-dialog");
    const loading = dialog.createEl("p", { cls: "eventzoid-muted", text: "Loading writable calendars…" });
    dialog.showModal();
    let calendars;
    try {
      calendars = (await connection.listCalendars()).filter(googleCalendarWritable);
    } catch (error) {
      loading.setText(error.message || "Could not load Google calendars.");
      return;
    }
    if (!dialog.open) return;
    if (!calendars.length) {
      loading.setText("No calendars are available for event creation.");
      return;
    }
    loading.remove();
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const calendarField = form.createEl("label");
    calendarField.createSpan({ text: "Google calendar" });
    const picker = calendarField.createEl("select");
    const rows = calendars.map((calendar) => ({ calendar, ...googleCalendarDisplay(calendar) }));
    rows.sort((a, b) => Number(Boolean(b.calendar.primary)) - Number(Boolean(a.calendar.primary)) || a.label.localeCompare(b.label));
    for (const { calendar, label } of rows) picker.createEl("option", { value: calendar.id, text: label });
    const preferred = calendars.find((calendar) => calendar.id === this.plugin.lastGoogleCalendar)
      ?? rows.find(({ calendar }) => googleCalendarVisible(calendar, this.plugin.googleVisibility))?.calendar;
    if (preferred) picker.value = preferred.id;
    const visibility = form.createDiv({ cls: "eventzoid-muted", text: "This calendar is hidden in EventZoid’s week view." });
    const updateVisibility = () => {
      const calendar = calendars.find(({ id }) => id === picker.value);
      visibility.hidden = !calendar || googleCalendarVisible(calendar, this.plugin.googleVisibility);
    };
    picker.addEventListener("change", updateVisibility);
    updateVisibility();
    const { title, startDate, readFields } = this.eventFields(form);
    const repeats = this.repeatFields(form, null, startDate, true);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = form.createEl("button", { text: "Create Google event", cls: "mod-cta", attr: { type: "submit" } });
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
        const sameWeek = sameDay(mondayOf(date), this.week);
        await this.go(date);
        if (sameWeek) this.reloadGoogle();
        new Notice("Google event created.");
      } catch (error) {
        status.setText(error.message || "Could not create the Google event.");
        save.disabled = false;
      }
    });
    title.focus();
  }

  openGooglePermissions() {
    const connection = this.plugin.google;
    const dialog = this.openDialog("Enable Google event creation");
    dialog.createEl("p", { text: "Google requires event write permission. Continue with the same Google account to enable creation for calendars you can edit." });
    const button = dialog.createEl("button", { text: "Continue to Google", cls: "mod-cta", attr: { type: "button" } });
    const status = dialog.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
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
        this.openGoogleEvent();
      } catch (error) {
        authorizing = button.disabled = false;
        if (dialog.open) status.setText(error.message || "Could not enable Google event creation.");
      }
    });
    dialog.showModal();
  }

  async openCalendars() {
    const dialog = this.openDialog("Calendars");
    const local = dialog.createDiv({ cls: "eventzoid-calendar-list", attr: { role: "group", "aria-label": "Local calendars" } });
    const row = local.createEl("label", { cls: "eventzoid-calendar-choice" });
    const routines = row.createEl("input", { attr: { type: "checkbox" } });
    routines.checked = this.plugin.showRoutines;
    const dot = row.createSpan({ cls: "eventzoid-source-dot", attr: { "aria-hidden": "true" } });
    dot.style.setProperty("--eventzoid-event-color", "var(--text-muted)");
    row.createSpan({ text: "Timed routines" });
    routines.addEventListener("change", async () => {
      routines.disabled = true;
      try {
        await this.plugin.queueSave((state) => { state.showRoutines = routines.checked; });
      } catch {
        routines.checked = this.plugin.showRoutines;
        new Notice("Could not save your routine calendar choice.");
      } finally {
        routines.disabled = false;
      }
    });
    const connection = this.plugin.google;
    if (!connection.connected()) {
      dialog.createEl("p", { text: "Connect Google Calendar to choose which calendars to show." });
      dialog.createEl("button", { text: "Connect Google Calendar", cls: "mod-cta", attr: { type: "button" } })
        .addEventListener("click", () => this.openAccount());
      dialog.showModal();
      return;
    }

    const status = dialog.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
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
      const form = dialog.createEl("form");
      const list = form.createDiv({ cls: "eventzoid-calendar-list", attr: { role: "group", "aria-label": "Visible Google calendars" } });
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
      const actions = form.createDiv("eventzoid-dialog-actions");
      const save = actions.createEl("button", { text: "Apply", cls: "mod-cta", attr: { type: "submit" } });
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        const changes = choices.filter(({ checkbox, visible }) => checkbox.checked !== visible);
        if (!changes.length) {
          dialog.close();
          return;
        }
        save.disabled = true;
        try {
          await this.plugin.saveGoogleVisibility(Object.fromEntries(changes.map(({ id, checkbox }) => [id, checkbox.checked])));
          dialog.close();
          this.plugin.reloadGoogle();
        } catch {
          status.setText("Could not save your calendar choices.");
          save.disabled = false;
        }
      });
    } catch (error) {
      status.setText(error.message || "Could not load calendars.");
    }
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
      const source = dialog.createEl("a", { text: "Weather by Open-Meteo", attr: { href: WEATHER_SOURCE } });
      source.addEventListener("click", (event) => { event.preventDefault(); openBrowser(WEATHER_SOURCE); });
      dialog.showModal();
    });
  }

  openWeatherLocation() {
    const dialog = this.openDialog("Weather location");
    const location = this.plugin.weatherLocation;
    if (location) dialog.createEl("p", { text: location.label });
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
    const city = this.input(form, "City", "search", "");
    city.required = true;
    city.minLength = 2;
    const actions = form.createDiv("eventzoid-dialog-actions");
    const find = actions.createEl("button", { text: "Find city", cls: "mod-cta", attr: { type: "submit" } });
    if (location) {
      actions.createEl("button", { text: "Turn off weather", attr: { type: "button" } }).addEventListener("click", async () => {
        try {
          await this.plugin.saveWeatherLocation(null);
          dialog.close();
        } catch { new Notice("Could not save your weather settings."); }
      });
    }
    const results = dialog.createDiv("eventzoid-search-results");
    const status = dialog.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    dialog.createEl("p", { cls: "eventzoid-muted", text: "City search and forecasts use Open-Meteo." });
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
      ? connection.canCreateEvents() ? "Connected with permission to create Google events." : "Connected with read-only access."
      : "Connect an account to see existing Google Calendar events and calendar colours." });
    const actions = dialog.createDiv("eventzoid-dialog-actions");
    if (connection.connected()) {
      actions.createEl("button", { text: "Refresh Google events", cls: "mod-cta", attr: { type: "button" } })
        .addEventListener("click", () => { dialog.close(); this.plugin.reloadGoogle(); });
      actions.createEl("button", { text: "Disconnect Google", attr: { type: "button" } })
        .addEventListener("click", () => {
          connection.disconnect();
          this.plugin.clearGoogle();
          dialog.close();
        });
      dialog.showModal();
      return;
    }

    const setup = actions.createEl("button", { text: "Open Google Personal setup", attr: { type: "button" } });
    const api = actions.createEl("button", { text: "Enable Calendar API", attr: { type: "button" } });
    setup.addEventListener("click", () => openBrowser(GOOGLE_SETUP_URL));
    api.addEventListener("click", () => openBrowser(CALENDAR_API_SETUP));
    const fileLabel = dialog.createEl("label", { cls: "eventzoid-client-file" });
    fileLabel.createSpan({ text: "Choose Google client JSON" });
    const input = fileLabel.createEl("input", { attr: { type: "file", accept: ".json,application/json" } });
    const signIn = dialog.createEl("button", { text: "Sign in with Google", cls: "mod-cta", attr: { type: "button" } });
    signIn.disabled = true;
    const status = dialog.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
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
        dialog.close();
        this.plugin.reloadGoogle();
      } catch (error) {
        inProgress = false;
        if (!dialog.open) return;
        status.setText(error.message);
        input.disabled = false;
        signIn.disabled = false;
      }
    });
    dialog.showModal();
  }
}

class DateNotesView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.creating = false;
  }

  getViewType() { return NOTES_VIEW_TYPE; }
  getDisplayText() { return "EventZoid notes"; }
  getIcon() { return "notebook-pen"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-sidebar");
    this.context = this.contentEl.createDiv("eventzoid-sidebar-context");
    this.renderContext();
  }

  setContext(event, day, calendarLeaf) {
    this.event = event;
    this.day = day;
    this.calendarLeaf = calendarLeaf;
    this.renderContext();
  }

  async calendarView() {
    if (this.calendarLeaf.view instanceof EventZoidView && this.calendarLeaf.view.contentEl.isConnected) {
      return this.calendarLeaf.view;
    }
    return (await this.plugin.openWeek()).view;
  }

  renderContext() {
    if (!this.context) return;
    this.context.empty();
    if (this.event?.source === "shadow") {
      const { shadowId, occurrence } = this.event;
      const current = this.plugin.getShadow(shadowId);
      const day = civilDate(this.day);
      this.event = current && visibleShadows([current], day, addDays(day, 1)).find((candidate) =>
        !candidate.series || candidate.occurrence === occurrence);
    }
    const event = this.event;
    if (!event) {
      this.context.createEl("p", { cls: "eventzoid-muted", text: "Open an event to see its notes." });
      return;
    }
    const header = this.context.createDiv("eventzoid-sidebar-event");
    if (event.color) header.style.setProperty("--eventzoid-event-color", event.color);
    header.toggleClass("is-shadow", event.source === "shadow");
    header.createEl("h3", { text: event.title });
    renderEventDetails(header, event);
    if (event.source === "shadow") {
      const actions = header.createDiv("eventzoid-sidebar-event-actions");
      for (const [action, label] of [["edit", "Edit shadow event"], ["delete", "Delete shadow event"]]) {
        actions.createEl("button", { text: label, attr: { type: "button" } }).addEventListener("click", async () => {
          try {
            const view = await this.calendarView();
            view.chooseScope(event, action);
          } catch {
            new Notice("Could not open the shadow event controls.");
          }
        });
      }
    }
    if (event.seriesNoteKey) {
      this.renderNoteSection("This occurrence", "New occurrence note", event.noteKey, "This occurrence");
      this.renderNoteSection("Series notes", "New series note", event.seriesNoteKey, "Series");
    } else {
      this.renderNoteSection("Event notes", "New note", event.noteKey, "Event");
    }
  }

  renderNoteSection(title, buttonLabel, eventKey, type) {
    const section = this.context.createEl("section", { attr: { "aria-label": title } });
    const toolbar = section.createDiv("eventzoid-note-toolbar");
    toolbar.createEl("h4", { text: title });
    const add = toolbar.createEl("button", { text: buttonLabel, cls: "mod-cta", attr: { type: "button" } });
    add.disabled = this.creating;
    add.addEventListener("click", async () => {
      if (this.creating) return;
      this.creating = true;
      const { day, calendarLeaf, event } = this;
      this.renderContext();
      try {
        const file = await this.plugin.createDatedNote(day, eventKey, type);
        if (day === this.day && calendarLeaf === this.calendarLeaf && event?.noteKey === this.event?.noteKey) {
          await this.openNote(file, calendarLeaf, true);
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
      button.addEventListener("click", () => this.openNote(note, this.calendarLeaf));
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
    const view = await this.calendarView();
    const modal = view.openDialog("Move note to Trash?");
    modal.createEl("p", { text: path });
    const actions = modal.createDiv("eventzoid-dialog-actions");
    const cancel = actions.createEl("button", { text: "Cancel", attr: { type: "button" } });
    const move = actions.createEl("button", { text: "Move to Trash", cls: "mod-warning", attr: { type: "button" } });
    cancel.addEventListener("click", () => modal.close());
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

  async openNote(file, calendarLeaf, isNew = false) {
    try {
      await this.plugin.openNoteBeside(file, calendarLeaf, isNew);
    } catch {
      new Notice("Could not open the note in Obsidian’s editor.");
    }
  }
}

module.exports = class EventZoidPlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) ?? {};
    this.schedule = readSchedule(data.schedule);
    this.showRoutines = data.showRoutines !== false;
    this.shadows = Array.isArray(data.shadows) ? data.shadows : [];
    this.googleVisibility = Object.fromEntries(Object.entries(data.googleVisibility ?? {})
      .filter(([, visible]) => typeof visible === "boolean"));
    this.weatherLocation = readWeatherLocation(data.weatherLocation);
    this.weather = new Weather();
    this.assistModel = typeof data.assistModel === "string" ? data.assistModel : "";
    this.assistSettings = Object.fromEntries(Object.entries(data.assistSettings ?? {})
      .filter(([, settings]) => settings && typeof settings === "object"));
    this.llama = new LlamaClient();
    this.stateWrites = Promise.resolve();
    this.notes = new Map();
    this.noteEditors = new WeakMap();
    this.google = new GoogleCalendar(this.app.secretStorage);
    this.habits = new RoutineStore(this.app.vault, (path) => this.ensureNoteFolder(path));

    this.registerView(VIEW_TYPE, (leaf) => new EventZoidView(leaf, this));
    this.registerView(NOTES_VIEW_TYPE, (leaf) => new DateNotesView(leaf, this));
    this.registerView(SCRATCH_VIEW_TYPE, (leaf) => new ScratchView(leaf, this));
    this.registerView(DAY_VIEW_TYPE, (leaf) => new DayView(leaf, this));
    this.addCommand({ id: "open", name: "Open week view", callback: () => this.openWeek() });
    this.addCommand({ id: "scratch", name: "Open Scratch", callback: () => this.openMode(SCRATCH_VIEW_TYPE) });
    this.addCommand({ id: "scratch-new", name: "New scratch note", callback: () => this.openNewScratchNote() });
    this.addCommand({ id: "day", name: "Open Day", callback: () => this.openDay() });
    this.addCommand({ id: "google-new", name: "New Google event", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) await leaf.view.openGoogleEvent();
    } });
    this.addCommand({ id: "google", name: "Google Calendar sign-in", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) leaf.view.openAccount();
    } });
    this.addRibbonIcon("calendar-days", "Open EventZoid", () => this.openWeek());

    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      const { workspace } = this.app;
      const type = leaf?.view.getViewType();
      if ([SCRATCH_VIEW_TYPE, DAY_VIEW_TYPE].includes(type) && !workspace.rightSplit.collapsed) {
        const datedNotes = workspace.getLeavesOfType(NOTES_VIEW_TYPE)
          .find((item) => item.view.containerEl.getBoundingClientRect().width > 0);
        if (datedNotes) {
          this.restoreDatedNotes = true;
          workspace.rightSplit.collapse();
        }
      } else if (type === VIEW_TYPE && this.restoreDatedNotes) {
        this.restoreDatedNotes = false;
        workspace.rightSplit.expand();
      }
    }));

    this.app.workspace.onLayoutReady(() => {
      for (const file of this.app.vault.getMarkdownFiles()) this.indexNote(file);
      this.redraw(true);
    });
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (this.indexNote(file)) this.redraw(true);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!(file instanceof TFile)) return;
      const previous = this.notes.get(oldPath);
      this.notes.delete(oldPath);
      if (previous) this.notes.set(file.path, { ...previous, file });
      if (this.indexNote(file) || previous) this.redraw(true);
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (this.notes.delete(file.path)) this.redraw(true);
    }));
  }

  onunload() {
    this.google?.dispose();
  }

  renderModes(parent, origin) {
    const modes = parent.createDiv({ cls: "eventzoid-mode-switch", attr: { role: "group", "aria-label": "EventZoid mode" } });
    for (const [type, name] of [[VIEW_TYPE, "Week"], [DAY_VIEW_TYPE, "Day"], [SCRATCH_VIEW_TYPE, "Scratch"]]) {
      const button = modes.createEl("button", { text: name, attr: { type: "button" } });
      if (type === origin.view.getViewType()) {
        button.setAttribute("aria-current", "true");
      } else {
        button.addEventListener("click", () => {
          this.openMode(type, origin).catch(() => new Notice("Could not open " + name + "."));
        });
      }
    }
  }

  openWeek() { return this.openMode(VIEW_TYPE); }

  openDay(day, origin) { return this.openMode(DAY_VIEW_TYPE, origin, day); }

  async openNewScratchNote() {
    if (this.openingScratchNote) return;
    this.openingScratchNote = true;
    try {
      const leaf = await this.openMode(SCRATCH_VIEW_TYPE);
      if (!(leaf.view instanceof ScratchView)) throw new Error("Scratch view is unavailable.");
      await leaf.view.createNote();
    } catch {
      new Notice("Could not open a new scratch note.");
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
      if (leaf.view instanceof DayView) await leaf.view.showDay(day ?? leaf.view.key);
    }
    if (type === SCRATCH_VIEW_TYPE) await leaf.loadIfDeferred();
    workspace.setActiveLeaf(leaf, { focus: true });
    return leaf;
  }

  async showEventNotes(event, day, calendarLeaf) {
    const { workspace } = this.app;
    let [leaf] = workspace.getLeavesOfType(NOTES_VIEW_TYPE);
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) throw new Error("Could not open the right sidebar.");
      await leaf.setViewState({ type: NOTES_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred();
    if (leaf.view instanceof DateNotesView) {
      leaf.view.setContext(event, day, calendarLeaf);
    }
  }

  async openNoteBeside(file, origin, isNew) {
    const { workspace } = this.app;
    const markdownLeaves = workspace.getLeavesOfType("markdown");
    const group = origin.parent;
    const previous = this.noteEditors.get(group);
    let leaf = previous?.leaf;
    if (!markdownLeaves.includes(leaf) || leaf.view.file !== previous.file || (leaf.getViewState().pinned && previous.file !== file)) {
      const companion = [VIEW_TYPE, DAY_VIEW_TYPE].some((type) => workspace.getLeavesOfType(type).includes(origin));
      leaf = companion ? workspace.createLeafBySplit(origin, "vertical") : workspace.getLeaf("tab");
    }
    await leaf.openFile(file, { active: true, state: { mode: "source" } });
    this.noteEditors.set(group, { leaf, file });
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    if (leaf.view instanceof MarkdownView) {
      const { editor } = leaf.view;
      if (isNew) editor.setCursor(editor.lastLine(), 0);
      editor.focus();
    }
  }

  weekViews() {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((leaf) => leaf.view).filter((view) => view instanceof EventZoidView && view.heading);
  }

  redraw(refreshDayLinks = false) {
    for (const view of this.weekViews()) view.render();
    for (const leaf of this.app.workspace.getLeavesOfType(NOTES_VIEW_TYPE)) {
      if (leaf.view instanceof DateNotesView) leaf.view.renderContext();
    }
    if (refreshDayLinks) this.refreshDayLinks();
  }

  refreshDayLinks() {
    for (const leaf of this.app.workspace.getLeavesOfType(DAY_VIEW_TYPE)) {
      if (leaf.view instanceof DayView) leaf.view.refreshEventKeys();
    }
  }

  reloadGoogle() {
    for (const view of this.weekViews()) view.reloadGoogle();
    this.refreshDayLinks();
  }

  clearGoogle() { this.reloadGoogle(); }

  indexNote(file) {
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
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

  async noteEventKeysForDay(key) {
    const noteKeys = new Set([...this.notes.values()].map(({ eventKey }) => eventKey).filter(Boolean));
    if (!noteKeys.size) return [];
    const first = civilDate(key);
    const after = addDays(first, 1);
    const events = visibleShadows(this.shadows, first, after);
    if (this.google.connected() && [...noteKeys].some((noteKey) => noteKey.startsWith('["google",'))) {
      const calendars = (await this.google.listCalendars()).filter((calendar) => googleCalendarVisible(calendar, this.googleVisibility));
      const groups = await this.google.weekEvents(startOfDay(first), startOfDay(after), calendars);
      events.push(...groups.flatMap(({ source, items }) => items.map((item) => normalizeGoogleEvent(item, source)).filter(Boolean)));
    }
    const from = startOfDay(first).getTime();
    const to = startOfDay(after).getTime();
    const activeKeys = events.filter((event) => event.startMs < to && event.endMs > from)
      .flatMap((event) => [event.noteKey, event.seriesNoteKey]).filter((eventKey) => noteKeys.has(eventKey));
    return [...new Set(activeKeys)].sort();
  }

  async createDatedNote(day, eventKey, type) {
    if (!civilDate(day)) throw new Error("Choose a calendar date first.");
    const folder = NOTE_FOLDER + "/" + day;
    await this.ensureNoteFolder(NOTE_FOLDER);
    const dateLine = DATE_PROPERTY + ": " + JSON.stringify(day) + "\n";
    const eventLine = eventKey ? EVENT_PROPERTY + ": " + JSON.stringify(eventKey) + "\n" : "";
    const typeLine = TYPE_PROPERTY + ": " + JSON.stringify(type) + "\n";
    const file = await this.createNoteFile(folder, "Untitled note", "---\n" + dateLine + eventLine + typeLine + "---\n\n");
    this.notes.set(file.path, { file, day, eventKey });
    this.redraw(Boolean(eventKey));
    return file;
  }

  createScratchNote() {
    const content = `---\n${DATE_PROPERTY}: "${dateKey(new Date())}"\n${TYPE_PROPERTY}: Scratch\n---\n\n`;
    return this.createNoteFile(SCRATCH_FOLDER, "Untitled scratch", content);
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

  async createNoteFile(folder, basename, content) {
    const { vault } = this.app;
    await this.ensureNoteFolder(folder);
    for (let suffix = 1; suffix <= 1000; suffix++) {
      const filePath = folder + "/" + basename + (suffix === 1 ? "" : " " + suffix) + ".md";
      if (vault.getAbstractFileByPath(filePath)) continue;
      try {
        return await vault.create(filePath, content);
      } catch (error) {
        if (!vault.getAbstractFileByPath(filePath)) throw error;
      }
    }
    throw new Error("Could not find a free note name.");
  }

  queueSave(update, refreshDayLinks = false) {
    const write = this.stateWrites.then(async () => {
      const state = {
        schedule: { ...this.schedule, days: [...this.schedule.days] },
        showRoutines: this.showRoutines,
        shadows: this.shadows.map((item) => structuredClone(item)),
        googleVisibility: this.googleVisibility,
        weatherLocation: this.weatherLocation,
        assistModel: this.assistModel,
        assistSettings: this.assistSettings,
      };
      update(state);
      await this.saveData(state);
      this.schedule = state.schedule;
      this.showRoutines = state.showRoutines;
      this.shadows = state.shadows;
      this.googleVisibility = state.googleVisibility;
      this.weatherLocation = state.weatherLocation;
      this.assistModel = state.assistModel;
      this.assistSettings = state.assistSettings;
      this.redraw(refreshDayLinks);
    });
    this.stateWrites = write.catch(() => {});
    return write;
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

  getShadow(id) { return this.shadows.find((event) => event?.id === id); }

  saveShadow(event, scope, fields, repeat) {
    return this.queueSave((state) => {
      if (!event) {
        state.shadows.push({ id: randomUUID(), ...shadowFields(fields), repeat, exceptions: {} });
        return;
      }

      const i = state.shadows.findIndex((series) => series?.id === event.shadowId);
      if (i === -1) throw new Error("This shadow event no longer exists.");
      const series = state.shadows[i];
      if (scope === "occurrence") {
        if (!series.repeat || series.repeat.type === "none") throw new Error("This shadow event is no longer recurring.");
        (series.exceptions ??= {})[event.occurrence] = shadowFields(fields);
      } else {
        const exceptions = repeat.type !== "none" ? series.exceptions ?? {} : {};
        state.shadows[i] = { id: series.id, ...shadowFields(fields), repeat, exceptions };
      }
    }, true);
  }

  deleteShadow(event, scope) {
    return this.queueSave((state) => {
      const i = state.shadows.findIndex((series) => series?.id === event.shadowId);
      if (i === -1) throw new Error("This shadow event no longer exists.");
      if (scope === "occurrence") {
        const series = state.shadows[i];
        if (!series.repeat || series.repeat.type === "none") throw new Error("This shadow event is no longer recurring.");
        (series.exceptions ??= {})[event.occurrence] = null;
      } else {
        state.shadows.splice(i, 1);
      }
    }, true);
  }
};

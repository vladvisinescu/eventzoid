const { ItemView, MarkdownView, Plugin, Notice, TFile, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");

const {
  DAYS, MINUTES_PER_DAY, readSchedule, minutesOfDay, addDays, mondayOf, sameDay, dateKey,
  startOfDay, clockMinutes, clock, isoWeek, civilDate, spanForDay, placeTimed, placeAllDay,
  readShadowFields, readRepeat, shadowRecord, shadowFields, visibleShadows, normalizeGoogleEvent,
} = calendar;
const { GoogleCalendar, parseGoogleClient, openBrowser, GOOGLE_SETUP_URL, CALENDAR_API_SETUP } = google;

const VIEW_TYPE = "eventzoid-week";
const NOTES_VIEW_TYPE = "eventzoid-day-notes";
const NOTE_FOLDER = "EventZoid Notes";
const DATE_PROPERTY = "eventzoid-date";
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fullDayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long" });
const displayZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function eventWhen(event) {
  const dates = dateFormat.formatRange(new Date(event.startMs), new Date(event.endMs - 1));
  return dates + (event.allDay ? " · All-day" : " · " + clock(event.startMs) + "–" + clock(event.endMs));
}

function renderEventDetails(parent, event) {
  const meta = parent.createDiv("eventzoid-event-meta");
  if (event.color) meta.style.setProperty("--eventzoid-event-color", event.color);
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
    this.week = mondayOf(new Date());
    this.events = [];
    this.googleEvents = [];
    this.fetchId = 0;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "EventZoid"; }
  getIcon() { return "calendar-days"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid");
    const toolbar = this.contentEl.createDiv("eventzoid-toolbar");
    const period = toolbar.createDiv("eventzoid-period");
    this.heading = period.createEl("h2", { attr: { "aria-live": "polite" } });
    this.weekLabel = period.createSpan("eventzoid-week-number");
    const controls = toolbar.createDiv("eventzoid-controls");
    this.iconButton(controls, "Previous week", "chevron-left", () => this.go(addDays(this.week, -7)));
    controls.createEl("button", { text: "Today", attr: { type: "button" } })
      .addEventListener("click", () => this.go(mondayOf(new Date())));
    this.iconButton(controls, "Next week", "chevron-right", () => this.go(addDays(this.week, 7)));
    controls.createSpan({ cls: "eventzoid-current-view", text: "Week" });

    const actions = toolbar.createDiv("eventzoid-controls eventzoid-actions");
    actions.createSpan({ cls: "eventzoid-zone", text: displayZone });
    this.iconButton(actions, "New shadow event", "plus", () => this.editEvent());
    this.accountButton = this.iconButton(actions, "Google Calendar", "cloud", () => this.openAccount());
    this.status = this.contentEl.createDiv({ cls: "eventzoid-status", attr: { role: "status" } });
    this.iconButton(actions, "Find an event this week", "search", () => this.openSearch());
    this.iconButton(actions, "Work hours", "settings-2", () => this.openSchedule());

    this.scroller = this.contentEl.createDiv({
      cls: "eventzoid-scroll",
      attr: { tabindex: "0", "aria-label": "Week time grid" },
    });
    const table = this.scroller.createDiv("eventzoid-table");
    const head = table.createDiv("eventzoid-head");
    this.headers = head.createDiv("eventzoid-row eventzoid-header");
    this.headers.createDiv("eventzoid-corner");
    this.dateLabels = DAYS.map(() => this.headers.createDiv("eventzoid-date"));
    this.allDay = head.createDiv("eventzoid-row eventzoid-all-day");

    this.body = table.createDiv("eventzoid-row eventzoid-body");
    const times = this.body.createDiv("eventzoid-times");
    for (let hour = 0; hour < 24; hour++) {
      times.createDiv({ cls: "eventzoid-hour", text: String(hour).padStart(2, "0") + ":00" });
    }
    this.columns = DAYS.map(() => {
      const column = this.body.createDiv("eventzoid-day");
      column.createDiv({ cls: "eventzoid-band", attr: { "aria-hidden": "true" } });
      const timed = column.createDiv("eventzoid-timed");
      const now = column.createDiv({ cls: "eventzoid-now", attr: { "aria-hidden": "true" } });
      return { column, timed, now };
    });

    this.render();
    this.reloadGoogle();
    this.scroller.ownerDocument.defaultView.requestAnimationFrame(() => this.scrollToWorkday());
    this.minuteTimer = this.scroller.ownerDocument.defaultView.setInterval(() => this.updateToday(), 30000);
  }

  async onClose() {
    this.scroller?.ownerDocument.defaultView.clearInterval(this.minuteTimer);
    this.dialog?.close();
    this.fetchId++;
  }

  iconButton(parent, label, icon, callback) {
    const button = parent.createEl("button", {
      cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(button, icon);
    button.addEventListener("click", callback);
    return button;
  }

  go(monday) {
    if (!sameDay(this.week, monday)) this.googleEvents = [];
    this.week = monday;
    this.render();
    this.reloadGoogle();
  }

  async reloadGoogle() {
    const id = ++this.fetchId;
    const google = this.plugin.google;
    this.accountButton.classList.toggle("is-connected", google.connected());
    if (!google.connected()) {
      this.googleEvents = [];
      this.status.setText("Sign in to show Google Calendar events.");
      this.render();
      return;
    }
    this.status.setText("Loading Google Calendar…");
    this.status.classList.remove("is-error");
    try {
      const first = startOfDay(this.week);
      const after = startOfDay(addDays(this.week, 7));
      const calendars = await google.weekEvents(first, after);
      if (id !== this.fetchId) return;
      this.googleEvents = calendars.flatMap(({ source, items }) =>
        items.map((item) => normalizeGoogleEvent(item, source)).filter(Boolean));
      this.status.empty();
      this.render();
    } catch (error) {
      if (id !== this.fetchId) return;
      this.status.setText(error.message || "Google Calendar is temporarily unavailable.");
      this.status.classList.add("is-error");
    }
  }

  scrollToWorkday() {
    if (!this.body.clientHeight) return;
    const minute = Math.max(0, minutesOfDay(this.plugin.schedule.start) - 60);
    this.scroller.scrollTop = this.body.clientHeight * minute / MINUTES_PER_DAY;
  }

  updateSchedule() {
    if (!this.body) return;
    const { start, end, days } = this.plugin.schedule;
    this.body.style.setProperty("--eventzoid-start", (minutesOfDay(start) / MINUTES_PER_DAY) * 100 + "%");
    this.body.style.setProperty("--eventzoid-duration",
      ((minutesOfDay(end, true) - minutesOfDay(start)) / MINUTES_PER_DAY) * 100 + "%");
    for (const [index, { column }] of this.columns.entries()) column.toggleClass("is-workday", days.includes(index));
    const label = days.map((index) => DAYS[index].slice(0, 3)).join(", ");
    this.scroller.setAttribute("aria-label", days.length
      ? "Week time grid. Work hours " + start + " to " + end + ", " + label : "Week time grid");
  }

  updateToday() {
    const today = new Date();
    const top = clockMinutes(today) * 100 / MINUTES_PER_DAY + "%";
    for (const [index, { column, now }] of this.columns.entries()) {
      const isToday = sameDay(addDays(this.week, index), today);
      const header = this.dateLabels[index];
      header.toggleClass("is-today", isToday);
      column.toggleClass("is-today", isToday);
      if (isToday) header.setAttribute("aria-current", "date");
      else header.removeAttribute("aria-current");
      now.style.top = top;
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
    this.events = [...this.googleEvents, ...visibleShadows(this.plugin.shadows, first, addDays(last, 1))]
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

    for (const [index, { timed }] of this.columns.entries()) {
      const date = dates[index];
      const header = this.dateLabels[index];
      header.empty();
      header.createSpan({ cls: "eventzoid-weekday", text: weekdayFormat.format(date) });
      header.createSpan({ cls: "eventzoid-date-number", text: String(date.getDate()) });
      timed.empty();
      const spans = this.events.filter((event) => !event.allDay)
        .map((event) => spanForDay(event, date)).filter(Boolean);
      for (const { event, start, end, lane, lanes } of placeTimed(spans)) {
        const card = this.eventCard(timed, event, days[index], end - start);
        card.style.top = start * 100 / MINUTES_PER_DAY + "%";
        card.style.height = (end - start) * 100 / MINUTES_PER_DAY + "%";
        card.style.left = "calc(" + lane * 100 / lanes + "% + 3px)";
        card.style.width = "calc(" + 100 / lanes + "% - 6px)";
      }
    }
    this.updateSchedule();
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
        choice.addEventListener("click", () => this.selectEvent(event, dateKey(new Date(
          Math.max(event.startMs, startOfDay(this.week).getTime())))));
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
    const start = this.input(times, "Start", "text", schedule.start);
    const end = this.input(times, "End", "text", schedule.end);
    for (const field of [start, end]) field.maxLength = 5;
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
        status.setText("Enter valid times with the end later than the start.");
        return;
      }

      save.disabled = true;
      status.empty();
      try {
        await this.plugin.saveSchedule({
          days: dayInputs.flatMap((input, index) => input.checked ? [index] : []),
          start: startTime,
          end: endTime,
        });
        dialog.close();
        new Notice("Work hours saved.");
      } catch {
        status.setText("Could not save the schedule.");
        save.disabled = false;
      }
    });
    dialog.showModal();
  }

  eventCard(parent, event, day, spanMinutes) {
    const card = parent.createDiv({
      cls: "eventzoid-event " + (event.allDay ? "eventzoid-pill" : "eventzoid-card"),
    });
    card.toggleClass("is-shadow", event.source === "shadow");
    if (event.color) card.style.setProperty("--eventzoid-event-color", event.color);
    const open = card.createEl("button", {
      cls: "eventzoid-event-open",
      attr: { type: "button", "aria-label": event.title, title: event.title + " · " + event.calendar },
    });
    open.createSpan({ cls: "eventzoid-event-title", text: event.title });
    if (spanMinutes >= 50) {
      open.createSpan({ cls: "eventzoid-event-time", text: clock(event.startMs) + "–" + clock(event.endMs) });
    }
    open.addEventListener("click", () => this.selectEvent(event, day));

    const notes = this.plugin.notesFor(day);
    if (!notes.length) return card;
    const max = spanMinutes >= 115 ? 3 : spanMinutes >= 90 ? 2 : 0;
    const lineLimit = Math.min(max, notes.length);
    const stack = card.createDiv(max ? "eventzoid-card-notes" : "eventzoid-note-count");
    const visible = notes.length > lineLimit ? Math.max(0, lineLimit - 1) : lineLimit;
    for (const note of notes.slice(0, visible)) {
      const link = stack.createEl("button", { text: note.basename, attr: { title: note.basename, type: "button" } });
      link.addEventListener("click", () => this.openDateSidebar(event, day, note));
    }
    if (notes.length > visible) {
      const extra = max ? "+" + (notes.length - visible) + " more" : String(notes.length);
      const more = stack.createEl("button", {
        attr: { type: "button", "aria-label": "Show " + notes.length + " notes for " + day },
      });
      if (!max) setIcon(more.createSpan(), "file-text");
      more.createSpan({ text: extra });
      more.addEventListener("click", () => this.openDateSidebar(event, day));
    }
    return card;
  }

  openDateSidebar(event, day, note) {
    this.plugin.showDate(event, day, this.leaf, note).catch(() => new Notice("Could not open the dated notes sidebar."));
  }

  selectEvent(event, day) {
    const dialog = this.openDialog(event.title);
    renderEventDetails(dialog, event);
    const actions = dialog.createDiv("eventzoid-dialog-actions");
    const sidebar = actions.createEl("button", {
      cls: "mod-cta", text: "Open notes sidebar", attr: { type: "button" },
    });
    sidebar.addEventListener("click", () => {
      dialog.close();
      this.openDateSidebar(event, day);
    });
    if (event.source === "shadow") {
      actions.createEl("button", { text: "Edit shadow event", attr: { type: "button" } })
        .addEventListener("click", () => this.chooseScope(event, "edit"));
      actions.createEl("button", { text: "Delete shadow event", attr: { type: "button" } })
        .addEventListener("click", () => this.chooseScope(event, "delete"));
    }
    dialog.showModal();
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

  editEvent(event = null, scope = "series") {
    const editingOccurrence = scope === "occurrence";
    const original = event && !editingOccurrence ? this.plugin.getShadow(event.shadowId) : event;
    if (event && !original) {
      new Notice("This shadow event no longer exists.");
      return;
    }
    const dialog = this.openDialog(event ? (editingOccurrence ? "Edit this occurrence" : event.series ? "Edit whole series" : "Edit shadow event") : "New shadow event");
    const form = dialog.createEl("form", { cls: "eventzoid-event-form" });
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
    const repeats = editingOccurrence ? null : this.repeatFields(form, original, startDate);
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const save = form.createEl("button", { text: "Save shadow event", cls: "mod-cta", attr: { type: "submit" } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fields = readShadowFields({
        title: title.value, allDay: allDay.checked, location: location.value, description: description.value,
        start: startDate.value + (allDay.checked ? "" : "T" + startTime.value),
        end: endDate.value + (allDay.checked ? "" : "T" + endTime.value),
      });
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
          const next = mondayOf(new Date(fields.startMs));
          if (!sameDay(next, this.week)) this.go(next);
        }
      } catch (error) {
        status.setText(error.message || "Could not save the shadow event.");
        save.disabled = false;
      }
    });
    dialog.showModal();
    title.focus();
  }

  repeatFields(form, original, startDate) {
    const label = form.createEl("label");
    label.createSpan({ text: "Repeat" });
    const select = label.createEl("select");
    for (const [value, text] of [["none", "Never"], ["daily", "Daily"], ["weekly", "Weekly"]]) {
      select.createEl("option", { value, text });
    }
    select.value = original?.repeat?.type ?? "none";
    const group = form.createEl("fieldset", { cls: "eventzoid-weekdays" });
    group.createEl("legend", { text: "Repeat on" });
    const weekdays = DAYS.map((name, i) => {
      const weekday = (i + 1) % 7;
      const label = group.createEl("label");
      const input = label.createEl("input", { attr: { type: "checkbox" } });
      const startingDay = civilDate(startDate.value)?.getDay();
      input.checked = original?.repeat?.weekdays?.length
        ? original.repeat.weekdays.includes(weekday) : startingDay === weekday;
      label.createSpan({ text: name.slice(0, 3) });
      return { input, weekday };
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

  openAccount() {
    const connection = this.plugin.google;
    const dialog = this.openDialog("Google Calendar");
    dialog.createEl("p", { text: connection.connected()
      ? "Connected with read-only access."
      : "Connect an account to see existing Google Calendar events and calendar colours." });
    const actions = dialog.createDiv("eventzoid-dialog-actions");
    if (connection.connected()) {
      actions.createEl("button", { text: "Refresh Google events", cls: "mod-cta", attr: { type: "button" } })
        .addEventListener("click", () => { dialog.close(); this.reloadGoogle(); });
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

  renderContext() {
    if (!this.context) return;
    this.context.empty();
    if (!this.day) {
      this.context.createEl("p", { cls: "eventzoid-muted", text: "Open an event to see its date’s notes." });
      return;
    }
    if (this.event) {
      const header = this.context.createDiv("eventzoid-sidebar-event");
      header.createEl("h3", { text: this.event.title });
      renderEventDetails(header, this.event);
    }
    const toolbar = this.context.createDiv("eventzoid-note-toolbar");
    toolbar.createEl("h4", { text: fullDayFormat.format(civilDate(this.day)) + " notes" });
    const add = toolbar.createEl("button", { text: "New note", cls: "mod-cta", attr: { type: "button" } });
    add.disabled = this.creating;
    add.addEventListener("click", async () => {
      if (this.creating) return;
      this.creating = true;
      add.disabled = true;
      const { day, calendarLeaf } = this;
      try {
        const file = await this.plugin.createDatedNote(day);
        if (day === this.day && calendarLeaf === this.calendarLeaf) {
          await this.openNote(file, calendarLeaf, true);
        }
      } catch {
        new Notice("Could not create the dated note.");
      } finally {
        this.creating = false;
        this.renderContext();
      }
    });
    const notes = this.plugin.notesFor(this.day);
    if (!notes.length) {
      this.context.createEl("p", { cls: "eventzoid-muted", text: "No notes for this date yet." });
      return;
    }
    const list = this.context.createEl("ul", { cls: "eventzoid-sidebar-note-list" });
    for (const note of notes) {
      const row = list.createEl("li");
      const button = row.createEl("button", { attr: { type: "button", title: note.basename } });
      setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), "file-text");
      button.createSpan({ cls: "eventzoid-sidebar-note-name", text: note.basename });
      button.addEventListener("click", () => this.openNote(note, this.calendarLeaf));
    }
  }

  async openNote(file, calendarLeaf, isNew = false) {
    try {
      await this.plugin.openDatedNote(file, calendarLeaf, isNew);
    } catch {
      new Notice("Could not open the note in Obsidian’s editor.");
    }
  }
}

module.exports = class EventZoidPlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) ?? {};
    this.schedule = readSchedule(data.schedule);
    this.shadows = (Array.isArray(data.shadows) ? data.shadows : []).map(shadowRecord).filter(Boolean);
    this.stateWrites = Promise.resolve();
    this.notes = new Map();
    this.noteEditors = new WeakMap();
    this.google = new GoogleCalendar(this.app.secretStorage);

    this.registerView(VIEW_TYPE, (leaf) => new EventZoidView(leaf, this));
    this.registerView(NOTES_VIEW_TYPE, (leaf) => new DateNotesView(leaf, this));
    this.addCommand({ id: "open", name: "Open week view", callback: () => this.openWeek() });
    this.addCommand({ id: "google", name: "Google Calendar sign-in", callback: async () => {
      const leaf = await this.openWeek();
      if (leaf.view instanceof EventZoidView) leaf.view.openAccount();
    } });
    this.addRibbonIcon("calendar-days", "Open EventZoid", () => this.openWeek());

    this.app.workspace.onLayoutReady(() => {
      for (const file of this.app.vault.getMarkdownFiles()) this.indexNote(file);
      this.redraw();
    });
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (this.indexNote(file)) this.redraw();
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!(file instanceof TFile)) return;
      const previous = this.notes.get(oldPath);
      this.notes.delete(oldPath);
      if (previous) this.notes.set(file.path, { file, day: previous.day });
      if (this.indexNote(file) || previous) this.redraw();
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (this.notes.delete(file.path)) this.redraw();
    }));
  }

  onunload() {
    this.google?.dispose();
  }

  async openWeek() {
    const { workspace } = this.app;
    let [leaf] = workspace.getLeavesOfType(VIEW_TYPE);
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async showDate(event, day, calendarLeaf, note) {
    const { workspace } = this.app;
    let [leaf] = workspace.getLeavesOfType(NOTES_VIEW_TYPE);
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) throw new Error("Could not open the right sidebar.");
      await leaf.setViewState({ type: NOTES_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof DateNotesView) {
      leaf.view.setContext(event, day, calendarLeaf);
      if (note) await leaf.view.openNote(note, calendarLeaf);
    }
  }

  async openDatedNote(file, calendarLeaf, isNew) {
    const { workspace } = this.app;
    const markdownLeaves = workspace.getLeavesOfType("markdown");
    const previous = this.noteEditors.get(calendarLeaf);
    let leaf = previous?.leaf;
    if (!markdownLeaves.includes(leaf) || leaf.view.file !== previous.file || (leaf.getViewState().pinned && previous.file !== file)) {
      const origin = workspace.getLeavesOfType(VIEW_TYPE).includes(calendarLeaf) ? calendarLeaf : null;
      leaf = origin ? workspace.createLeafBySplit(origin, "vertical") : workspace.getLeaf("tab");
    }
    await leaf.openFile(file, { active: true, state: { mode: "source" } });
    this.noteEditors.set(calendarLeaf, { leaf, file });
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

  redraw() {
    for (const view of this.weekViews()) view.render();
    for (const leaf of this.app.workspace.getLeavesOfType(NOTES_VIEW_TYPE)) {
      if (leaf.view instanceof DateNotesView) leaf.view.renderContext();
    }
  }

  reloadGoogle() {
    for (const view of this.weekViews()) view.reloadGoogle();
  }

  clearGoogle() { this.reloadGoogle(); }

  indexNote(file) {
    const property = this.app.metadataCache.getFileCache(file)?.frontmatter?.[DATE_PROPERTY];
    if (!civilDate(property)) return this.notes.delete(file.path);
    if (this.notes.get(file.path)?.day === property) return false;
    this.notes.set(file.path, { file, day: property });
    return true;
  }

  notesFor(day) {
    return [...this.notes.values()].filter((note) => note.day === day)
      .map((note) => note.file).sort((a, b) => b.stat.ctime - a.stat.ctime || a.path.localeCompare(b.path));
  }

  async createDatedNote(day) {
    if (!civilDate(day)) throw new Error("Choose a calendar date first.");
    const { vault } = this.app;
    const folder = NOTE_FOLDER + "/" + day;
    for (const dir of [NOTE_FOLDER, folder]) {
      if (!vault.getAbstractFileByPath(dir)) {
        try {
          await vault.createFolder(dir);
        } catch (error) {
          if (!vault.getAbstractFileByPath(dir)) throw error;
        }
      }
    }
    for (let suffix = 1; suffix <= 1000; suffix++) {
      const filePath = folder + "/Untitled note" + (suffix === 1 ? "" : " " + suffix) + ".md";
      if (vault.getAbstractFileByPath(filePath)) continue;
      try {
        const file = await vault.create(filePath, "---\n" + DATE_PROPERTY + ": " + JSON.stringify(day) + "\n---\n\n");
        this.notes.set(file.path, { file, day });
        this.redraw();
        return file;
      } catch (error) {
        if (!vault.getAbstractFileByPath(filePath)) throw error;
      }
    }
    throw new Error("Could not find a free note name.");
  }

  queueSave(update) {
    const write = this.stateWrites.then(async () => {
      const state = {
        schedule: { ...this.schedule, days: [...this.schedule.days] },
        shadows: this.shadows.map((item) => structuredClone(item)),
      };
      update(state);
      await this.saveData(state);
      this.schedule = state.schedule;
      this.shadows = state.shadows;
      this.redraw();
    });
    this.stateWrites = write.catch(() => {});
    return write;
  }

  saveSchedule(schedule) {
    return this.queueSave((state) => { state.schedule = schedule; });
  }

  getShadow(id) { return this.shadows.find((event) => event.id === id); }

  saveShadow(event, scope, fields, repeat) {
    return this.queueSave((state) => {
      if (!event) {
        state.shadows.push({ id: randomUUID(), ...shadowFields(fields), repeat, exceptions: {} });
        return;
      }

      const i = state.shadows.findIndex((series) => series.id === event.shadowId);
      if (i === -1) throw new Error("This shadow event no longer exists.");
      const series = state.shadows[i];
      if (scope === "occurrence") {
        if (series.repeat.type === "none") throw new Error("This shadow event is no longer recurring.");
        series.exceptions[event.occurrence] = shadowFields(fields);
      } else {
        const exceptions = repeat.type !== "none" ? series.exceptions : {};
        state.shadows[i] = { id: series.id, ...shadowFields(fields), repeat, exceptions };
      }
    });
  }

  deleteShadow(event, scope) {
    return this.queueSave((state) => {
      const i = state.shadows.findIndex((series) => series.id === event.shadowId);
      if (i === -1) throw new Error("This shadow event no longer exists.");
      if (scope === "occurrence") {
        if (state.shadows[i].repeat.type === "none") throw new Error("This shadow event is no longer recurring.");
        state.shadows[i].exceptions[event.occurrence] = null;
      } else {
        state.shadows.splice(i, 1);
      }
    });
  }
};

// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { DAYS, EVENT_DURATIONS, MINUTES_PER_DAY, civilDate, minutesOfDay } = calendar;
const { groupHabitsByLabel, windowHours } = habits;
const { createPickerField } = pickers;

const startDate = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

function dropdown(parent, attr) {
  return parent.createSpan({ cls: "eventzoid-select" }).createEl("select", { attr });
}

function timingControls(row, windows, mode, initial) {
  const select = dropdown(row);
  const unscheduled = select.createEl("option", { text: "Any time", attr: { value: "any" } });
  select.createEl("option", { text: "Exact time", attr: { value: "exact" } });
  for (const window of windows) {
    select.createEl("option", { text: window.label + " · " + windowHours(window), attr: { value: window.id } });
  }
  select.value = mode;
  const input = createPickerField(row, { type: "time", value: initial, attr: { required: "", step: "60" } });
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

function routineWeekdayInputs(form, selected) {
  const days = form.createEl("fieldset", { cls: "eventzoid-routine-weekdays" });
  days.createEl("legend", { text: "Days" });
  return DAYS.map((dayName, index) => {
    const label = days.createEl("label", { attr: { title: dayName } });
    const input = label.createEl("input", { attr: { type: "checkbox", "aria-label": dayName } });
    input.checked = selected.includes(index);
    label.createSpan({ text: dayName.slice(0, 3) });
    return input;
  });
}

function habitLabelInput(form, habits, value = "") {
  const field = form.createEl("label", { text: "Label" });
  const input = field.createEl("input", { attr: { type: "text", maxlength: "60", placeholder: "Optional" } });
  input.value = value;
  const labels = groupHabitsByLabel(habits).map(({ label }) => label).filter(Boolean);
  if (labels.length) {
    const id = "eventzoid-habit-labels-" + randomUUID();
    input.setAttribute("list", id);
    const list = form.createEl("datalist", { attr: { id } });
    for (const label of labels) list.createEl("option", { attr: { value: label } });
  }
  return input;
}

function renderHabitTimings(form, windows, slots = [{ time: null }]) {
  const times = form.createEl("fieldset");
  times.createEl("legend", { text: "Timing" });
  const timeFields = times.createDiv("eventzoid-routine-time-fields");
  const timeInputs = [];
  const more = times.createEl("button", { text: "Add time slot", cls: "eventzoid-cta", attr: { type: "button" } });
  const updateTiming = () => {
    const single = timeInputs.length === 1;
    for (const [index, { select, unscheduled, input, remove }] of timeInputs.entries()) {
      updateTimingControls({ select, unscheduled, input }, single);
      select.setAttribute("aria-label", "Timing " + (index + 1));
      input.setAttribute("aria-label", "Scheduled time " + (index + 1));
      remove.setAttribute("aria-label", "Remove time slot " + (index + 1));
      remove.hidden = single;
    }
    more.hidden = single && timeInputs[0].select.value === "any";
  };
  const addTime = ({ id, time, window }) => {
    const row = timeFields.createDiv("eventzoid-routine-time-field");
    const fields = timingControls(row, windows, window ?? (time === null ? "any" : "exact"), time ?? "08:00");
    fields.select.addEventListener("change", updateTiming);
    const remove = row.createEl("button", { attr: { type: "button" } });
    setIcon(remove, "x");
    const field = { ...fields, id, remove };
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
  for (const slot of slots) addTime(slot);
  more.addEventListener("click", () => addTime({ time: "" }).focus());
  return () => timeInputs.map((field) => ({ ...timingFrom(field), id: field.id }));
}

function renderHabitEditor(panel, dialog, store, day, habit, windows, habits, onReturn) {
  const form = panel.createEl("form", { cls: "eventzoid-routine-form" });
  const nameLabel = form.createEl("label", { text: "Name" });
  const name = nameLabel.createEl("input", { attr: { type: "text", required: "", maxlength: "100" } });
  name.value = habit?.title ?? "";
  const description = form.createEl("textarea", { attr: { rows: "2", placeholder: "Description", "aria-label": "Habit description" } });
  description.value = habit?.description ?? "";
  const label = habitLabelInput(form, habits, habit?.label);
  const days = routineWeekdayInputs(form, habit?.weekdays ?? DAYS.map((_, index) => index));
  const readSlots = renderHabitTimings(form, windows, habit?.slots);
  const done = onReturn ?? (() => dialog.close());
  const { footer, save } = formFooter(form, habit ? "Save changes" : "Create habit", () => {
    const values = {
      name: name.value, label: label.value, description: description.value.trim(),
      weekdays: days.flatMap((input, index) => input.checked ? [index] : []), slots: readSlots(),
    };
    return habit ? store.editHabit(day, habit, values) : store.add({ day, ...values });
  }, done);
  if (habit && !onReturn) {
    const remove = footer.createEl("button", { text: "Delete habit", cls: "eventzoid-habit-delete", attr: { type: "button" } });
    const archive = footer.createEl("button", { text: "Archive habit", cls: "eventzoid-habit-archive", attr: { type: "button" } });
    footer.prepend(remove, archive);
    const confirm = panel.createDiv({ attr: { hidden: "" } });
    for (const [button, renderConfirm] of [[archive, renderHabitArchive], [remove, renderHabitDelete]]) {
      button.addEventListener("click", () => {
        if (save.disabled) return;
        form.hidden = true;
        confirm.hidden = false;
        const heading = dialog.querySelector(".eventzoid-dialog-heading h3");
        const title = button === archive ? "Archive habit?" : "Delete habit?";
        dialog.toggleClass("is-compact", true);
        heading.setText(title);
        dialog.setAttribute("aria-label", title);
        renderConfirm(confirm, store, day, habit, done, () => {
          confirm.empty();
          confirm.hidden = true;
          form.hidden = false;
          dialog.toggleClass("is-compact", false);
          heading.setText("Edit habit");
          dialog.setAttribute("aria-label", "Edit habit");
          button.focus();
        });
      });
    }
  }
  return name;
}

function renderHabitArchive(panel, store, day, habit, done, cancel = done) {
  const form = panel.createEl("form", { cls: "eventzoid-routine-form" });
  const from = startDate.format(civilDate(habit.effectiveFrom));
  form.createEl("p", { cls: "eventzoid-habit-confirmation", text:
    `Archive “${habit.title}” from ${from}? Earlier days and their check-ins stay in your history.` });
  const actions = formFooter(form, "Archive", () => store.archiveHabit(day, habit), done, { cancel });
  actions.cancel.focus();
}

function renderHabitDelete(panel, store, day, habit, done, cancel = done) {
  const form = panel.createEl("form", { cls: "eventzoid-routine-form" });
  form.createEl("p", { cls: "eventzoid-habit-confirmation", text:
    `Permanently delete “${habit.title}” and all its check-ins, including past days? This can’t be undone.` });
  const actions = formFooter(form, "Delete", () => store.deleteHabit(day, habit), done, { cancel, destructive: true });
  actions.cancel.focus();
}

function renderTimeWindows(panel, store, windows, done) {
  const form = panel.createEl("form", { cls: "eventzoid-routine-form" });
  const fields = windows.map(({ id, label, start, end }) => {
    const row = form.createDiv({ cls: "eventzoid-routine-window", attr: { role: "group", "aria-label": label } });
    row.createSpan({ text: label });
    const from = createPickerField(row, { type: "time", value: start, attr: { required: "", "aria-label": label + " start" } });
    row.createSpan({ text: "–", attr: { "aria-hidden": "true" } });
    const to = createPickerField(row, {
      type: "time", value: end, attr: { required: "", "aria-label": label + " end" },
      durationFor: (time) => {
        const difference = minutesOfDay(time) - minutesOfDay(from.value);
        return difference < 0 ? difference + MINUTES_PER_DAY : difference;
      },
    });
    const overnight = row.createSpan({ cls: "eventzoid-muted eventzoid-window-overnight", text: "next day" });
    const update = () => { overnight.hidden = !from.value || !to.value || to.value >= from.value; };
    row.addEventListener("input", update);
    update();
    return { id, from, to };
  });
  formFooter(form, "Save windows", () => store.setWindows(Object.fromEntries(
    fields.map(({ id, from, to }) => [id, { start: from.value, end: to.value }]),
  )), done);
}

function textTime(parent, label, value, start) {
  return createPickerField(parent, {
    label, type: "text", value, attr: { maxlength: "5" }, allowEndOfDay: Boolean(start),
    durationFor: start ? (time) => minutesOfDay(time, true) - minutesOfDay(start.value.trim()) : undefined,
  });
}

function renderWorkHours(panel, dialog, plugin) {
  const { schedule } = plugin;
  const form = panel.createEl("form", { cls: "eventzoid-settings" });
  const weekdays = form.createEl("fieldset", { cls: "eventzoid-routine-weekdays" });
  weekdays.createEl("legend", { text: "Workdays" });
  const dayInputs = DAYS.map((day, index) => {
    const label = weekdays.createEl("label", { attr: { title: day } });
    const input = label.createEl("input", { attr: { type: "checkbox", "aria-label": day } });
    input.checked = schedule.days.includes(index);
    label.createSpan({ text: day.slice(0, 3) });
    return input;
  });

  const ranges = form.createDiv("eventzoid-hours-grid");
  const work = ranges.createEl("fieldset");
  work.createEl("legend", { text: "Work hours" });
  const times = work.createDiv("eventzoid-time-settings");
  const start = textTime(times, "Starts", schedule.start);
  const end = textTime(times, "Ends", schedule.end, start);

  const view = ranges.createEl("fieldset", { cls: "eventzoid-visible-settings" });
  view.createEl("legend", { text: "Visible hours" });
  const mode = dropdown(view, { "aria-label": "Visible hours" });
  for (const [value, text] of [["full", "Full day"], ["work", "Work hours"], ["custom", "Custom range"]]) {
    mode.createEl("option", { attr: { value }, text });
  }
  mode.value = schedule.visible.mode;
  const visibleTimes = view.createDiv("eventzoid-time-settings");
  const visibleStart = textTime(visibleTimes, "Show from", schedule.visible.start);
  const visibleEnd = textTime(visibleTimes, "Show until", schedule.visible.end, visibleStart);
  const updateVisibleInputs = () => { visibleTimes.hidden = mode.value !== "custom"; };
  mode.addEventListener("change", updateVisibleInputs);
  updateVisibleInputs();
  const durationLabel = form.createEl("label", { cls: "eventzoid-event-duration", text: "Default event duration" });
  const duration = dropdown(durationLabel);
  for (const minutes of EVENT_DURATIONS) duration.createEl("option", { text: `${minutes} minutes`, attr: { value: String(minutes) } });
  duration.value = String(schedule.defaultEventDuration);
  const weekend = dropdown(form.createEl("label", { cls: "eventzoid-event-duration", text: "Weekend shortcut" }));
  for (const text of ["Saturday", "Sunday"]) weekend.createEl("option", { text });
  weekend.value = schedule.weekendDay;

  formFooter(form, "Save schedule", async () => {
    const startTime = start.value.trim();
    const endTime = end.value.trim();
    if (!(minutesOfDay(startTime) < minutesOfDay(endTime, true))) {
      throw new Error("Enter valid work hours with the end later than the start.");
    }
    const customStart = visibleStart.value.trim();
    const customEnd = visibleEnd.value.trim();
    const validCustom = minutesOfDay(customStart) < minutesOfDay(customEnd, true);
    if (mode.value === "custom" && !validCustom) {
      throw new Error("Enter a visible range with the end later than the start.");
    }
    try {
      await plugin.saveSchedule({
        days: dayInputs.flatMap((input, index) => input.checked ? [index] : []),
        start: startTime, end: endTime,
        defaultEventDuration: Number(duration.value),
        weekendDay: weekend.value,
        visible: {
          mode: mode.value,
          start: validCustom ? customStart : schedule.visible.start,
          end: validCustom ? customEnd : schedule.visible.end,
        },
      });
    } catch {
      throw new Error("Could not save the schedule.");
    }
  }, () => dialog.close());
}

function formFooter(form, label, write, done, { cancel = done, destructive = false } = {}) {
  const status = form.createDiv({ cls: "eventzoid-save-status", attr: { role: "alert" } });
  const footer = form.createDiv("eventzoid-dialog-actions eventzoid-routine-actions");
  const cancelButton = footer.createEl("button", { text: "Cancel", attr: { type: "button" } });
  cancelButton.addEventListener("click", () => cancel());
  const save = footer.createEl("button", {
    text: label, cls: destructive ? "mod-warning" : "eventzoid-cta", attr: { type: "submit" },
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = cancelButton.disabled = true;
    status.empty();
    try {
      await write();
      await done();
    } catch (error) {
      status.setText(error.message || "Could not save your changes.");
    } finally {
      save.disabled = cancelButton.disabled = false;
    }
  });
  return { footer, save, cancel: cancelButton };
}

async function showTimeWindows(panel, dialog, store) {
  panel.empty();
  try {
    const windows = await store.getWindows();
    if (!dialog.open) return;
    renderTimeWindows(panel, store, windows, () => dialog.close());
    return true;
  } catch (error) {
    if (dialog.open) panel.createDiv({ cls: "eventzoid-save-status", text: error.message || "Could not read the time windows." });
    return false;
  }
}

async function renderHabits(panel, dialog, store, day, focus = null) {
  let habits;
  try {
    habits = await store.listHabits(day);
  } catch (error) {
    if (dialog.open) {
      panel.empty();
      panel.createDiv({ cls: "eventzoid-save-status", attr: { role: "alert" }, text: error.message || "Could not read habits." });
    }
    return false;
  }
  if (!dialog.open) return false;
  panel.empty();
  const { actions: toolbar } = dialogs.footer(panel, dialog, "Done");
  const add = toolbar.createEl("button", { text: "Add habit", cls: "eventzoid-cta", attr: { type: "button" } });
  const status = panel.createDiv({ cls: "eventzoid-save-status", attr: { role: "alert" } });
  const returnToList = (id = "") => renderHabits(panel, dialog, store, day, id);
  let editorRequest = 0;
  const edit = async (habit) => {
    const request = ++editorRequest;
    status.empty();
    let windows;
    try {
      windows = await store.getWindows();
    } catch (error) {
      if (dialog.open && request === editorRequest) status.setText(error.message || "Could not read the time windows.");
      return;
    }
    if (!dialog.open || request !== editorRequest) return;
    panel.empty();
    const done = () => returnToList(habit?.id);
    panel.createEl("h4", { cls: "eventzoid-habit-pane-heading", text: habit ? "Edit habit" : "Add habit" });
    const name = renderHabitEditor(panel, dialog, store, day, habit, windows, habits, done);
    if (!panel.closest("[hidden]")) name.focus();
  };
  add.addEventListener("click", () => edit());

  let focusTarget = add;
  if (habits.length) {
    const list = panel.createEl("ul", { cls: "eventzoid-manage-habits", attr: { "aria-label": "Habits" } });
    for (const habit of habits) {
      const row = list.createEl("li");
      const name = row.createDiv("eventzoid-habit-list-name");
      name.createDiv({ text: habit.title });
      if (habit.label) name.createDiv({ cls: "eventzoid-muted eventzoid-habit-list-label", text: habit.label });
      const actions = row.createDiv("eventzoid-habit-list-actions");
      const editButton = actions.createEl("button", { text: "Edit", attr: { type: "button", "aria-label": `Edit ${habit.title}` } });
      const archive = actions.createEl("button", { text: "Archive", attr: { type: "button", "aria-label": `Archive ${habit.title}` } });
      const remove = actions.createEl("button", { text: "Delete", cls: "eventzoid-habit-delete", attr: {
        type: "button", "aria-label": `Delete ${habit.title}`,
      } });
      editButton.addEventListener("click", () => edit(habit));
      for (const [button, renderConfirm] of [[archive, renderHabitArchive], [remove, renderHabitDelete]]) {
        button.addEventListener("click", () => {
          editorRequest++;
          panel.empty();
          panel.createEl("h4", { cls: "eventzoid-habit-pane-heading", text: button === archive ? "Archive habit?" : "Delete habit?" });
          renderConfirm(panel, store, day, habit, () => returnToList(), () => returnToList(habit.id));
        });
      }
      if (habit.id === focus) focusTarget = editButton;
    }
  } else {
    panel.createEl("p", { cls: "eventzoid-muted", text: "No habits yet." });
  }
  panel.append(toolbar);
  if (focus !== null && !panel.closest("[hidden]")) focusTarget.focus();
  return true;
}

function renderHoursSettings(dialog, plugin, day, initial = "schedule") {
  dialog.addClass("eventzoid-hours-dialog");
  const id = "eventzoid-hours-" + randomUUID();
  const nav = dialog.createDiv({ cls: "eventzoid-hours-tabs", attr: { role: "tablist", "aria-label": "Calendar settings" } });
  const panels = dialog.createDiv("eventzoid-hours-panels");
  const tabs = [["display", "Display"], ["schedule", "Schedule"], ["windows", "Time windows"], ["habits", "Habits"], ["weather", "Weather"]].map(([key, text]) => {
    const tabId = id + "-" + key;
    const button = nav.createEl("button", { text, attr: { type: "button", role: "tab", id: tabId, "aria-controls": tabId + "-panel" } });
    const panel = panels.createDiv({ attr: { role: "tabpanel", id: tabId + "-panel", "aria-labelledby": tabId } });
    return { key, button, panel };
  });
  const [display, schedule, windows, habits, weather] = tabs.map(tab => tab.panel);
  display.createEl("p", { cls: "eventzoid-muted", text: "Display changes save immediately." });
  plugin.renderHabitPlacement(display);
  for (const [setting, text] of [
    ["showWeekAllDayEvents", "Show all-day events in Week and 5 days"],
    ["dimPastWeekEvents", "Dim past events"],
  ]) {
    const row = display.createEl("label", { cls: "eventzoid-calendar-choice" });
    const checkbox = row.createEl("input", { attr: { type: "checkbox" } });
    row.createSpan({ text });
    plugin.bindCalendarPreference(checkbox, "checked", setting);
  }
  dialogs.footer(display, dialog, "Done");
  renderWorkHours(schedule, dialog, plugin);
  plugin.renderWeatherLocation(dialog, weather);
  let windowLoad;
  const habitList = habits.createDiv();
  let habitLoad;
  const select = (index) => {
    tabs.forEach(({ button, panel }, i) => {
      button.setAttribute("aria-selected", String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      panel.hidden = i !== index;
    });
    if (tabs[index].key === "windows" && !windowLoad) {
      windowLoad = showTimeWindows(windows, dialog, plugin.habits).then((loaded) => {
        if (!loaded) windowLoad = null;
      });
    }
    if (tabs[index].key === "habits" && !habitLoad) {
      habitLoad = renderHabits(habitList, dialog, plugin.habits, day).then((loaded) => {
        if (!loaded) habitLoad = null;
      });
    }
  };
  tabs.forEach(({ button }, index) => {
    button.addEventListener("click", () => select(index));
    button.addEventListener("keydown", (event) => {
      const key = event.key;
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
      const next = key === "Home" ? 0 : key === "End" ? tabs.length - 1 : (index + (key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
      event.preventDefault();
      select(next);
      tabs[next].button.focus();
    });
  });
  select(tabs.findIndex(tab => tab.key === initial));
}

module.exports = { routineWeekdayInputs, dropdown, renderHabitEditor, renderHoursSettings };

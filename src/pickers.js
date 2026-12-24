// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;

const { addDays, civilDate, clockMinutes, dateKey, minutesOfDay, mondayOf, timeLabel } = calendar;
const openPickers = new WeakMap();
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const weekdayLabel = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const fullWeekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const dayLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

function dismissPicker(document) {
  const close = openPickers.get(document);
  if (!close) return false;
  close(true);
  return true;
}

function pickerButton(parent, text, click, cls = "") {
  const button = parent.createEl("button", { text, cls, attr: { type: "button" } });
  button.addEventListener("click", click);
  return button;
}

function startOfMonth(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1, 12);
}

function shiftMonth(date, offset) {
  const month = startOfMonth(date, offset);
  const last = addDays(startOfMonth(month, 1), -1).getDate();
  return addDays(month, Math.min(date.getDate(), last) - 1);
}

function renderDatePicker(popup, input, choose, { shortcuts = true } = {}) {
  const today = new Date();
  const todayKey = dateKey(today);
  let active = civilDate(input.value) ?? civilDate(todayKey);
  const header = popup.createDiv("eventzoid-picker-header");
  const previous = pickerButton(header, "", () => move(shiftMonth(active, -1), false), "eventzoid-picker-nav");
  previous.setAttribute("aria-label", "Previous month");
  setIcon(previous, "chevron-left");
  const heading = header.createSpan({ attr: { "aria-live": "polite", "aria-atomic": "true" } });
  const next = pickerButton(header, "", () => move(shiftMonth(active, 1), false), "eventzoid-picker-nav");
  next.setAttribute("aria-label", "Next month");
  setIcon(next, "chevron-right");
  const weekdays = popup.createDiv("eventzoid-picker-weekdays");
  const weekStart = mondayOf(today);
  for (let index = 0; index < 7; index++) {
    const weekday = addDays(weekStart, index);
    weekdays.createSpan({ text: weekdayLabel.format(weekday), attr: { "aria-label": fullWeekday.format(weekday) } });
  }
  const grid = popup.createDiv({ cls: "eventzoid-picker-days", attr: { role: "group", "aria-label": "Calendar days" } });
  if (shortcuts) {
    const footer = popup.createDiv("eventzoid-picker-footer");
    if (!input.required && input.value) pickerButton(footer, "Clear", () => choose(""), "eventzoid-picker-secondary");
    pickerButton(footer, "Today", () => choose(todayKey), "eventzoid-picker-secondary");
  }

  let focusedDay;
  function render() {
    heading.setText(monthLabel.format(active));
    grid.empty();
    const month = startOfMonth(active);
    const first = mondayOf(month);
    for (let index = 0; index < 42; index++) {
      const date = addDays(first, index);
      const key = dateKey(date);
      const selected = key === input.value;
      const button = pickerButton(grid, String(date.getDate()), () => choose(key), "eventzoid-picker-day");
      button.setAttribute("aria-label", dayLabel.format(date));
      button.setAttribute("aria-pressed", String(selected));
      button.toggleClass("is-other-month", date.getMonth() !== month.getMonth());
      if (key === todayKey) button.setAttribute("aria-current", "date");
      button.tabIndex = key === dateKey(active) ? 0 : -1;
      if (button.tabIndex === 0) focusedDay = button;
    }
  }

  function move(date, focus) {
    active = date;
    render();
    if (focus) focusedDay.focus({ preventScroll: true });
  }

  grid.addEventListener("keydown", (event) => {
    const dayOffsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let date;
    if (Object.hasOwn(dayOffsets, event.key)) date = addDays(active, dayOffsets[event.key]);
    else if (event.key === "Home") date = mondayOf(active);
    else if (event.key === "End") date = addDays(mondayOf(active), 6);
    else if (event.key === "PageUp") date = shiftMonth(active, event.shiftKey ? -12 : -1);
    else if (event.key === "PageDown") date = shiftMonth(active, event.shiftKey ? 12 : 1);
    if (!date) return;
    event.preventDefault();
    move(date, true);
  });
  render();
  return () => focusedDay.focus({ preventScroll: true });
}

function alignChoice(button) {
  const list = button.parentElement;
  const item = button.getBoundingClientRect();
  const viewport = list.getBoundingClientRect();
  list.scrollTop += item.top - viewport.top - (viewport.height - item.height) / 2;
}

function durationLabel(difference) {
  if (!Number.isFinite(difference)) return "—";
  const total = Math.round(Math.abs(difference));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const sign = difference < 0 && total > 0 ? "−" : "";
  if (!hours) return sign + total + "m";
  return sign + hours + "h" + (minutes ? " " + minutes + "m" : "");
}

function timeChoices(parent, label, onSelect) {
  const group = parent.createDiv("eventzoid-picker-time-group");
  group.createSpan({ cls: "eventzoid-picker-unit", text: label });
  const list = group.createDiv({ cls: "eventzoid-picker-time-list", attr: { role: "listbox", "aria-label": label } });
  let choices = [];
  let selectedIndex = 0;
  list.addEventListener("keydown", (event) => {
    const last = choices.length - 1;
    const indexes = { ArrowUp: selectedIndex - 1, ArrowDown: selectedIndex + 1, Home: 0, End: last };
    if (!Object.hasOwn(indexes, event.key)) return;
    event.preventDefault();
    choices[Math.max(0, Math.min(last, indexes[event.key]))]?.click();
  });
  return (values, selected, focused, durationFor) => {
    list.empty();
    selectedIndex = Math.max(0, values.indexOf(selected));
    choices = values.map((value, index) => {
      const time = String(value).padStart(2, "0");
      const button = pickerButton(list, durationFor ? "" : time, () => onSelect(value), "eventzoid-picker-time-choice");
      if (durationFor) {
        const duration = durationLabel(durationFor(value));
        button.createSpan({ text: time });
        button.createSpan({ text: duration, cls: "eventzoid-picker-duration" });
        button.setAttribute("aria-label", time + ", " + (duration === "—" ? "duration unavailable" : duration));
      }
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(index === selectedIndex));
      button.tabIndex = index === selectedIndex ? 0 : -1;
      return button;
    });
    const button = choices[selectedIndex];
    if (list.getBoundingClientRect().height > 0) alignChoice(button);
    if (focused) button.focus({ preventScroll: true });
  };
}

function renderTimePicker(popup, input, choose, allowEndOfDay, durationFor) {
  const step = Number(input.step);
  const interval = step > 60 && 3600 % step === 0 ? step / 60 : 1;
  const current = minutesOfDay(input.value.trim(), allowEndOfDay);
  const initial = Number.isFinite(current) ? current : clockMinutes(new Date());
  let hour = Math.floor(initial / 60);
  let minute = Math.floor((initial % 60) / interval) * interval;
  const hours = Array.from({ length: allowEndOfDay ? 25 : 24 }, (_, index) => index);
  const minutes = Array.from({ length: 60 / interval }, (_, index) => index * interval);
  const header = popup.createDiv("eventzoid-picker-header eventzoid-picker-time-header");
  header.createSpan({ text: "Choose time" });
  const preview = header.createSpan({ cls: "eventzoid-picker-time-preview", attr: { "aria-live": "polite" } });
  const columns = popup.createDiv("eventzoid-picker-time-columns");
  const renderHours = timeChoices(columns, "Hours", (value) => {
    hour = value;
    if (hour === 24) minute = 0;
    update("hour");
  });
  const renderMinutes = timeChoices(columns, "Minutes", (value) => {
    minute = value;
    update("minute");
  });
  const footer = popup.createDiv("eventzoid-picker-footer");
  pickerButton(footer, "Set time", () => choose(timeLabel(hour * 60 + minute)), "eventzoid-cta");

  function update(focus) {
    preview.setText(timeLabel(hour * 60 + minute));
    renderHours(hours, hour, focus === "hour",
      durationFor && ((value) => durationFor(timeLabel(value * 60 + (value === 24 ? 0 : minute)))));
    renderMinutes(hour === 24 ? [0] : minutes, minute, focus === "minute",
      durationFor && ((value) => durationFor(timeLabel(hour * 60 + value))));
  }
  return () => update("hour");
}

function createPickerField(parent, { type, label, value = "", attr = {}, allowEndOfDay = false, durationFor }) {
  const isDate = type === "date";
  const kind = isDate ? "date" : "time";
  const id = "eventzoid-picker-" + randomUUID();
  const control = label ? parent.createDiv("eventzoid-picker-labeled") : parent;
  if (label) control.createEl("label", { text: label, attr: { for: id } });
  const shell = control.createSpan("eventzoid-picker-field");
  const input = shell.createEl("input", { cls: "eventzoid-picker-input", attr: { id, type, ...attr } });
  input.value = value;
  const trigger = shell.createEl("button", {
    cls: "eventzoid-picker-trigger",
    attr: { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", popovertarget: id + "-popup" },
  });
  setIcon(trigger, isDate ? "calendar-days" : "clock");
  const popup = shell.createSpan({
    cls: "eventzoid-picker-popover" + (durationFor ? " has-duration-options" : ""),
    attr: { id: id + "-popup", popover: "auto", role: "dialog" },
  });
  const describe = () => {
    const name = label ?? input.getAttribute("aria-label");
    return (isDate ? "Choose date" : "Choose time") + (name ? " for " + name : "");
  };
  if (typeof popup.showPopover !== "function") {
    trigger.hidden = popup.hidden = true;
    return input;
  }
  shell.addClass("has-picker-popover");
  const initiallyDescribed = describe();
  trigger.setAttribute("aria-label", initiallyDescribed);
  trigger.setAttribute("title", initiallyDescribed);
  let session;

  function close(restoreFocus = false) {
    if (!session) return;
    session.abort();
    session = null;
    const document = input.ownerDocument;
    if (openPickers.get(document) === close) openPickers.delete(document);
    trigger.setAttribute("aria-expanded", "false");
    if (popup.matches(":popover-open")) popup.hidePopover();
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function choose(value) {
    const previous = input.value;
    input.value = value;
    close(true);
    if (input.value === previous) return;
    const { Event } = input.ownerDocument.defaultView;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function position(event) {
    if (event?.target?.nodeType && popup.contains(event.target)) return;
    if (!input.isConnected || !shell.getClientRects().length) { close(); return; }
    const viewport = input.ownerDocument.defaultView;
    const anchor = shell.getBoundingClientRect();
    popup.style.maxHeight = "";
    const panel = popup.getBoundingClientRect();
    const gutter = 8;
    const maxLeft = viewport.innerWidth - panel.width - gutter;
    const css = viewport.getComputedStyle(input);
    const start = css.direction === "rtl" ? anchor.right - panel.width : anchor.left;
    popup.style.left = Math.max(gutter, Math.min(start, maxLeft)) + "px";
    const below = viewport.innerHeight - anchor.bottom - 6 - gutter;
    const above = anchor.top - 6 - gutter;
    const openAbove = panel.height > below && above > below;
    const room = openAbove ? above : below;
    popup.style.maxHeight = Math.max(0, room) + "px";
    popup.style.top = (openAbove ? Math.max(gutter, anchor.top - 6 - Math.min(room, panel.height)) : anchor.bottom + 6) + "px";
  }

  function open() {
    if (input.disabled || !input.isConnected) return;
    const document = input.ownerDocument;
    openPickers.get(document)?.(false);
    popup.empty();
    popup.setAttribute("aria-label", describe());
    popup.style.maxHeight = "";
    const focus = isDate ? renderDatePicker(popup, input, choose) :
      renderTimePicker(popup, input, choose, allowEndOfDay, durationFor);
    popup.showPopover();
    session = new document.defaultView.AbortController();
    const { signal } = session;
    openPickers.set(document, close);
    trigger.setAttribute("aria-expanded", "true");
    focus();
    position();
    document.addEventListener("scroll", position, { capture: true, signal });
    document.defaultView.addEventListener("resize", position, { signal });
    shell.closest("dialog")?.addEventListener("close", () => close(), { signal });
  }

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    if (popup.matches(":popover-open")) close(true);
    else open();
  });
  popup.addEventListener("toggle", () => {
    if (!popup.matches(":popover-open")) close();
  });
  input.addEventListener("keydown", (event) => {
    if ((event.altKey && event.key === "ArrowDown") || event.key === "F4") {
      event.preventDefault();
      open();
    }
  });
  return input;
}

module.exports = { createPickerField, dismissPicker, renderDatePicker };

// SPDX-License-Identifier: MPL-2.0
const { ItemView, Notice, setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { civilDate, civilIndex, moveEventToDay, startOfDay } = calendar;
const { TaskList } = taskList;

const INBOX_VIEW_TYPE = "eventzoid-inbox";
const PAGE_DAYS = 7;
const dateLabel = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const weekdayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long" });

class InboxView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return INBOX_VIEW_TYPE; }
  getDisplayText() { return "Inbox"; }
  getIcon() { return "inbox"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-day-view", "eventzoid-inbox-view");
    const toolbar = this.contentEl.createDiv("eventzoid-day-section-toolbar");
    const nav = toolbar.createDiv({ cls: "eventzoid-inbox-tabs", attr: { role: "tablist", "aria-label": "Task views" } });
    const id = "eventzoid-inbox-" + randomUUID();
    this.tabs = ["Inbox", "Upcoming", "Tags"].map((text, index) => {
      const key = text.toLowerCase();
      const tabId = id + "-" + key;
      const button = nav.createEl("button", { text, attr: {
        type: "button", role: "tab", id: tabId, "aria-controls": tabId + "-panel",
      } });
      const panel = this.contentEl.createDiv({ cls: "eventzoid-inbox-scroll", attr: {
        role: "tabpanel", id: tabId + "-panel", "aria-labelledby": tabId,
      } });
      button.addEventListener("click", () => this.selectTab(key));
      button.addEventListener("keydown", (event) => {
        const count = this.tabs.length;
        const keys = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count, Home: 0, End: count - 1 };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        const next = this.tabs[keys[event.key]];
        this.selectTab(next.key);
        next.button.focus();
      });
      return { button, panel, key };
    });
    [this.inboxPanel, this.upcomingPanel, this.tagPanel] = this.tabs.map(({ panel }) => panel);
    if (this.plugin.mobile) {
      const day = toolbar.createEl("button", { text: "Day", cls: "eventzoid-cta is-compact is-secondary", attr: { type: "button" } });
      day.addEventListener("click", () => this.plugin.openDay());
    }
    this.newTaskButton = toolbar.createEl("button", { cls: "eventzoid-cta is-compact", attr: { type: "button", "aria-label": "New task" } });
    setIcon(this.newTaskButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newTaskButton.createSpan({ text: "New task" });
    this.newTaskButton.addEventListener("click", () => this.taskRows.startDraft());
    if (this.plugin.mobile) this.plugin.mobileMenu(toolbar, "Inbox");
    const active = this.inboxPanel.createDiv("eventzoid-inbox-active");
    const list = active.createDiv("eventzoid-day-task-list");
    this.completed = taskList.completedSection(this.inboxPanel);
    this.completed.element.addEventListener("toggle", () => {
      if (this.tab === "inbox") this.render();
    });
    this.taskRows = new TaskList(this, list, () => this.render(), active, { completed: this.completed.list });
    this.upcomingPanel.addClass("eventzoid-upcoming");
    this.tagFilters = this.tagPanel.createDiv({ cls: "eventzoid-tag-filters", attr: { role: "group", "aria-label": "Filter by tag" } });
    this.tagRows = new TaskList(this, this.tagPanel.createDiv("eventzoid-day-task-list"), () => this.render(),
      this.tagPanel, { deferComposer: true, flat: true });
    this.upcomingGroups = new Map();
    this.dayCount = PAGE_DAYS;
    this.overdue = this.createUpcomingGroup();
    this.more = this.upcomingPanel.createEl("button", {
      cls: "eventzoid-upcoming-more eventzoid-task-text-action", attr: { type: "button" },
    });
    setIcon(this.more.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-down");
    this.more.createSpan({ text: "Show next 7 days" });
    this.more.addEventListener("click", () => {
      const last = this.upcomingGroups.size;
      this.dayCount += PAGE_DAYS;
      this.renderUpcoming();
      const next = [...this.upcomingGroups.values()][last]?.heading;
      next?.focus();
    });
    this.selectTab("inbox");
  }

  selectTab(key) {
    this.eventInspector?.hide(false);
    this.tab = key;
    for (const { key: name, button, panel } of this.tabs) {
      panel.hidden = name !== key;
      button.tabIndex = name === key ? 0 : -1;
      button.setAttribute("aria-selected", String(name === key));
    }
    this.newTaskButton.hidden = key !== "inbox";
    this.render();
  }

  showTag(tag) {
    this.selectedTag = tag.toLowerCase();
    this.selectTab("tags");
    this.tagPanel.scrollTop = 0;
    this.tagFilters.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  renderTags() {
    this.tagFilters.empty();
    const tags = this.plugin.taskTagNames();
    if (!tags.some((tag) => tag.toLowerCase() === this.selectedTag)) this.selectedTag = "";
    for (const tag of ["", ...tags]) {
      const button = this.tagFilters.createEl("button", {
        text: tag ? "#" + tag : "All tags",
        attr: { type: "button", "aria-pressed": String(tag.toLowerCase() === this.selectedTag) },
      });
      button.addEventListener("click", () => this.showTag(tag));
    }
    this.tagRows.render(this.plugin.taggedTasks(this.selectedTag));
  }

  focusTaskInput() {
    this.selectTab("inbox");
    this.taskRows?.bottomComposer.input.focus();
  }

  async rescheduleTask(event, day, initiator, pointer) {
    if (this.plugin.isTaskHidden(event.shadowId)) return;
    try {
      if (event.taskUnscheduled) {
        await this.plugin.updateLocalEvent(event, null, (record) => {
          if (record.start) throw new Error("This task was already scheduled. Refresh and try again.");
          return { ...record, allDay: true, start: day, end: day };
        });
        return;
      }
      if (!this.plugin.canReschedule(event)) return;
      const next = moveEventToDay(event, event.relatedDay, day);
      if (!next) throw new Error("That local time isn't available. Choose a different time.");
      if (event.series) {
        this.plugin.openRescheduleDialog(this.contentEl, event, next, {
          position: { x: pointer.clientX, y: pointer.clientY }, dropDay: day, initiator,
        });
      } else {
        await this.plugin.applyReschedule(event, next, "occurrence");
      }
    } catch (error) {
      new Notice(error.message || "Could not reschedule this task.");
    }
  }

  createUpcomingGroup(day) {
    const element = this.upcomingPanel.createEl("section", { cls: "eventzoid-upcoming-group" });
    const header = element.createDiv("eventzoid-upcoming-date");
    const heading = header.createEl("h4", { cls: "eventzoid-upcoming-date-label", attr: day ? { tabindex: "-1" } : {} });
    const date = day && heading.createEl("time", { attr: { datetime: day } });
    const detail = day && heading.createSpan();
    const body = element.createDiv("eventzoid-upcoming-group-body");
    const list = body.createDiv("eventzoid-day-task-list");
    const taskRows = new TaskList(this, list, () => this.renderUpcoming(), body, { deferComposer: true, upcoming: true });
    if (!this.plugin.mobile) taskRows.enableDateDrop(element, day && ((event, card, pointer) => this.rescheduleTask(event, day, card, pointer)));
    if (day) {
      const add = header.createEl("button", { cls: "eventzoid-upcoming-add eventzoid-task-text-action", attr: {
        type: "button", "aria-label": "Add task for " + dateLabel.format(civilDate(day)),
      } });
      setIcon(add.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
      add.createSpan({ text: "Add task" });
      add.addEventListener("click", () => {
        if (!taskRows.bottomComposer) taskRows.addBottomComposer(undefined, day);
        taskRows.bottomComposer.input.focus();
      });
    } else {
      const toggle = heading.createEl("button", {
        cls: "eventzoid-upcoming-overdue-toggle eventzoid-task-text-action", attr: { type: "button", "aria-expanded": "true" },
      });
      const icon = toggle.createSpan({ attr: { "aria-hidden": "true" } });
      setIcon(icon, "chevron-down");
      toggle.createSpan({ text: "Overdue" });
      toggle.addEventListener("click", () => {
        body.hidden = !body.hidden;
        toggle.setAttribute("aria-expanded", String(!body.hidden));
        setIcon(icon, body.hidden ? "chevron-right" : "chevron-down");
      });
    }
    return { element, heading, date, detail, taskRows };
  }

  renderUpcoming() {
    const today = startOfDay(new Date());
    const todayIndex = civilIndex(today);
    const { overdue, groups } = this.plugin.upcomingTasks(today, this.dayCount);
    this.overdue.element.hidden = !overdue.length;
    this.overdue.taskRows.render(overdue);
    for (const [key, group] of this.upcomingGroups) {
      if (groups.has(key)) continue;
      group.element.remove();
      this.upcomingGroups.delete(key);
    }
    for (const [key, events] of groups) {
      let group = this.upcomingGroups.get(key);
      if (!group) {
        group = this.createUpcomingGroup(key);
        this.upcomingGroups.set(key, group);
        this.more.before(group.element);
      }
      const date = civilDate(key);
      const daysAhead = civilIndex(date) - todayIndex;
      const relative = ["Today", "Tomorrow"][daysAhead] ?? `in ${daysAhead} days`;
      group.date.setText(dateLabel.format(date));
      group.detail.setText(" · " + relative + " · " + weekdayLabel.format(date));
      group.element.toggleClass("is-empty", !events.length && daysAhead > 1);
      group.element.toggleClass("has-single-task", events.length === 1);
      group.taskRows.render(events, key);
    }
  }

  render() {
    if (this.tab === "tags") this.renderTags();
    else if (this.tab === "upcoming") this.renderUpcoming();
    else if (this.taskRows) {
      const { tasks, completedCount } = this.plugin.inboxTasks(this.completed.element.open);
      this.completed.setCount(completedCount);
      this.taskRows.render(tasks);
    }
  }

  async onClose() {
    this.eventInspector?.dispose();
    this.routineDialog?.close();
    this.taskRows = null;
    this.upcomingGroups?.clear();
  }
}

module.exports = { InboxView, INBOX_VIEW_TYPE };

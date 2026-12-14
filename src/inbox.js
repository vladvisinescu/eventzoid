const { ItemView, setIcon } = require("obsidian");
const { civilDate, civilIndex, startOfDay } = calendar;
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
    const heading = toolbar.createDiv("eventzoid-inbox-heading");
    heading.createEl("h3", { text: "Inbox" });
    this.upcomingButton = heading.createEl("button", {
      cls: "eventzoid-inbox-upcoming-toggle eventzoid-task-text-action", attr: { type: "button", "aria-pressed": "false" },
    });
    setIcon(this.upcomingButton.createSpan({ attr: { "aria-hidden": "true" } }), "calendar-days");
    this.upcomingButton.createSpan({ text: "Upcoming" });
    this.upcomingButton.addEventListener("click", () => this.setUpcoming(!this.upcoming));
    this.newTaskButton = toolbar.createEl("button", { cls: "eventzoid-cta is-muted is-compact", attr: { type: "button" } });
    setIcon(this.newTaskButton.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.newTaskButton.createSpan({ text: "New task" });
    this.newTaskButton.addEventListener("click", () => this.plugin.eventEditorFor(this).editEvent(null, "series", null, null, { unscheduled: true }));
    this.inboxPanel = this.contentEl.createDiv("eventzoid-inbox-scroll");
    const active = this.inboxPanel.createDiv("eventzoid-inbox-active");
    const list = active.createDiv("eventzoid-day-task-list");
    const completed = this.inboxPanel.createDiv({
      cls: "eventzoid-day-task-list eventzoid-inbox-completed", attr: { role: "region", "aria-label": "Completed tasks" },
    });
    this.taskRows = new TaskList(this, list, () => this.render(), active, { completed });
    this.upcomingPanel = this.contentEl.createDiv({
      cls: "eventzoid-inbox-scroll eventzoid-upcoming", attr: { role: "region", "aria-label": "Upcoming tasks" },
    });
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
    this.setUpcoming(false);
  }

  setUpcoming(upcoming) {
    this.upcoming = upcoming;
    this.upcomingButton.setAttribute("aria-pressed", String(upcoming));
    this.inboxPanel.hidden = upcoming;
    this.newTaskButton.hidden = upcoming;
    this.upcomingPanel.hidden = !upcoming;
    this.render();
  }

  focusTaskInput() {
    if (this.upcoming) this.setUpcoming(false);
    this.taskRows?.bottomComposer.input.focus();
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
    if (this.upcoming) this.renderUpcoming();
    else this.taskRows?.render(this.plugin.inboxTasks());
  }

  async onClose() {
    this.routineDialog?.close();
    this.taskRows = null;
    this.upcomingGroups?.clear();
  }
}

module.exports = { InboxView, INBOX_VIEW_TYPE };

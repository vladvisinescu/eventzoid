// SPDX-License-Identifier: MPL-2.0
const { ItemView, setIcon } = require("obsidian");
const { dateKey, startOfDay, addDays, clock } = calendar;
const VIEW_TYPE = "eventzoid-home";
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

function button(parent, label, run, cls = "eventzoid-home-button", icon) {
  const el = parent.createEl("button", { cls, attr: { type: "button" } });
  if (icon) setIcon(el.createSpan({ attr: { "aria-hidden": "true" } }), icon);
  el.createSpan({ text: label });
  el.addEventListener("click", run);
  return el;
}

class HomeView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.groups = [];
    this.request = 0;
    this.habitRequest = 0;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Home"; }
  getIcon() { return "house"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-home", "eventzoid-day-view");
    this.scroller = this.contentEl.createDiv("eventzoid-home-scroll");
    const page = this.scroller.createDiv("eventzoid-home-page");
    const header = page.createDiv("eventzoid-home-header");
    header.createEl("h2", { cls: "eventzoid-view-title", text: this.getDisplayText() });
    this.date = header.createSpan({ cls: "eventzoid-home-date" });
    button(header, "Brain dump", () => this.plugin.openBrainDump(), "eventzoid-cta", "plus");
    this.body = page.createDiv("eventzoid-home-body");
    const change = (file, old) => {
      if (this.plugin.habits.affectsDate(file.path, this.key) || (old && this.plugin.habits.affectsDate(old, this.key))) this.loadHabits();
    };
    for (const event of ["create", "modify", "delete", "rename"]) this.registerEvent(this.app.vault.on(event, change));
    this.tick();
  }

  async onClose() {
    this.request++;
    this.zohoRequest = null;
    this.habitRequest++;
    this.eventInspector?.dispose();
    this.body = null;
  }

  tick() {
    const key = dateKey(new Date());
    if (this.key !== key) {
      this.key = key;
      this.groups = [];
      this.remaining = undefined;
      this.eventInspector?.hide(false);
      this.loadHabits();
      this.reloadGoogle();
      this.reloadZoho();
    }
    this.render();
  }

  async loadHabits() {
    const id = ++this.habitRequest;
    try {
      const entries = await this.plugin.habits.forDate(this.key);
      if (id !== this.habitRequest) return;
      this.remaining = entries.filter(entry => !entry.checkedAt).length;
    } catch {
      if (id !== this.habitRequest) return;
      this.remaining = null;
    }
    this.render();
  }

  reloadZoho() {
    const start = startOfDay(new Date());
    return this.plugin.loadZoho(this, start, addDays(start, 1), () => this.render());
  }

  async reloadGoogle() {
    const id = ++this.request;
    this.error = "";
    if (!this.plugin.google.connected()) { this.groups = []; this.render(); return; }
    try {
      const today = startOfDay(new Date());
      const calendars = await this.plugin.google.listCalendars();
      const groups = await this.plugin.fetchGoogleGroups(addDays(today, -1), addDays(today, 2), calendars);
      if (id !== this.request) return;
      this.groups = groups;
      this.eventInspector?.refreshGoogleEvent(groups);
    } catch {
      if (id !== this.request) return;
      this.error = "Could not refresh Google Calendar.";
    }
    this.render();
  }

  render() {
    if (!this.body) return;
    const today = new Date(), start = startOfDay(today), end = addDays(start, 1);
    const { plugin, body } = this;
    const events = [...plugin.visibleGoogleEvents(this.groups), ...(this.zohoEvents ?? []), ...plugin.visibleLocalEvents(start, end)]
      .filter(e => e.endMs > +start && e.startMs < +end && !e.taskCancelled);
    const tasks = events.filter(e => e.taskCalendarId && !e.taskDone);
    const meetings = events.filter(e => !e.taskCalendarId);
    const timing = overview.schedule(events, today);
    const focus = [...body.querySelectorAll("button")].indexOf(body.ownerDocument.activeElement);
    body.empty();
    this.date.setText(dateFormat.format(today));
    const links = body.createDiv("eventzoid-home-summary");
    const openDay = () => plugin.openDay(this.key, this.leaf);
    const count = (n, text) => n + " " + text + (n === 1 ? "" : "s");
    button(links, count(tasks.length, "task"), openDay);
    button(links, count(meetings.length, "event"), openDay);
    button(links, this.remaining == null ? this.remaining === null ? "Habits unavailable" : "Habits…" :
      count(this.remaining, "habit") + " remaining", openDay);
    button(links, "Inbox", () => plugin.openInbox(), "eventzoid-home-button", "inbox");
    if (this.error) body.createEl("p", { cls: "eventzoid-muted", text: this.error });
    const section = name => {
      const area = body.createEl("section");
      area.createEl("h3", { text: name });
      return area;
    };
    const pins = body.createEl("section");
    plugin.projects.renderPins(pins);
    if (!pins.hidden) pins.querySelector("h3").setText("Pinned projects");
    if (pins.hidden) {
      pins.hidden = false;
      button(pins, "Open Projects", () => plugin.projects.open(), "eventzoid-home-button", "folder-kanban");
    }
    const coming = section("Coming up");
    if (timing.minutes) coming.querySelector("h3").createSpan({ text: overview.duration(timing.minutes) + " scheduled" });
    if (!timing.upcoming.length) button(coming, "No more timed events today · Open Day", openDay);
    for (const event of timing.upcoming.slice(0, 5)) {
      const gap = timing.gaps.find(g => g.end === event.startMs);
      if (gap && gap.start > Date.now() && gap.minutes >= 5) coming.createDiv({ cls: "eventzoid-home-gap", text: overview.duration(gap.minutes) + " free" });
      const row = button(coming, event.taskLabel || event.title, e => plugin.showEventNotes(event, this.key, this.leaf, e.currentTarget),
        "eventzoid-home-event");
      row.prepend(row.createEl("time", { text: clock(event.startMs) }));
      if (event === timing.current || event === timing.next) {
        const current = event === timing.current;
        const minutes = Math.ceil(((current ? event.endMs : event.startMs) - Date.now()) / 60000);
        row.createEl("small", { text: current ? overview.duration(minutes) + " left" : "In " + overview.duration(minutes) });
      }
    }
    if (focus >= 0) body.querySelectorAll("button")[focus]?.focus({ preventScroll: true });
  }
}

function register(plugin) {
  plugin.registerView(VIEW_TYPE, leaf => new HomeView(leaf, plugin));
  const open = () => plugin.openMode(VIEW_TYPE);
  plugin.addRibbonIcon("house", "Open EventZoid Home", open);
  plugin.addCommand({ id: "home", name: "Open Home", callback: open });
  plugin.homeViews = () => plugin.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view).filter(view => view instanceof HomeView);
  let last = dateKey(new Date());
  plugin.registerInterval(window.setInterval(() => {
    const today = dateKey(new Date());
    for (const view of plugin.homeViews()) view.tick();
    if (last !== today) {
      last = today;
      plugin.redraw();
    }
  }, 30000));
}

module.exports = { register, HomeView };

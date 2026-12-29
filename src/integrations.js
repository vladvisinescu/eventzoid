// SPDX-License-Identifier: MPL-2.0
const { ItemView, Modal, Notice, requestUrl, setIcon } = require("obsidian");
const { openBrowser } = google;
const { REGIONS, SCOPES } = zoho;
const VIEW = "eventzoid-todoist";
const filters = ["Inbox", "Added today", "No date", "All"];

function button(parent, label, action, icon) {
  const b = parent.createEl("button", { cls: icon ? "clickable-icon" : "eventzoid-cta is-compact",
    attr: { type: "button", "aria-label": label, title: label } });
  if (icon) setIcon(b, icon);
  else b.setText(label);
  b.addEventListener("click", action);
  return b;
}

function field(parent, label, type = "password") {
  const row = parent.createEl("label", { cls: "eventzoid-connection-field" });
  row.createSpan({ text: label });
  return row.createEl("input", { attr: { type, autocomplete: "off", spellcheck: "false", required: "" } });
}

function external(url) {
  openBrowser(url).catch(() => new Notice("Could not open your browser."));
}

class TodoistView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.client = plugin.todoist;
    this.filter = filters[0];
    this.revision = 0;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return "Todoist"; }
  getIcon() { return "list-checks"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-todoist");
    const toolbar = this.contentEl.createDiv("eventzoid-todoist-toolbar");
    toolbar.createEl("h2", { cls: "eventzoid-view-title", text: this.getDisplayText() });
    const tabs = toolbar.createDiv({ cls: "eventzoid-inbox-tabs", attr: { role: "group", "aria-label": "Filter Todoist tasks" } });
    this.tabs = filters.map(name => {
      const tab = tabs.createEl("button", { text: name, attr: { type: "button" } });
      tab.addEventListener("click", () => { this.filter = name; this.render(); });
      return tab;
    });
    this.refresh = button(toolbar, "Refresh Todoist", () => this.load(), "refresh-cw");
    button(toolbar, "Todoist settings", () => { this.settings = !this.settings; this.render(); }, "settings-2");
    this.body = this.contentEl.createDiv("eventzoid-todoist-body");
    await this.load();
  }

  async onClose() {
    this.revision++;
    this.contentEl.empty();
    this.data = null;
    this.body = null;
  }

  async load() {
    const revision = ++this.revision;
    this.error = "";
    this.loading = Boolean(this.client.token());
    if (!this.loading) this.data = null;
    this.render();
    if (!this.loading) return;
    try {
      const data = await this.client.load();
      if (revision === this.revision) this.data = data;
    } catch (error) {
      if (revision === this.revision) this.error = error.message;
    } finally {
      if (revision === this.revision) { this.loading = false; this.render(); }
    }
  }

  render() {
    if (!this.body) return;
    this.body.empty();
    const connected = Boolean(this.client.token());
    this.refresh.disabled = this.loading || !connected;
    this.tabs.forEach((tab, i) => {
      tab.setAttribute("aria-pressed", String(filters[i] === this.filter));
      tab.disabled = !connected;
    });
    if (!connected || this.settings) {
      const form = this.body.createEl("form", { cls: "eventzoid-connection" });
      if (connected) {
        form.createSpan({ text: "Connected to Todoist" });
        button(form, "Disconnect", () => {
          this.client.disconnect();
          this.plugin.refreshTodoist();
        }).addClass("is-secondary");
        button(form, "Back to tasks", () => { this.settings = false; this.render(); }).addClass("is-secondary");
      } else {
        form.createEl("p", { text: "Use your personal Todoist API token. It stays in Obsidian’s secret storage." });
        button(form, "Open Todoist API settings", () => external("https://app.todoist.com/app/settings/integrations")).addClass("is-secondary");
        const token = field(form, "API token");
        const submit = form.createEl("button", { cls: "eventzoid-cta", text: "Connect Todoist", attr: { type: "submit" } });
        const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
        form.addEventListener("submit", async event => {
          event.preventDefault();
          if (submit.disabled) return;
          submit.disabled = true;
          status.setText("Connecting…");
          try {
            const data = await this.client.connect(token.value.trim());
            token.value = "";
            this.plugin.refreshTodoist(data);
          } catch (error) { status.setText(error.message); submit.disabled = false; }
        });
      }
      return;
    }
    const status = this.body.createDiv({ cls: "eventzoid-todoist-status", attr: { role: "status" } });
    if (this.error) status.setText(this.error);
    else if (this.loading) status.setText("Refreshing…");
    if (!this.data) return;
    const projectNames = new Map(this.data.projects.map(p => [p.id, p.name]));
    const parents = new Set(this.data.tasks.map(t => t.parent_id).filter(Boolean));
    let tasks;
    try { tasks = todoist.filterTasks(this.data, this.filter); }
    catch (error) { status.setText(error.message); return; }
    if (!tasks.length && !status.textContent) status.setText("No active tasks in this view.");
    for (const task of tasks) {
      const row = this.body.createDiv("eventzoid-todoist-row");
      const label = "Complete in Todoist · " + task.content;
      const check = row.createEl("input", { attr: { type: "checkbox", "aria-label": label, title: label } });
      check.disabled = this.loading || this.client.pending.has(task.id) || Boolean(this.error);
      check.addEventListener("change", async () => {
        check.checked = false;
        if (parents.has(task.id)) {
          const confirmed = await dialogs.confirm(this.contentEl, "Complete task and subtasks?",
            "This will complete “" + task.content + "” and all its subtasks in Todoist.", "Complete in Todoist");
          if (!confirmed || !row.isConnected || check.disabled) return;
        }
        check.disabled = true;
        try {
          await this.client.complete(task.id);
          this.plugin.refreshTodoist();
        } catch (error) {
          this.error = error.message;
          this.render();
        }
      });
      const link = row.createEl("button", { cls: "eventzoid-todoist-item", attr: { type: "button",
        title: [task.content, task.description, ...(task.labels || []).map(l => "#" + l)].filter(Boolean).join("\n") } });
      link.addEventListener("click", () => external("https://app.todoist.com/app/task/" + encodeURIComponent(task.id)));
      link.createSpan({ text: task.content });
      const details = [this.filter !== "Inbox" && projectNames.get(task.project_id), task.due?.date?.slice(0, 10)].filter(Boolean);
      if (details.length) link.createEl("small", { text: details.join(" · ") });
    }
  }
}

class ZohoModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.client = plugin.zoho;
  }
  onOpen() {
    this.modalEl.addClass("eventzoid-native-dialog");
    this.titleEl.setText("Zoho Calendar");
    this.contentEl.addClass("eventzoid-connection");
    if (this.client.account()) this.calendars();
    else this.setup();
  }

  setup() {
    const root = this.contentEl;
    root.createEl("p", { text: "Create a Self Client in the Zoho API Console. Generate a code with these two read permissions." });
    root.createEl("code", { text: SCOPES });
    const form = root.createEl("form", { cls: "eventzoid-connection" });
    const region = form.createEl("select", { attr: { "aria-label": "Zoho data centre" } });
    for (const [value, name] of Object.entries(REGIONS)) region.createEl("option", { text: name + " · zoho." + value, attr: { value } });
    button(form, "Open Zoho API Console", () => external("https://api-console.zoho." + region.value + "/")).addClass("is-secondary");
    const client = field(form, "Client ID", "text");
    const secret = field(form, "Client secret");
    const code = field(form, "One-time authorization code");
    const status = form.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    const connect = dialogs.submit(form, this, "Connect read-only");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (connect.disabled) return;
      connect.disabled = true;
      status.setText("Connecting…");
      try {
        const sources = await this.client.connect({ region: region.value, client: client.value.trim(), secret: secret.value.trim() }, code.value.trim());
        code.value = secret.value = "";
        this.plugin.reloadZoho();
        if (root.isConnected) this.calendars(sources);
      } catch (error) { status.setText(error.message); connect.disabled = false; }
    });
  }

  async calendars(sources) {
    const root = this.contentEl;
    root.empty();
    root.createEl("p", { text: "Choose calendars and colors for EventZoid. Changes won’t affect Zoho." });
    const list = root.createDiv("eventzoid-calendar-list");
    const status = root.createDiv({ cls: "eventzoid-form-status", attr: { role: "status" } });
    const disconnect = root.createEl("button", { text: "Disconnect Zoho", attr: { type: "button" } });
    const { actions } = dialogs.footer(root, this);
    disconnect.addEventListener("click", () => {
      this.client.disconnect();
      this.plugin.reloadZoho();
      this.close();
    });
    try {
      status.setText("Loading calendars…");
      sources ??= await this.client.list();
      const account = this.client.account();
      if (!account || !root.isConnected) return;
      status.setText(sources.length ? "" : "No calendars available.");
      const selected = new Set(account.selected);
      const colors = new Map(Object.entries(account.colors ?? {}));
      for (const source of sources) {
        const row = list.createDiv("eventzoid-task-calendar-row");
        const label = row.createEl("label", { cls: "eventzoid-calendar-choice" });
        const check = label.createEl("input", { attr: { type: "checkbox" } });
        check.checked = selected.has(source.uid);
        check.addEventListener("change", () => check.checked ? selected.add(source.uid) : selected.delete(source.uid));
        const dot = label.createSpan("eventzoid-source-dot");
        label.createSpan({ text: source.name, cls: "eventzoid-task-calendar-name", attr: { title: source.name } });
        const picker = row.createEl("input", { attr: { type: "color",
          "aria-label": "Color for " + source.name, title: "Choose a display color" } });
        const reset = button(row, "Reset " + source.name + " to its Zoho color", () => {
          colors.delete(source.uid);
          picker.value = source.originalColor;
          preview();
        }, "rotate-ccw");
        const preview = () => {
          dot.style.setProperty("--eventzoid-event-color", picker.value);
          reset.disabled = !colors.has(source.uid);
        };
        picker.value = source.color;
        preview();
        picker.addEventListener("input", () => {
          if (picker.value === source.originalColor.toLowerCase()) colors.delete(source.uid);
          else colors.set(source.uid, picker.value);
          preview();
        });
      }
      button(actions, "Apply Zoho changes", () => {
        try { this.client.select([...selected], Object.fromEntries(colors)); }
        catch { status.setText("Could not save your Zoho calendar choices."); return; }
        this.plugin.reloadZoho();
        this.close();
      });
    } catch (error) { status.setText(error.message); }
  }
  onClose() { this.contentEl.empty(); }
}

// Provider requests are independent. Changing a date or disconnecting invalidates an older response.
async function loadZoho(view, first, after, render) {
  const request = view.zohoRequest = {};
  const provider = view.plugin.zoho;
  const hadEvents = view.zohoEvents?.length;
  view.zohoEvents = [];
  if (!provider?.account()) {
    if (view.eventInspector?.event?.source === "zoho") view.eventInspector.hide(false);
    if (hadEvents) render();
    return;
  }
  try {
    const events = await provider.events(first, after, failed => {
      if (view.zohoRequest === request) new Notice("Could not load Zoho calendars · " + failed.join(", "));
    });
    if (view.zohoRequest !== request) return;
    view.zohoEvents = events;
  } catch (error) {
    if (view.zohoRequest !== request) return;
    new Notice(error.message);
  }
  const inspector = view.eventInspector;
  if (inspector?.event?.source === "zoho") {
    const current = view.zohoEvents.find(e => e.key === inspector.event.key);
    if (current) { inspector.event = current; inspector.renderContext(); }
    else inspector.hide(false);
  }
  render();
}

function register(plugin) {
  plugin.todoist = new todoist.Todoist(plugin.app.secretStorage, requestUrl);
  plugin.zoho = new zoho.Zoho(plugin.app.secretStorage, requestUrl);
  plugin.loadZoho = loadZoho;
  plugin.registerView(VIEW, leaf => new TodoistView(leaf, plugin));
  const open = async () => {
    const workspace = plugin.app.workspace;
    const existing = workspace.getLeavesOfType(VIEW)[0];
    const leaf = existing ?? workspace.getRightLeaf(false);
    if (!leaf) return;
    if (!existing) await leaf.setViewState({ type: VIEW, active: true });
    await workspace.revealLeaf(leaf);
    if (existing && leaf.view instanceof TodoistView) {
      leaf.view.settings = false;
      leaf.view.load();
    }
  };
  plugin.refreshTodoist = data => {
    for (const { view } of plugin.app.workspace.getLeavesOfType(VIEW)) {
      if (!(view instanceof TodoistView)) continue;
      view.settings = false;
      if (!data) view.load();
      else { view.data = data; view.error = ""; view.render(); }
    }
  };
  plugin.addRibbonIcon("list-checks", "Open EventZoid Todoist", open);
  plugin.addCommand({ id: "todoist", name: "Open Todoist", callback: open });
  plugin.openZoho = () => new ZohoModal(plugin).open();
  plugin.addCommand({ id: "zoho", name: "Zoho Calendar settings", callback: plugin.openZoho });
  plugin.reloadZoho = () => Promise.all([...plugin.weekViews(), ...plugin.dayViews(), ...plugin.homeViews()].map(view => view.reloadZoho()));
  plugin.addCommand({ id: "zoho-refresh", name: "Refresh Zoho calendars", callback: plugin.reloadZoho });
}

module.exports = { register, loadZoho, TodoistView, ZohoModal };

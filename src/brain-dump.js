const { Modal, Notice, Platform, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");

function parseDump(text) {
  const rows = [], stack = [];
  for (const line of text.split(/\r\n?|\n/)) {
    const title = line.trim();
    if (!title) continue;
    const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, "    ").length;
    while (stack.length && stack.at(-1) >= indent) stack.pop();
    rows.push({ title, depth: stack.length });
    stack.push(indent);
  }
  return rows;
}

function changeIndent(input, outdent) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  if (!outdent && start === end) {
    input.setRangeText("    ", start, end, "end");
    return;
  }
  const first = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const stop = value.indexOf("\n", last);
  const after = stop < 0 ? value.length : stop;
  const lines = value.slice(first, after).split("\n");
  const changed = lines.map(line => outdent ? line.replace(/^(?:\t| {1,4})/, "") : "    " + line);
  const replacement = changed.join("\n");
  input.setRangeText(replacement, first, after);
  const from = Math.max(first, start + changed[0].length - lines[0].length);
  input.setSelectionRange(from, Math.max(from, end + replacement.length - (after - first)));
}

async function capture(plugin, draft) {
  const store = plugin.taskStore;
  await store.refresh();
  if (!draft.calendarId) {
    const visible = store.calendars.filter(c => !c.isPrivate && plugin.isTaskCalendarVisible(c));
    const existing = visible.find(c => c.name === "Inbox") ?? visible[0];
    if (existing) draft.calendarId = existing.id;
    else {
      let name = "Inbox", number = 1;
      while (plugin.app.vault.getAbstractFileByPath(taskCalendars.TASK_FOLDER + "/" + name + ".md")) name = "Inbox " + ++number;
      draft.calendarId = await store.create(name, taskCalendars.TASK_COLORS[3][1]);
    }
  }
  await store.capture(draft.calendarId, draft.rows);
  await plugin.refreshTaskCalendars();
}

class BrainDump extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
  }

  onOpen() {
    this.modalEl.addClass("eventzoid-dump");
    this.titleEl.setText("Brain dump");
    const intro = this.contentEl.createDiv("eventzoid-dump-intro");
    setIcon(intro.createSpan(), "corner-down-right");
    intro.createSpan({ text: "One task per line. Indent with Tab to add subtasks." });
    const input = this.contentEl.createEl("textarea", { attr: {
      rows: "10", placeholder: "What’s on your mind?", "aria-label": "Brain dump", spellcheck: "true",
    } });
    input.value = this.plugin.dumpText ?? "";
    const status = this.contentEl.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const footer = this.contentEl.createDiv("eventzoid-dump-footer");
    const count = footer.createSpan();
    const button = footer.createEl("button", { cls: "eventzoid-cta", attr: { type: "button" } });
    button.createSpan({ text: "Add to Inbox" });
    button.createEl("kbd", { text: Platform.isMacOS ? "⌘ ↵" : "Ctrl ↵" });
    const update = () => {
      this.plugin.dumpText = input.value;
      const rows = parseDump(input.value);
      count.setText(rows.length === 1 ? "1 task" : rows.length + " tasks");
      button.disabled = !rows.length || Boolean(this.plugin.dumpBusy);
      status.empty();
    };
    const save = async () => {
      if (button.disabled || this.plugin.dumpBusy) return;
      const plugin = this.plugin;
      if (plugin.dumpAttempt?.text !== input.value) {
        plugin.dumpAttempt = { text: input.value, rows: parseDump(input.value).map(row => ({ ...row, id: randomUUID() })) };
      }
      const draft = plugin.dumpAttempt;
      plugin.dumpBusy = input.readOnly = button.disabled = true;
      status.empty();
      try {
        await capture(plugin, draft);
        plugin.dumpText = "";
        plugin.dumpAttempt = null;
        this.close();
        new Notice(draft.rows.length === 1 ? "1 task added to Inbox" : draft.rows.length + " tasks added to Inbox");
      } catch (error) {
        status.setText(error.message || "Could not save your tasks.");
        if (!input.isConnected) new Notice("Could not save to Inbox. Reopen Brain dump to retry.");
        input.readOnly = button.disabled = false;
        input.focus();
      } finally { plugin.dumpBusy = false; }
    };
    button.addEventListener("click", save);
    input.addEventListener("input", update);
    input.addEventListener("keydown", event => {
      if (event.isComposing || input.readOnly) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        save();
      } else if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        changeIndent(input, event.shiftKey);
        update();
      }
    });
    update();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  onClose() {
    this.contentEl.empty();
    this.plugin.dumpModal = null;
  }
}

function register(plugin) {
  plugin.openBrainDump = () => {
    if (plugin.dumpBusy || plugin.dumpModal) return;
    plugin.dumpModal = new BrainDump(plugin);
    plugin.dumpModal.open();
  };
  plugin.addCommand({ id: "brain-dump", name: "Brain dump", hotkeys: [{ modifiers: ["Mod", "Shift"], key: "B" }],
    callback: plugin.openBrainDump });
}

module.exports = { register, parseDump, changeIndent, capture };

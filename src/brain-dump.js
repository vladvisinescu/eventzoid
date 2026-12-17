const { Modal, Notice, Platform, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");
const INDENT = "    ";

function parseDump(text) {
  const rows = [], stack = [];
  for (const line of text.split(/\r\n?|\n/)) {
    const title = line.trim();
    if (!title) continue;
    const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, INDENT).length;
    while (stack.length && stack.at(-1) >= indent) stack.pop();
    rows.push({ title, depth: stack.length });
    stack.push(indent);
  }
  return rows;
}

function replaceText(input, from, to, text) {
  // Use Chromium's editing history so the user can undo an indent as one edit.
  const doc = input.ownerDocument;
  if (doc?.activeElement === input && doc.execCommand) {
    input.setSelectionRange(from, to);
    if (doc.execCommand(text ? "insertText" : "delete", false, text)) return;
  }
  input.setRangeText(text, from, to, "end");
}

function changeIndent(input, outdent) {
  const { value, selectionStart: start, selectionEnd: end, selectionDirection } = input;
  const first = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const lastStart = value.slice(0, last).lastIndexOf("\n") + 1;
  // Only replace through the final line's leading whitespace, never its title.
  const after = lastStart + value.slice(lastStart).match(/^[ \t]*/)[0].length;
  const block = value.slice(first, after);
  const lines = block.split("\n");
  const changed = lines.map((line, index) => {
    if (outdent) return line.replace(/^(?:\t| {1,4})/, "");
    return first === 0 && index === 0 ? line : INDENT + line;
  });
  const replacement = changed.join("\n");
  if (replacement === block) return;
  const delta = replacement.length - block.length;
  const from = Math.max(first, start + changed[0].length - lines[0].length);
  const lastDelta = changed.at(-1).length - lines.at(-1).length;
  const to = Math.max(lastStart + delta - lastDelta, end + delta);
  replaceText(input, first, after, replacement);
  input.setSelectionRange(from, to, selectionDirection);
}

function backspaceIndent(input) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  if (start !== end) return false;
  const before = value.slice(0, start);
  const prefix = before.slice(before.lastIndexOf("\n") + 1);
  if (!/^[ \t]+$/.test(prefix)) return false;
  const width = prefix.match(/(?:\t| {1,4})$/)[0].length;
  replaceText(input, start - width, start, "");
  return true;
}

function alignPaste(text) {
  const prefix = text.match(/^[ \t]+/)?.[0];
  if (!prefix) return text;
  // Keep siblings aligned when pasting a whole indented outline at the top.
  return text.split(/\r\n?|\n/).map(line => line.startsWith(prefix) ? line.slice(prefix.length) : line).join("\n");
}

function insertIndentedLine(input) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  const before = value.slice(0, start);
  const indent = before.slice(before.lastIndexOf("\n") + 1).match(/^[ \t]*/)[0];
  replaceText(input, start, end, "\n" + indent);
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
    intro.createSpan({ text: "Enter keeps the level. Tab indents. Shift+Tab or Backspace at the start outdents." });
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
      // Deleting a title or a line break can expose leading spaces on line one.
      const leading = input.value.match(/^[ \t]+/);
      if (leading) input.setRangeText("", 0, leading[0].length, "preserve");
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
    input.addEventListener("beforeinput", event => {
      if (event.isComposing || input.readOnly) return;
      const { selectionStart: start, selectionEnd: end } = input;
      if (event.inputType === "insertText" && start === 0 && /^[ \t]+$/.test(event.data)) {
        event.preventDefault();
      }
      // Include exposed indentation in the same deletion so Undo restores both.
      if (!event.inputType.startsWith("delete")) return;
      let until;
      if (start === 0 && end > 0) until = end;
      else if (start === 1 && end === 1 && event.inputType === "deleteContentBackward") until = 1;
      else if (start === 0 && end === 0 && event.inputType === "deleteContentForward") until = 1;
      if (until && /[ \t]/.test(input.value[until])) {
        event.preventDefault();
        const spaces = input.value.slice(until).match(/^[ \t]+/)[0];
        replaceText(input, 0, until + spaces.length, "");
        if (this.plugin.dumpText !== input.value) update();
      }
    });
    input.addEventListener("paste", event => {
      if (input.readOnly || input.selectionStart !== 0) return;
      const text = event.clipboardData?.getData("text/plain");
      if (!text || !/^[ \t]/.test(text)) return;
      event.preventDefault();
      const aligned = alignPaste(text);
      if (!aligned) return;
      replaceText(input, 0, input.selectionEnd, aligned);
      if (this.plugin.dumpText !== input.value) update();
    });
    input.addEventListener("input", update);
    input.addEventListener("keydown", event => {
      if (event.isComposing || input.readOnly) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        save();
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === "Backspace") {
          if (event.shiftKey || !backspaceIndent(input)) return;
        } else if (event.key !== "Tab" && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Tab") changeIndent(input, event.shiftKey);
        else if (event.key === "Enter") insertIndentedLine(input);
        if (this.plugin.dumpText !== input.value) update();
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

module.exports = { register, parseDump, changeIndent, backspaceIndent, alignPaste, insertIndentedLine, capture };

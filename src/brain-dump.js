// SPDX-License-Identifier: MPL-2.0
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

// Measure tabs the same way as the Inbox parser. Track both ends of a
// selection while trimming excess indentation, including on following lines.
function limitIndent(value, start = 0, end = start) {
  const parents = [];
  let removed = 0;
  const text = value.replace(/^[ \t]*/gm, (prefix, offset) => {
    const width = prefix.replace(/\t/g, INDENT).length;
    // Remember original widths so equally over-indented siblings stay siblings.
    while (parents.length && parents.at(-1).width >= width) parents.pop();
    const maximum = offset === 0 ? 0 : (parents.at(-1)?.allowed ?? 0) + INDENT.length;
    const allowed = Math.min(width, maximum);
    parents.push({ width, allowed });
    if (width === allowed) return prefix;
    let keep = prefix.length, columns = width;
    while (columns > allowed) columns -= prefix[--keep] === "\t" ? INDENT.length : 1;
    const trimmed = prefix.slice(0, keep) + " ".repeat(allowed - columns);
    const line = offset - removed;
    const shift = position => {
      if (position <= line) return position;
      return Math.max(line, position + trimmed.length - prefix.length);
    };
    start = shift(start);
    end = shift(end);
    removed += prefix.length - trimmed.length;
    return trimmed;
  });
  return { text, start, end };
}

function edit(input, from, to, replacement, start = from + replacement.length, end = start) {
  const { value, selectionDirection } = input;
  const next = limitIndent(value.slice(0, from) + replacement + value.slice(to), start, end);
  if (next.text === value) return;
  // Include any affected descendants in the same undo operation.
  let head = 0, tail = 0;
  while (head < from && value[head] === next.text[head]) head++;
  while (tail < value.length - to && tail < next.text.length - head &&
    value[value.length - tail - 1] === next.text[next.text.length - tail - 1]) tail++;
  replaceText(input, head, value.length - tail, next.text.slice(head, next.text.length - tail));
  input.setSelectionRange(next.start, next.end, selectionDirection);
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
  const { value, selectionStart: start, selectionEnd: end } = input;
  const first = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const lastStart = value.slice(0, last).lastIndexOf("\n") + 1;
  // Only replace through the final line's leading whitespace, never its title.
  const after = lastStart + value.slice(lastStart).match(/^[ \t]*/)[0].length;
  const block = value.slice(first, after);
  const lines = block.split("\n");
  // Cap the selected lines before including the rest of the draft. A blocked
  // Tab on a parent must not make its unselected child look like a sibling.
  const changed = outdent
    ? lines.map(line => line.replace(/^(?:\t| {1,4})/, ""))
    : limitIndent(value.slice(0, first) + block.replace(/^[ \t]*/gm, (prefix, offset) =>
        first + offset === 0 ? prefix : prefix + INDENT)).text.slice(first).split("\n");
  const replacement = changed.join("\n");
  if (replacement === block) return;
  const delta = replacement.length - block.length;
  const from = Math.max(first, start + changed[0].length - lines[0].length);
  const lastDelta = changed.at(-1).length - lines.at(-1).length;
  const to = Math.max(lastStart + delta - lastDelta, end + delta);
  edit(input, first, after, replacement, from, to);
}

function backspaceIndent(input) {
  const { value, selectionStart: start, selectionEnd: end } = input;
  if (start !== end) return false;
  const before = value.slice(0, start);
  const prefix = before.slice(before.lastIndexOf("\n") + 1);
  if (!/^[ \t]+$/.test(prefix)) return false;
  const width = prefix.match(/(?:\t| {1,4})$/)[0].length;
  edit(input, start - width, start, "");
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
  edit(input, start, end, "\n" + indent);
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
    this.modalEl.addClass("eventzoid-native-dialog");
    this.titleEl.setText("Brain dump");
    const intro = this.contentEl.createDiv("eventzoid-dump-intro");
    setIcon(intro.createSpan(), "corner-down-right");
    intro.createSpan({ text: "Tab indents up to one level past the previous line. Shift+Tab or Backspace at the start outdents." });
    const input = this.contentEl.createEl("textarea", { attr: {
      rows: "10", placeholder: "What’s on your mind?", "aria-label": "Brain dump", spellcheck: "true",
    } });
    input.value = this.plugin.dumpText ?? "";
    const status = this.contentEl.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    const footer = this.contentEl.createDiv("eventzoid-dialog-actions eventzoid-dump-footer");
    const count = footer.createSpan();
    const button = footer.createEl("button", { cls: "eventzoid-cta", attr: { type: "button" } });
    button.createSpan({ text: "Add to Inbox" });
    button.createEl("kbd", { text: Platform.isMacOS ? "⌘ ↵" : "Ctrl ↵" });
    const update = () => {
      // Also cover native edits such as drag-and-drop and composition.
      const next = limitIndent(input.value, input.selectionStart, input.selectionEnd);
      if (next.text !== input.value) {
        const direction = input.selectionDirection;
        input.setRangeText(next.text, 0, input.value.length);
        input.setSelectionRange(next.start, next.end, direction);
      }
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
      let from = start, to = end, text = "";
      if (event.inputType === "insertText" && /^[ \t]+$/.test(event.data)) {
        if (start === 0) return event.preventDefault();
        text = event.data;
      } else if (event.inputType.startsWith("delete")) {
        if (start === end) {
          if (event.inputType === "deleteContentBackward" && start) from--;
          else if (event.inputType === "deleteContentForward" && end < input.value.length) to++;
          else return;
        }
      } else return;
      const proposed = input.value.slice(0, from) + text + input.value.slice(to);
      if (limitIndent(proposed, from).text === proposed) return;
      event.preventDefault();
      if (text && start === end) return;
      edit(input, from, to, text);
      if (this.plugin.dumpText !== input.value) update();
    });
    input.addEventListener("paste", event => {
      if (input.readOnly) return;
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      event.preventDefault();
      const normalized = text.replace(/\r\n?/g, "\n");
      const aligned = input.selectionStart === 0 ? alignPaste(normalized) : normalized;
      if (!aligned) return;
      edit(input, input.selectionStart, input.selectionEnd, aligned);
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

module.exports = { register, parseDump, limitIndent, changeIndent, backspaceIndent, alignPaste, insertIndentedLine, capture };

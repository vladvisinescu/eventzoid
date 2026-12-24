// SPDX-License-Identifier: MPL-2.0
// The metadata cache identifies real list items (including quoted and ordered
// lists). Keep the original line for optimistic concurrency and lossless edits.
const hashes = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
function fingerprint(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  return hashes.sha256Hex ? hashes.sha256Hex(normalized) : hashes.createHash("sha256").update(normalized).digest("hex");
}
const marker = /^((?:[ \t]*>[ \t]*)*[ \t]*(?:[-+*]|\d+[.)])[ \t]+\[)(.)(\](?:[ \t]+|$))(.*)$/u;

function extract(file, text, items, parseTitle) {
  const lines = text.split(/\r?\n/);
  const rows = [];
  const revision = fingerprint(text);
  for (const item of items) {
    if (item.task === undefined) continue;
    const line = item.position.start.line;
    const raw = lines[line];
    const match = marker.exec(raw);
    if (!match || match[2] !== item.task) continue;
    const title = match[4].replace(/\s+\^[\w-]+\s*$/, "").trim() || "Untitled task";
    const { text: taskLabel, tags } = parseTitle(title);
    const shadowId = JSON.stringify(["note", file.path, line]);
    const taskDone = /^[xX]$/.test(item.task);
    rows.push({ title, taskLabel, tags, shadowId, noteKey: shadowId, source: "note",
      noteTask: { file, line, raw, revision, column: match[1].length, status: item.task },
      calendar: file.basename, taskUnscheduled: true, taskDone, taskTreeDone: taskDone,
      taskInProgress: item.task === "/", allDay: false });
  }
  return rows;
}

function locate(source, lines) {
  const { raw, line } = source;
  if (lines[line] === raw) return line;
  const found = lines.indexOf(raw);
  return found >= 0 && found === lines.lastIndexOf(raw) ? found : -1;
}

function requireFresh(source, text) {
  if (source.revision !== fingerprint(text)) throw new Error("The note changed. Refresh Inbox and try again.");
}

function checkedText(source, text, done) {
  requireFresh(source, text);
  const lines = text.split("\n");
  const index = locate(source, lines.map(line => line.replace(/\r$/, "")));
  if (index < 0) throw new Error("The task moved or changed. Open the note and try again.");
  const line = lines[index];
  lines[index] = line.slice(0, source.column) + (done ? "x" : " ") + line.slice(source.column + 1);
  return lines.join("\n");
}

class NoteTasks {
  constructor(app, parseTitle, notify) {
    this.app = app;
    this.parseTitle = parseTitle;
    this.notify = notify;
    this.rows = new Map();
    this.versions = new WeakMap();
  }

  forget(file, path = file.path) {
    this.versions.delete(file);
    if (this.rows.delete(path)) this.notify();
  }

  async index(file, cache = this.app.metadataCache.getFileCache(file), text) {
    const items = cache?.listItems;
    if (cache?.frontmatter?.["eventzoid-task-calendar"] || !items?.some(item => item.task !== undefined)) {
      this.forget(file);
      return;
    }
    const token = {};
    this.versions.set(file, token);
    const content = text ?? await this.app.vault.cachedRead(file);
    if (this.versions.get(file) !== token) return;
    this.rows.set(file.path, extract(file, content, items, this.parseTitle));
    this.notify();
  }

  *events() {
    for (const rows of this.rows.values()) yield* rows;
  }

  async open(source) {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(source.file, { active: true, state: { mode: "source" } });
    const editor = leaf.view.editor;
    if (!editor) return;
    const line = locate(source, editor.getValue().split(/\r?\n/));
    if (line < 0) throw new Error("The task changed. Check the source note.");
    const pos = { line, ch: source.column };
    editor.setCursor(pos);
    editor.scrollIntoView({ from: pos, to: pos }, true);
    editor.focus();
  }

  async toggle(source, done) {
    const { file, column } = source;
    const editor = this.app.workspace.getLeavesOfType("markdown")
      .map(leaf => leaf.view).find(view => view.file === file && view.getMode?.() === "source")?.editor;
    let updated;
    if (editor) {
      const text = editor.getValue();
      requireFresh(source, text);
      const line = locate(source, text.split(/\r?\n/));
      if (line < 0) throw new Error("The task changed. Check the source note.");
      editor.replaceRange(done ? "x" : " ", { line, ch: column }, { line, ch: column + 1 });
      updated = editor.getValue();
    } else {
      await this.app.vault.process(file, text => {
        updated = checkedText(source, text, done);
        return updated;
      });
    }
    // The metadata change event refreshes all rows, including edits made in Obsidian.
    const row = this.rows.get(file.path)?.find(event => event.noteTask === source);
    if (row) {
      const revision = fingerprint(updated);
      for (const other of this.rows.get(file.path)) other.noteTask.revision = revision;
      source.status = done ? "x" : " ";
      source.raw = source.raw.slice(0, column) + source.status + source.raw.slice(column + 1);
      row.taskDone = row.taskTreeDone = done;
      row.taskInProgress = false;
      this.notify();
    }
  }
}

module.exports = { NoteTasks, extract, checkedText, locate };

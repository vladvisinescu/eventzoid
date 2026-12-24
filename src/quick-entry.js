// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");

function removeTokens(text, tokens) {
  for (const { from, to } of [...tokens].sort((a, b) => b.from - a.from)) {
    const before = text.slice(0, from).trimEnd();
    const after = text.slice(to).trimStart();
    text = before + (before && after && !/^[.,;!?]/.test(after) ? " " : "") + after;
  }
  return text.trim();
}

// Only an unambiguous full name can be linked without selecting a suggestion.
function mention(text, contacts) {
  const match = /(?:^|\s)@(?=\S)/.exec(text);
  if (!match || !contacts) return;
  const from = match.index + match[0].length - 1;
  const rest = text.slice(from + 1).toLowerCase();
  const matches = contacts.sorted.filter(({ title }) => rest.startsWith(title.toLowerCase())
    && /^(?:$|\s|[,.;!?])/.test(rest.slice(title.length))).sort((a, b) => b.title.length - a.title.length);
  const contact = matches[0];
  if (!contact || matches[1]?.title.length === contact.title.length) return;
  const to = from + 1 + contact.title.length;
  return { kind: "contact", from, to, raw: text.slice(from, to), label: contact.title, contact };
}

class QuickEntry {
  constructor(composer, field) {
    this.composer = composer;
    const input = this.input = composer.input;
    this.tokens = [];
    this.ignored = [];
    this.mirror = field.createDiv({ cls: "eventzoid-quick-mirror", attr: { "aria-hidden": "true" } });
    this.preview = composer.form.createDiv({ cls: "eventzoid-quick-preview", attr: { "aria-live": "polite" } });
    this.menu = composer.form.createDiv({ cls: "eventzoid-quick-menu",
      attr: { role: "listbox", "aria-label": "Task suggestions" } });
    this.menu.id = composer.options.panel.id + "-suggestions";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-controls", this.menu.id);
    input.setAttribute("aria-autocomplete", "list");
    this.close();
    input.addEventListener("scroll", () => { this.mirror.scrollLeft = input.scrollLeft; });
    input.addEventListener("blur", () => {
      this.undo = null;
      this.close();
    });
    input.addEventListener("click", event => {
      const hit = this.marks?.find(({ mark }) => {
        const rect = mark.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX <= rect.right;
      });
      if (hit) this.dismiss(hit.token);
      else this.suggest();
    });
    input.addEventListener("keyup", event => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) this.close();
    });
    input.addEventListener("compositionend", () => this.changed());
  }

  close() {
    this.items = [];
    this.menu.empty();
    this.menu.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }

  get contacts() {
    return this.composer.list.contactId ? null : this.composer.plugin.contacts;
  }

  changed() {
    if (this.composer.options.active) this.composer.options.open(null, false);
    this.undo = null;
    this.recognize();
    this.suggest();
  }

  recognize() {
    const text = this.input.value;
    const { plugin, options } = this.composer;
    const contact = mention(text, this.contacts);
    // Mask multi-word names so "Friday" in a business name can't set a date.
    const masked = contact ? text.slice(0, contact.from) + "x".repeat(contact.raw.length) + text.slice(contact.to) : text;
    const today = new Date();
    const parsed = quickDates.parseDates(masked, today, plugin.schedule);
    if (contact) parsed.push(contact);
    this.ignored = this.ignored.filter(item => parsed.some(t => t.kind === item.kind && t.raw === item.raw));
    this.tokens = parsed.filter(t => !this.ignored.some(item => t.kind === item.kind && t.raw === item.raw))
      .sort((a, b) => a.from - b.from);
    this.explicitDate = this.tokens.find(t => t.kind === "date")?.date;
    this.time = this.tokens.find(t => t.kind === "time");
    this.mention = this.tokens.find(t => t.kind === "contact");
    this.today = calendar.dateKey(today);
    this.paint(text);
    options.refresh();
  }

  paint(text) {
    this.mirror.empty();
    this.preview.empty();
    this.marks = [];
    let cursor = 0;
    for (const token of this.tokens) {
      this.mirror.createSpan({ text: text.slice(cursor, token.from) });
      const mark = this.mirror.createSpan({ cls: "eventzoid-quick-mark", text: token.raw });
      this.marks.push({ token, mark });
      cursor = token.to;
      const title = "Keep “" + token.raw + "” as text";
      const item = this.preview.createEl("button", { attr: { type: "button", title, "aria-label": title } });
      setIcon(item.createSpan(), token.contact ? this.contacts.kindOf(token.contact).icon
        : token.kind === "date" ? "calendar-days" : "clock");
      item.createSpan({ text: token.label });
      setIcon(item.createSpan(), "x");
      item.addEventListener("click", () => this.dismiss(token));
    }
    if (cursor) this.mirror.createSpan({ text: text.slice(cursor) });
    this.mirror.scrollLeft = this.input.scrollLeft;
  }

  dismiss(token) {
    this.ignored.push(token);
    this.composer.status.empty();
    this.close();
    this.undo = null;
    this.recognize();
    this.input.focus({ preventScroll: true });
  }

  get contact() { return this.mention?.contact; }

  get date() { return this.explicitDate ?? (this.time && !this.composer.options.baseDate ? this.today : undefined); }

  get title() { return removeTokens(this.input.value, this.tokens); }

  reset() {
    this.undo = null;
    this.tagNames = null;
    this.ignored = [];
    this.recognize();
  }

  // Materialize a preview before opening its picker. Manual edits then win.
  commit(key) {
    const { options } = this.composer;
    const schedule = key === "schedule" || key === "repeat";
    const tokens = this.tokens.filter(token => schedule ? token.kind !== "contact"
      : key === "contact" && token.kind === "contact");
    if (!tokens.length) return;
    if (schedule) {
      if (this.date) options.chosenDate = this.date;
      if (this.time) {
        options.startTime = this.time.startTime;
        options.endTime = this.time.endTime;
      }
    } else options.contactId = this.contact.id;
    this.input.value = removeTokens(this.input.value, tokens);
    this.undo = null;
    this.recognize();
    this.composer.updateControls();
  }

  choices(text) {
    const { plugin, options } = this.composer;
    const tag = /(?:^|\s)#([\p{L}\p{M}\p{N}_/-]*)$/u.exec(text);
    if (tag) {
      this.tagNames ??= plugin.taskTagNames({ includeCompleted: true });
      const { matches, create } = taskCalendars.tagChoices(tag[1], this.tagNames, options.tags);
      return matches.map(name => ({ from: text.length - tag[1].length - 1, value: "#" + name, title: "#" + name,
        detail: create ? "New tag" : "Tag", icon: create ? "plus" : "tag" }));
    }
    this.tagNames = null;
    const at = /(?:^|\s)@([^@#]*)$/.exec(text);
    const atStart = at && text.length - at[1].length - 1;
    if (at && this.contacts && (!this.mention || this.mention.from === atStart) && !/\s$/.test(at[1])) {
      const query = at[1].toLowerCase();
      const matches = this.contacts.sorted.filter(c => c.title.toLowerCase().includes(query));
      if (matches.length) return matches.sort((a, b) =>
        a.title.toLowerCase().indexOf(query) - b.title.toLowerCase().indexOf(query)).map(contact => {
        const kind = this.contacts.kindOf(contact);
        return { from: atStart, title: contact.title, contact, detail: kind.label, icon: kind.icon };
      });
    }
    return quickDates.dateChoices(text, new Date(), plugin.schedule).filter(choice =>
      !this.tokens.some(token => token.kind === (choice.value === "noon" ? "time" : "date") && token.from < choice.from));
  }

  suggest() {
    this.close();
    const { selectionStart: end, selectionEnd, value } = this.input;
    if (end !== selectionEnd || end == null || (value[end] && !/\s/.test(value[end]))) return;
    const choices = this.choices(value.slice(0, end)).slice(0, 6);
    if (!choices.length) return;
    this.items = choices.map((choice, index) => {
      const item = this.menu.createEl("button", { attr: { type: "button", role: "option", tabindex: "-1" } });
      item.id = this.menu.id + "-" + index;
      const icon = item.createSpan();
      setIcon(icon, choice.icon);
      if (choice.contact?.color) icon.style.color = choice.contact.color;
      item.createSpan({ text: choice.title });
      item.createEl("small", { text: choice.detail });
      item.addEventListener("mousedown", event => event.preventDefault());
      item.addEventListener("click", () => this.accept(choice, end));
      return item;
    });
    this.menu.hidden = false;
    this.menu.scrollTop = 0;
    this.input.setAttribute("aria-expanded", "true");
    this.select(0);
    this.menu.scrollIntoView({ block: "nearest" });
  }

  select(index) {
    this.index = index;
    this.items.forEach((item, i) => item.setAttribute("aria-selected", String(index === i)));
    this.input.setAttribute("aria-activedescendant", this.items[index].id);
    this.items[index].scrollIntoView({ block: "nearest" });
  }

  accept(choice, end) {
    const { input, composer } = this;
    this.undo = { text: input.value, end, contactId: composer.options.contactId };
    if (choice.contact) composer.options.contactId = choice.contact.id;
    const prefix = input.value.slice(0, choice.from) + (choice.value ? choice.value + " " : "");
    input.value = prefix + input.value.slice(end).trimStart();
    this.close();
    this.recognize();
    composer.status.empty();
    composer.updateControls();
    input.focus({ preventScroll: true });
    input.setSelectionRange(prefix.length, prefix.length);
    this.undo.position = prefix.length;
  }

  keydown(event) {
    const { key } = event;
    if (event.altKey || event.shiftKey) return false;
    if (key !== "Backspace") this.undo = null;
    if (key === "Backspace" && this.undo && this.input.selectionStart === this.undo.position
      && this.input.selectionEnd === this.undo.position) {
      const { text, contactId, end } = this.undo;
      this.composer.options.contactId = contactId;
      this.input.value = text;
      this.input.setSelectionRange(end, end);
      this.changed();
      this.composer.updateControls();
    } else if (this.items.length) {
      if (key === "Escape") this.close();
      else if (key === "Enter") this.items[this.index].click();
      else if (key === "ArrowUp" || key === "ArrowDown") {
        this.select((this.index + (key === "ArrowUp" ? -1 : 1) + this.items.length) % this.items.length);
      } else return false;
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
}

module.exports = { QuickEntry };

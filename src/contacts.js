// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { Directory, DirectoryView, action, colorPicker, projectColor, applyProjectColor, trackerUrl, trackerLink } = projects;

const kinds = [
  { id: "person", label: "Person", icon: "user" },
  { id: "business", label: "Business", icon: "store" },
];

function kindOf(contact) {
  return kinds.find(kind => kind.id === contact.kind) ?? kinds[0];
}

function contactRecord(id, fields) {
  const clean = value => typeof value === "string" ? value.trim() : "";
  const title = clean(fields.title);
  if (!title) throw new Error("Enter a contact name.");
  return {
    id, title, kind: kindOf(fields).id, color: projectColor(fields.color),
    phone: clean(fields.phone), email: clean(fields.email), description: clean(fields.description),
    website: trackerUrl(clean(fields.website), "website"),
  };
}

function readContacts(data) {
  const records = new Map();
  for (const item of Array.isArray(data) ? data : []) {
    if (typeof item?.id !== "string" || !item.id || records.has(item.id)
      || typeof item.title !== "string" || !item.title.trim()) continue;
    try { records.set(item.id, contactRecord(item.id, item)); }
    catch { records.set(item.id, contactRecord(item.id, { ...item, website: "" })); }
  }
  return [...records.values()];
}

class Contacts extends Directory {
  constructor(plugin, data) {
    super(plugin, ContactsView, "contactId", readContacts);
    plugin.savedContacts = readContacts(data);
  }

  reload(data) { this.plugin.savedContacts = readContacts(data.contacts); }
  get records() { return this.plugin.savedContacts; }
  get sorted() { return [...this.records].sort((a, b) => a.title.localeCompare(b.title)); }
  kindOf(contact) { return kindOf(contact); }

  save(previous, fields) {
    return this.write(previous, state => {
      if (previous && !state.contacts.includes(previous)) throw new Error("This contact changed. Reopen it before saving.");
      const record = contactRecord(previous?.id ?? randomUUID(), fields);
      state.contacts = previous ? state.contacts.map(c => c === previous ? record : c) : [...state.contacts, record];
    });
  }

  remove(contact) {
    return this.write(contact, state => {
      if (!state.contacts.includes(contact)) throw new Error("This contact changed. Reopen it before deleting.");
      state.contacts = state.contacts.filter(c => c !== contact);
    });
  }

  shortcut(parent, contact) {
    const row = parent.createDiv("eventzoid-project-shortcut");
    action(row, contact.title, event => {
      event.stopPropagation();
      return this.open(contact.id);
    }, kindOf(contact).icon, "eventzoid-project-title");
  }
}

class ContactsView extends DirectoryView {
  static type = "eventzoid-contacts";
  static title = "Contacts";
  static icon = "contact";
  noun = "contact";
  canAddTasks() { return true; }

  renderDirectory() {
    const { records } = this.directory;
    const heading = this.toolbar.createEl("h3", { text: "Contacts" });
    heading.createSpan({ text: String(records.length) });
    action(this.toolbar, "New contact", () => this.edit(), "plus", "eventzoid-cta is-compact");
    if (!records.length) {
      const empty = this.scroller.createDiv("eventzoid-project-empty");
      setIcon(empty.createDiv(), this.getIcon());
      empty.createEl("strong", { text: "No contacts yet" });
      empty.createEl("p", { text: "Add a person or business to keep notes and tasks together." });
      return;
    }
    const sorted = this.directory.sorted;
    this.search((list, query) => {
      for (const contact of sorted) {
        const { title, description, phone, email, website } = contact;
        if ([title, description, phone, email, website, kindOf(contact).label].some(text => text.toLowerCase().includes(query))) {
          this.renderHeader(contact, list);
        }
      }
    });
  }

  renderHeader(contact, parent = this.scroller) {
    const detail = parent === this.scroller;
    const kind = kindOf(contact);
    const card = parent.createEl("article", { cls: "eventzoid-project-row eventzoid-contact" });
    applyProjectColor(card, contact);
    const line = card.createDiv("eventzoid-project-line");
    setIcon(line.createSpan({ cls: "eventzoid-contact-icon", attr: { title: kind.label, "aria-label": kind.label } }), kind.icon);
    if (detail) line.createEl("h3", { text: contact.title });
    else action(line, contact.title, () => this.show(contact.id), null, "eventzoid-project-title");
    action(line, "Edit " + contact.title, () => this.edit(contact), "pencil");
    if (detail) {
      for (const [icon, text] of [["phone", contact.phone], ["mail", contact.email]]) {
        if (!text) continue;
        const row = card.createDiv("eventzoid-contact-info");
        setIcon(row.createSpan(), icon);
        row.createSpan({ text });
      }
      trackerLink(card, contact, contact.website, "website");
    }
    const notes = contact.description || (!detail && (contact.phone || contact.email));
    if (notes) card.createEl("p", { cls: detail ? "is-full" : "is-preview", text: notes });
  }

  editFields(form, field, contact) {
    const group = form.createDiv({ cls: "eventzoid-contact-types", attr: { role: "group", "aria-label": "Contact type" } });
    let selected = contact?.kind ?? "person";
    const choose = id => {
      selected = id;
      for (const button of group.children) button.setAttribute("aria-pressed", String(button.dataset.kind === id));
    };
    for (const { id, label, icon } of kinds) {
      action(group, label, () => choose(id), icon, "eventzoid-contact-type").dataset.kind = id;
    }
    choose(selected);
    const title = field("Name", "title", { type: "text", required: "", autocomplete: "off" });
    const description = field("Notes", "description", { rows: "3" });
    const phone = field("Phone", "phone", { type: "tel", autocomplete: "off" });
    const email = field("Email", "email", { type: "email", autocomplete: "off" });
    const website = field("Website", "website", { type: "url", placeholder: "https://…" });
    colorPicker(form, contact?.color ?? "");
    return {
      focus: title,
      values: () => ({
        title: title.value, kind: selected, description: description.value, phone: phone.value,
        email: email.value, website: website.value, color: form.elements.projectColor.value,
      }),
    };
  }
}

module.exports = { Contacts };

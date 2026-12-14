const { Notice, setIcon } = require("obsidian");
const { randomUUID } = require("node:crypto");
const { dropdown } = hours;

class TaskComposer {
  constructor(list, container) {
    this.list = list;
    this.plugin = list.plugin;
    this.container = container;
    this.form = container.createEl("form", { cls: "eventzoid-task-composer", attr: { "aria-label": "Quick add task" } });
    const arrows = this.form.createDiv("eventzoid-task-composer-arrows");
    this.left = this.arrow(arrows, "Outdent task", "arrow-left", () => this.outdent());
    this.right = this.arrow(arrows, "Indent task", "arrow-right", () => this.indent());
    this.input = this.form.createEl("input", {
      cls: "eventzoid-task-composer-title",
      attr: { type: "text", required: "", placeholder: "Task name", "aria-label": "Task name", autocomplete: "off", enterkeyhint: "done" },
    });
    this.calendar = dropdown(this.form, { "aria-label": "Task calendar" });
    const actions = this.form.createDiv("eventzoid-task-composer-actions");
    this.close = actions.createEl("button", {
      cls: "eventzoid-icon-button eventzoid-task-composer-close",
      attr: { type: "button", "aria-label": "Close task composer", hidden: "" },
    });
    setIcon(this.close, "x");
    this.close.addEventListener("click", () => {
      if (!this.saving) this.list.dismissComposer(this);
    });
    this.add = actions.createEl("button", { cls: "eventzoid-cta is-muted", attr: { type: "submit", "aria-label": "Add task" } });
    setIcon(this.add.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.add.createSpan({ text: "Add" });
    this.status = this.form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    this.calendar.addEventListener("change", () => { this.calendarId = this.calendar.value; });
    this.input.addEventListener("input", () => {
      this.status.empty();
      this.updateControls();
    });
    this.input.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.add.disabled) return;
      if (this.calendar.value) this.save(this.calendar.value);
      else if (!this.plugin.taskStore.calendars.length) {
        this.plugin.eventEditorFor(this.list.owner).createTaskCalendar((id) => {
          if (this.form.isConnected && this.list.composers.has(this)) this.save(id);
        });
      }
    });
  }

  arrow(container, label, icon, action) {
    const button = container.createEl("button", {
      cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(button, icon);
    button.addEventListener("click", () => {
      this.input.focus({ preventScroll: true });
      action();
    });
    return button;
  }

  captureFocus() {
    const active = this.form.ownerDocument.activeElement;
    return this.form.contains(active) && {
      active,
      selection: active === this.input ? [this.input.selectionStart, this.input.selectionEnd] : null,
    };
  }

  park() {
    const focus = this.captureFocus();
    if (this.form.parentElement !== this.container) this.container.append(this.form);
    return focus;
  }

  render(day, focus = this.captureFocus()) {
    const hadPlacement = Boolean(this.placement);
    if (this.day !== day) this.placement = null;
    this.day = day;
    const position = this.placement?.position;
    const anchor = this.list.rows.find(({ event }) => event.noteKey === this.placement?.key
      && (!this.isChild || !this.list.collapsedTasks.has(event.noteKey)));
    if (!anchor) this.placement = null;
    const bottom = this.list.bottomComposer;
    const isBottom = bottom === this;
    if (hadPlacement && !anchor && !isBottom && !this.input.value.trim() && !this.saving && !this.status.textContent) {
      this.list.dismissComposer(this, Boolean(focus));
      return;
    }
    this.form.toggleAttribute("data-bottom", isBottom);
    this.form.setAttribute("aria-label", isBottom ? "Quick add task" : "Positioned task draft");
    this.close.hidden = isBottom;
    const oldBranch = this.form.parentElement;
    if (!anchor) {
      if (isBottom) {
        if (this.container.lastElementChild !== this.form) this.container.append(this.form);
      } else if (bottom && bottom.form.previousElementSibling !== this.form) {
        bottom.form.before(this.form);
      } else if (!bottom && this.form.parentElement !== this.container) {
        this.container.append(this.form);
      }
    } else if (this.isChild) {
      if (!anchor.branch?.isConnected) {
        anchor.branch = anchor.element.createDiv("eventzoid-day-task-branch is-composer-branch");
      }
      if (position === "first-child") {
        if (this.form !== anchor.branch.firstElementChild) anchor.branch.prepend(this.form);
      } else if (this.form !== anchor.branch.lastElementChild) anchor.branch.append(this.form);
    } else if (position === "before" && anchor.element.previousElementSibling !== this.form) {
      anchor.element.before(this.form);
    } else if (position === "after" && anchor.element.nextElementSibling !== this.form) {
      anchor.element.after(this.form);
    }
    if (oldBranch?.classList.contains("is-composer-branch") && !oldBranch.childElementCount) oldBranch.remove();
    this.anchor = anchor;
    this.refreshCalendars();
    this.updateControls();
    if (focus && focus.active !== this.form.ownerDocument.activeElement) {
      const active = focus.active.hidden || focus.active.disabled ? this.input : focus.active;
      active.focus({ preventScroll: true });
      if (focus.selection) this.input.setSelectionRange(...focus.selection);
    }
  }

  refreshCalendars() {
    const options = this.plugin.taskStore.calendars;
    const signature = JSON.stringify(options.map(({ id, name, isPrivate }) => [id, name, isPrivate]));
    if (signature !== this.calendarSignature) {
      const visible = options.filter((item) => this.plugin.isTaskCalendarVisible(item));
      const selected = options.find(({ id }) => id === this.calendarId)
        ?? visible.find((item) => !item.isPrivate) ?? visible[0] ?? options.find((item) => !item.isPrivate) ?? options[0];
      this.calendarId = selected?.id ?? "";
      this.calendar.empty();
      for (const { id, name } of options) this.calendar.createEl("option", { text: name, attr: { value: id } });
      if (!selected) this.calendar.createEl("option", { text: "No calendar", attr: { value: "" } });
      this.calendarSignature = signature;
    }
    this.calendar.value = this.anchor?.event.taskCalendarId ?? this.calendarId;
    this.calendar.disabled = Boolean(this.saving || this.anchor || !options.length);
  }

  get parentId() {
    return this.isChild ? this.anchor?.event.shadowId : this.anchor?.event.parentTaskId;
  }

  get isChild() {
    return this.placement?.position === "inside" || this.placement?.position === "first-child";
  }

  get rowGap() {
    const index = this.list.rows.findIndex(({ row }) => this.form.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING);
    return index < 0 ? this.list.rows.length : index;
  }

  get indentTarget() {
    const above = this.list.rows[this.rowGap - 1];
    return above?.event.shadowId === this.parentId ? null : above;
  }

  updateControls() {
    const hasDraft = Boolean(this.input.value.trim());
    this.add.disabled = Boolean(this.saving || !hasDraft);
    this.close.disabled = Boolean(this.saving);
    const closeLabel = hasDraft ? "Discard task draft" : "Close task composer";
    this.close.setAttribute("aria-label", closeLabel);
    this.close.title = closeLabel;
    this.left.hidden = !this.parentId;
    this.left.disabled = Boolean(this.saving);
    this.right.disabled = Boolean(this.saving || !this.indentTarget);
    const target = this.indentTarget?.event.title;
    this.right.title = target ? "Indent under " + target + " (Option+Right)" : "Indent task (Option+Right)";
    this.left.title = "Outdent task (Option+Left)";
    const parent = this.parentId && this.plugin.taskStore.entries.get(this.parentId)?.editableRecord.title;
    this.input.setAttribute("aria-description", (parent ? "Subtask of " + parent + ". " : "")
      + "Use Option and Left or Right to change indentation. Use Up or Down to move the draft.");
  }

  move(anchor, position) {
    this.placement = anchor ? { key: anchor.event.noteKey, position } : null;
    if (anchor && this.list.bottomComposer === this) this.list.addBottomComposer(this.calendarId, this.day);
    if (!anchor) this.list.returnToBottom(this);
    if (this.isChild && this.list.collapsedTasks.delete(anchor.event.noteKey)) this.list.refresh();
    else this.render(this.day);
    this.input.scrollIntoView({ block: "nearest" });
  }

  indent() {
    const target = this.indentTarget;
    if (!this.saving && target) this.move(target, "inside");
  }

  outdent() {
    if (this.saving || !this.parentId) return;
    this.move(this.list.rows.find(({ event }) => event.shadowId === this.parentId), "after");
  }

  onKeyDown(event) {
    if (this.saving || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && this !== this.list.bottomComposer && !this.input.value.trim()) {
      event.preventDefault();
      event.stopPropagation();
      this.list.dismissComposer(this);
    } else if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      if (event.key === "ArrowLeft") this.outdent();
      else this.indent();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const gap = this.rowGap + (event.key === "ArrowUp" ? -1 : 1);
      if (gap >= 0 && gap <= this.list.rows.length) this.move(this.list.rows[gap], "before");
      else if (gap > this.list.rows.length && this.placement) this.move(null, "before");
    }
  }

  async save(calendarId) {
    const { input, status, day } = this;
    const draft = input.value;
    const title = draft.trim();
    if (!title || this.saving) return;
    const position = this.placement?.position;
    const placement = this.anchor && { anchorId: this.anchor.event.shadowId, position };
    const key = JSON.stringify([calendarId, day, placement, title]);
    if (this.attempt?.key !== key) this.attempt = { key, id: randomUUID() };
    const { id } = this.attempt;
    this.saving = true;
    status.empty();
    input.focus({ preventScroll: true });
    this.refreshCalendars();
    this.updateControls();
    try {
      const date = day ?? null;
      await this.plugin.createTask({ title, start: date, end: date, allDay: Boolean(date), location: "", description: "" },
        { calendarId, id, placement });
      if (input.value === draft) input.value = "";
      this.attempt = null;
      if ((position === "after" || position === "first-child") && this.day === day) {
        const inserted = this.list.rows.find(({ event }) => event.shadowId === id);
        if (inserted) this.placement = { key: inserted.event.noteKey, position: "after" };
      }
      const calendar = this.plugin.taskStore.calendars.find((item) => item.id === calendarId);
      if (calendar && !this.plugin.isTaskCalendarVisible(calendar)) {
        new Notice("Task added to " + calendar.name + ". This calendar is hidden in this view.");
      }
    } catch (error) {
      status.setText(error.message || "Could not add the task.");
    } finally {
      this.saving = false;
      if (this.form.isConnected && this.list.composers.has(this)) {
        this.render(this.day);
        if (input.ownerDocument.activeElement === input) input.scrollIntoView({ block: "nearest" });
      }
    }
  }
}

module.exports = { TaskComposer };

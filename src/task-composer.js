// SPDX-License-Identifier: MPL-2.0
const { Notice, setIcon } = require("obsidian");
const { randomUUID } = typeof identifiers === "undefined" ? require("node:crypto") : identifiers;
const { TaskOptions } = taskOptions;

class TaskComposer {
  constructor(list, container) {
    this.list = list;
    this.plugin = list.plugin;
    this.container = container;
    this.form = container.createEl("form", { cls: "eventzoid-task-composer", attr: { "aria-label": "Quick add task" } });
    const arrows = this.form.createDiv("eventzoid-task-composer-arrows");
    this.left = this.arrow(arrows, "Outdent task", "arrow-left", () => this.outdent());
    this.right = this.arrow(arrows, "Indent task", "arrow-right", () => this.indent());
    const editor = this.form.createDiv("eventzoid-task-editor");
    const field = editor.createDiv("eventzoid-quick-field");
    this.input = field.createEl("input", {
      cls: "eventzoid-task-composer-title",
      attr: { type: "text", required: "", placeholder: "Task name", "aria-label": "Task name", autocomplete: "off", enterkeyhint: "done" },
    });
    this.description = editor.createEl("textarea", { attr: {
      rows: "1", placeholder: "Description", "aria-label": "Task description", hidden: "",
    } });
    this.description.addEventListener("keydown", (event) => {
      if (event.isComposing || event.shiftKey) return;
      if (event.key === "Enter" && !this.plugin.mobile) {
        event.preventDefault();
        this.form.requestSubmit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.description.hidden = !this.description.value;
        this.input.focus();
      }
    });
    const actions = this.form.createDiv("eventzoid-task-composer-actions");
    this.close = actions.createEl("button", {
      cls: "eventzoid-icon-button eventzoid-task-composer-close",
      attr: { type: "button", "aria-label": "Close task composer", hidden: "" },
    });
    setIcon(this.close, "x");
    this.close.addEventListener("click", () => {
      if (!this.saving) this.list.dismissComposer(this);
    });
    this.add = actions.createEl("button", { cls: "eventzoid-cta", attr: { type: "submit", "aria-label": "Add task" } });
    setIcon(this.add.createSpan({ attr: { "aria-hidden": "true" } }), "plus");
    this.add.createSpan({ text: "Add" });
    this.options = new TaskOptions(this);
    this.quick = new quickEntry.QuickEntry(this, field);
    if (this.plugin.mobile) {
      const description = this.options.bar.createEl("button", {
        text: "Description", attr: { type: "button", "aria-label": "Add task description" },
      });
      description.addEventListener("click", () => {
        this.description.hidden = false;
        this.description.focus();
      });
    }
    this.status = this.form.createDiv({ cls: "eventzoid-form-status", attr: { role: "alert" } });
    this.input.addEventListener("input", event => {
      if (!event?.isComposing) this.quick.changed();
      else this.quick.close();
      this.status.empty();
      this.updateControls();
    });
    this.input.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.add.disabled) return;
      if (this.options.calendarId) this.save(this.options.calendarId);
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
      selection: active.setSelectionRange ? [active.selectionStart, active.selectionEnd] : null,
    };
  }

  park() {
    const focus = this.captureFocus();
    if (this.form.parentElement !== this.container) this.container.append(this.form);
    return focus;
  }

  render(day, focus = this.captureFocus()) {
    const hadPlacement = Boolean(this.placement);
    if (this.day !== day) {
      this.placement = null;
      this.options.chosenDate = undefined;
    }
    this.day = day;
    const position = this.placement?.position;
    const anchor = this.list.rows.find(({ event }) => event.noteKey === this.placement?.key
      && (!this.isChild || !this.list.collapsedTasks.has(event.noteKey)));
    if (!anchor) this.placement = null;
    const bottom = this.list.bottomComposer;
    const isBottom = bottom === this;
    if (hadPlacement && !anchor && !isBottom && !this.hasDraft && !this.saving && !this.status.textContent) {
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
    this.options.refresh();
    this.options.refreshMatches?.();
    this.updateControls();
    if (focus && focus.active !== this.form.ownerDocument.activeElement) {
      const active = focus.active.hidden || focus.active.disabled ? this.input : focus.active;
      active.focus({ preventScroll: true });
      if (focus.selection && active === focus.active) active.setSelectionRange(...focus.selection);
    }
  }

  get hasDraft() {
    return Boolean(this.options.repeat || this.options.startTime || this.options.endTime || this.input.value.trim() || this.description.value || this.options.tags.length || this.options.projectId || this.options.contactId || this.options.chosenDate !== undefined);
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
    if (this.options.repeat) return null;
    const above = this.list.rows[this.rowGap - 1];
    if (above?.event.series || above?.event.noteTask) return null;
    return above?.event.shadowId === this.parentId ? null : above;
  }

  updateControls() {
    const hasDraft = Boolean(this.input.value.trim());
    this.add.disabled = Boolean(this.saving || !hasDraft);
    this.close.disabled = Boolean(this.saving);
    const closeLabel = this.hasDraft ? "Discard task draft" : "Close task composer";
    this.close.setAttribute("aria-label", closeLabel);
    this.close.title = closeLabel;
    this.left.hidden = !this.parentId;
    this.left.disabled = Boolean(this.saving);
    this.right.hidden = Boolean(this.options.repeat);
    this.right.disabled = Boolean(this.saving || !this.indentTarget);
    const target = this.indentTarget?.event.title;
    this.right.title = target ? "Indent under " + target + " (Tab)" : "Indent task (Tab)";
    this.left.title = "Outdent task (Shift+Tab)";
    const parent = this.parentId && this.plugin.taskStore.entries.get(this.parentId)?.editableRecord.title;
    this.input.setAttribute("aria-description", (parent ? "Subtask of " + parent + ". " : "")
      + (this.plugin.mobile ? "Use Description to add details." : "Shift+Enter adds a description. Tab indents. Shift+Tab outdents. Use Up or Down to move the draft."));
  }

  move(anchor, position) {
    if (anchor?.event.noteTask || anchor?.row?.closest?.("details:not([open])") ||
      (this.options.repeat && (anchor?.event.parentTaskId || position === "inside"))) return;
    this.placement = anchor ? { key: anchor.event.noteKey, position } : null;
    if (anchor && this.list.bottomComposer === this) this.list.addBottomComposer(this.calendarId, this.day);
    if (!anchor) this.list.returnToBottom(this);
    if (this.isChild && this.list.collapsedTasks.delete(anchor.event.noteKey)) this.list.refresh();
    else this.render(this.day);
    this.input.scrollIntoView({ block: "nearest" });
  }

  indent() {
    const target = this.indentTarget;
    if (this.saving || !target) return false;
    this.move(target, "inside");
    return true;
  }

  outdent() {
    if (this.saving || !this.parentId) return false;
    this.move(this.list.rows.find(({ event }) => event.shadowId === this.parentId), "after");
    return true;
  }

  onKeyDown(event) {
    if (this.saving || event.isComposing || event.ctrlKey || event.metaKey) return;
    if (this.quick?.keydown(event)) return;
    if (event.key === "Tab" && !event.altKey) {
      const moved = event.shiftKey ? this.outdent() : this.indent();
      if (moved) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.shiftKey) {
      if (event.key === "Enter") {
        event.preventDefault();
        this.description.hidden = false;
        this.description.focus();
      }
      return;
    }
    if (event.key === "Escape" && this !== this.list.bottomComposer && !this.hasDraft) {
      event.preventDefault();
      event.stopPropagation();
      this.list.dismissComposer(this);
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
    if (!draft.trim() || this.saving) return;
    this.quick.close();
    const clean = this.quick.title;
    if (!clean || (this.quick.tokens.length && !taskCalendars.taskText(clean).text)) return status.setText("Enter a task name or dismiss the highlighted shortcut.");
    const date = this.options.date;
    const repeat = this.options.repeat;
    if (repeat && date && !calendar.readRepeat(repeat, { start: date })) {
      return status.setText("Choose weekdays and an end date on or after the start.");
    }
    if (repeat && !date) return status.setText("Choose a start date for this repeating task.");
    const title = taskCalendars.taggedTitle(clean, this.options.tags);
    const description = this.description.value.trim();
    const position = this.placement?.position;
    const placement = this.anchor && { anchorId: this.anchor.event.shadowId, position };
    const projectId = this.list.projectId ?? this.options.projectId;
    const contactId = this.list.contactId ?? this.quick.contact?.id ?? this.options.contactId;
    const { startTime, endTime } = this.quick.time ?? this.options;
    const key = JSON.stringify([calendarId, projectId, contactId, date, placement, title, description, repeat, startTime, endTime]);
    if (this.attempt?.key !== key) this.attempt = { key, id: randomUUID() };
    const { id } = this.attempt;
    this.saving = true;
    this.options.open(null, false);
    input.readOnly = this.description.readOnly = true;
    status.empty();
    input.focus({ preventScroll: true });
    this.options.refresh();
    this.updateControls();
    try {
      const timing = this.options.taskTiming();
      await this.plugin.createTask({ title, ...timing, location: "", description, projectId, contactId },
        { calendarId, id, placement, repeat: repeat ?? undefined });
      this.options.resetTiming();
      input.value = this.description.value = "";
      this.description.hidden = true;
      this.options.tags = [];
      this.options.chosenCalendarId = undefined;
      this.options.projectId = undefined;
      this.options.contactId = undefined;
      this.options.chosenDate = undefined;
      this.quick.reset();
      this.attempt = null;
      if ((position === "after" || position === "first-child") && this.day === day) {
        const inserted = this.list.rows.find(({ event }) => event.shadowId === id);
        if (inserted) this.placement = { key: inserted.event.noteKey, position: "after" };
      }
      const targetCalendar = this.plugin.taskStore.calendars.find((item) => item.id === calendarId);
      if (targetCalendar && !this.plugin.isTaskCalendarVisible(targetCalendar)) {
        new Notice("Task added to " + targetCalendar.name + ". This calendar is hidden in this view.");
      }
    } catch (error) {
      status.setText(error.message || "Could not add the task.");
    } finally {
      this.saving = false;
      input.readOnly = this.description.readOnly = false;
      if (this.form.isConnected && this.list.composers.has(this)) {
        this.render(this.day);
        if (input.ownerDocument.activeElement === input) input.scrollIntoView({ block: "nearest" });
      }
    }
  }
}

module.exports = { TaskComposer };

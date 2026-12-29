// SPDX-License-Identifier: MPL-2.0
const { Notice, setIcon } = require("obsidian");
const { civilDate, clock } = calendar;

const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const compactDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const taskDragType = "application/x-eventzoid-task";
const taskDrags = new WeakMap();

function completedSection(parent, open = false) {
  const element = parent.createEl("details", { cls: "eventzoid-inbox-completed" });
  element.open = open;
  const title = element.createEl("summary");
  const list = element.createDiv("eventzoid-day-task-list");
  return { element, list, setCount(count) {
    element.hidden = !count;
    title.setText("Completed · " + count);
  } };
}

class TaskList {
  constructor(owner, element, refresh, composerParent, { deferComposer = false, upcoming = false, completed = null,
    inspector = false, flat = false, parentOnly = false, projectId, contactId } = {}) {
    this.owner = owner;
    this.plugin = owner.plugin;
    this.element = element;
    this.refresh = refresh;
    this.pendingTasks = new Set();
    this.collapsedTasks = new Set();
    this.rows = [];
    this.composerParent = composerParent;
    this.projectId = projectId;
    this.contactId = contactId;
    this.composers = new Set();
    this.upcoming = upcoming;
    this.completed = completed;
    this.inspector = inspector;
    this.flat = flat;
    // Project and contact rows use compact date labels but keep the task hierarchy.
    this.compact = flat || Boolean(projectId || contactId);
    this.parentOnly = parentOnly;
    if (!deferComposer) this.addBottomComposer();
  }

  startDraft() {
    const draft = this.bottomComposer;
    if (!draft || draft.saving) return;
    draft.input.focus();
    draft.form.scrollIntoView({ block: "nearest" });
  }

  addBottomComposer(calendarId, day) {
    const composer = new taskComposer.TaskComposer(this, this.composerParent);
    composer.calendarId = calendarId;
    this.composers.add(composer);
    this.bottomComposer = composer;
    if (this.rows.length || day !== undefined) composer.render(day);
  }

  returnToBottom(composer) {
    const bottom = this.bottomComposer;
    if (!bottom || composer === bottom || bottom.saving || bottom.hasDraft || bottom.status.textContent) return;
    this.composers.delete(bottom);
    bottom.form.remove();
    this.bottomComposer = composer;
  }

  dismissComposer(composer, focus = true) {
    if (composer === this.bottomComposer) return;
    const branch = composer.form.parentElement;
    this.composers.delete(composer);
    composer.form.remove();
    if (branch?.classList.contains("is-composer-branch") && !branch.childElementCount) branch.remove();
    if (focus) (this.bottomComposer?.input ?? composer.returnFocus)?.focus();
  }

  render(events, day) {
    const active = this.element.ownerDocument.activeElement;
    const focused = this.element.contains(active) || this.completed?.contains(active) ? active.dataset?.taskCheck : null;
    const composerFocus = new Map(Array.from(this.composers, (composer) => [composer, composer.park()]));
    const renderComposers = () => {
      for (const composer of this.composers) composer.render(day, composerFocus.get(composer));
    };
    this.element.empty();
    this.completed?.empty();
    this.rows = [];
    if (!events.length) {
      if (!this.upcoming) this.element.createEl("p", { cls: "eventzoid-muted",
        text: this.flat ? "No tagged tasks." : day ? "No tasks scheduled." : "No unscheduled tasks." });
      renderComposers();
      return;
    }
    const order = new Map(Array.from(this.plugin.taskStore?.entries?.keys() ?? [], (id, index) => [id, index]));
    const nodes = (this.upcoming && !day ? events : [...events].sort((a, b) =>
      (order.get(a.shadowId) ?? Infinity) - (order.get(b.shadowId) ?? Infinity)))
      .map((event) => ({ event, children: [] }));
    const byId = new Map();
    for (const node of nodes) {
      const id = node.event.shadowId;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(node);
    }
    const roots = [];
    for (const node of nodes) {
      const parents = this.flat ? null : byId.get(node.event.parentTaskId);
      const parent = parents?.find(({ event }) => event.occurrence === node.event.occurrence) ?? parents?.[0];
      if (parent) {
        node.parent = parent;
        parent.children.push(node);
      }
      else roots.push(node);
    }
    const renderBranch = (node, container) => {
      const { event, children } = node;
      node.element = container.createDiv("eventzoid-day-task-node");
      node.row = this.renderRow(node, day, focused, children.length);
      this.rows.push(node);
      if (children.length && !this.collapsedTasks.has(event.noteKey)) {
        node.branch = node.element.createDiv("eventzoid-day-task-branch");
        for (const child of children) renderBranch(child, node.branch);
      }
    };
    for (const root of roots) {
      if (!this.completed || !root.event.taskTreeDone) renderBranch(root, this.element);
    }
    if (this.completed) {
      for (const root of roots) if (root.event.taskTreeDone) renderBranch(root, this.completed);
    }
    renderComposers();
  }

  renderRow(node, day, focused, childCount) {
    const { element: container, event } = node;
    const { shadowId: id, title, isReschedulePreview } = event;
    const row = container.createDiv("eventzoid-day-task-row");
    const leading = !this.parentOnly && row.createDiv("eventzoid-day-task-leading");
    if (leading) this.renderCheckbox(leading, event, focused === id);
    if (childCount) {
      const open = !this.collapsedTasks.has(event.noteKey);
      const label = (open ? "Hide" : "Show") + " " + childCount + (childCount === 1 ? " subtask" : " subtasks") + " for " + title;
      const expand = leading.createEl("button", {
        cls: "eventzoid-icon-button eventzoid-day-task-toggle",
        text: open ? "" : childCount > 99 ? "99+" : String(childCount),
        attr: { type: "button", "aria-label": label, title: label, "aria-expanded": String(open), "data-task-branch": event.noteKey },
      });
      if (open) setIcon(expand, "chevron-down");
      expand.addEventListener("click", () => {
        if (open) this.collapsedTasks.add(event.noteKey);
        else this.collapsedTasks.delete(event.noteKey);
        this.refresh();
        this.rows.find((item) => item.event.noteKey === event.noteKey)?.row
          .querySelector("button[data-task-branch]")?.focus({ preventScroll: true });
      });
    }
    const eventDay = event.relatedDay ?? day;
    const surface = row.createDiv("eventzoid-day-task-surface");
    const card = this.plugin.eventCard(surface, event, eventDay, (click) => {
      if (event.noteTask) {
        this.plugin.noteTasks.open(event.noteTask).catch(error => new Notice(error.message));
        return;
      }
      if (this.plugin.mobile) {
        this.plugin.eventEditorFor(this.owner).chooseScope(event, "edit");
        return;
      }
      this.plugin.showEventNotes(event, eventDay, this.owner.leaf, click.currentTarget)
        .catch(() => new Notice("Could not open the task details."));
    });
    if (event.noteTask) {
      card.addClass("is-note-task");
      card.title = event.noteTask.file.path;
      card.createSpan({ cls: "eventzoid-day-task-meta", text: "↗ " + event.calendar });
      return row;
    }
    if (!this.inspector && !this.compact) this.plugin.projects?.renderTaskLabel(card, event);
    // Active projects keep compact date labels but allow the same nesting as Inbox.
    const activeProject = this.projectId && this.bottomComposer;
    if (!this.inspector && !this.plugin.mobile && !isReschedulePreview && (!this.compact || activeProject)) {
      this.enableDrag(row, card, event);
    }
    const details = [];
    if (this.compact) {
      details.push(event.taskUnscheduled ? "Inbox" : compactDate.format(civilDate(event.relatedDay)));
      if (!event.taskUnscheduled && !event.allDay) details.push(clock(event.startMs));
    } else {
      if (event.relatedDay && event.relatedDay !== day) details.push(dateLabel.format(civilDate(event.relatedDay)));
      if (event.taskUnscheduled) {
        if (day) details.push("Unscheduled");
      } else if (!event.allDay) {
        details.push(clock(event.startMs) + "–" + clock(event.endMs));
      } else if (!this.inspector || !details.length) {
        details.push("All-day");
      }
      if (!this.inspector) details.push(event.calendar);
    }
    card.createSpan({ cls: "eventzoid-day-task-meta", text: details.join(" · ") });
    if (!isReschedulePreview && !this.inspector) {
      const canAddSubtask = !event.series && !this.flat && (!this.projectId || this.bottomComposer);
      const actions = surface.createDiv("eventzoid-day-task-actions");
      if (this.plugin.mobile) {
        const more = actions.createEl("button", {
          cls: "eventzoid-task-text-action", attr: { type: "button", "aria-label": "Actions for " + title },
        });
        setIcon(more, "ellipsis");
        more.addEventListener("click", () => mobileAgenda.taskMenu(this.owner, event, eventDay, more,
          canAddSubtask ? () => this.openSubtaskComposer(node, day, more) : null));
        return row;
      }
      for (const [label, icon, accessibleLabel, run] of [
        ["Add sub-task", "list-plus", "Add sub-task to " + title, (button) => this.openSubtaskComposer(node, day, button)],
        ["Edit task", "pencil", "Edit task " + title, () => this.plugin.eventEditorFor(this.owner).chooseScope(event, "edit")],
      ]) {
        if (icon === "list-plus" && !canAddSubtask) continue;
        const button = actions.createEl("button", {
          cls: "eventzoid-task-text-action",
          attr: { type: "button", title: label, "aria-label": accessibleLabel },
        });
        setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
        button.createSpan({ cls: "eventzoid-day-task-action-label", text: label });
        button.addEventListener("click", () => run(button));
      }
    }
    return row;
  }

  openSubtaskComposer(node, day, trigger) {
    const existing = [...this.composers].find(({ placement }) =>
      placement?.key === node.event.noteKey && placement.position === "first-child");
    if (existing) {
      existing.input.focus();
      return;
    }
    const composer = new taskComposer.TaskComposer(this, this.composerParent);
    this.composers.add(composer);
    composer.day = day;
    composer.calendarId = node.event.taskCalendarId;
    composer.returnFocus = trigger;
    composer.move(node, "first-child");
    composer.input.focus();
  }

  enableDateDrop(group, onDrop) {
    this.dateGroup = group;
    if (!onDrop) return; // Overdue can be a source, but has no destination date.
    const fromAnotherDate = (pointer) => {
      const drag = taskDrags.get(this.plugin);
      if (drag?.list.dateGroup && drag.list !== this && pointer.dataTransfer?.types.includes(taskDragType)) return drag;
    };
    group.addEventListener("dragover", (pointer) => {
      const drag = fromAnotherDate(pointer);
      if (!drag) return;
      pointer.preventDefault();
      pointer.dataTransfer.dropEffect = "move";
      if (drag.dateTarget !== group) {
        drag.dateTarget?.classList.remove("is-date-target");
        drag.dateTarget = group;
        group.classList.add("is-date-target");
      }
    });
    group.addEventListener("dragleave", ({ relatedTarget }) => {
      if (relatedTarget?.nodeType && group.contains(relatedTarget)) return;
      const drag = taskDrags.get(this.plugin);
      if (drag?.dateTarget !== group) return;
      group.classList.remove("is-date-target");
      drag.dateTarget = null;
    });
    group.addEventListener("drop", (pointer) => {
      const drag = fromAnotherDate(pointer);
      if (!drag) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      this.endDrag();
      return onDrop(drag.event, drag.card, pointer);
    });
  }

  enableDrag(row, card, event) {
    card.draggable = true;
    card.addEventListener("dragstart", ({ dataTransfer }) => {
      if (!dataTransfer) return;
      const id = event.shadowId;
      const targets = new Set(this.plugin.taskStore.parentOptions(id).map(({ editableRecord }) => editableRecord.id));
      taskDrags.set(this.plugin, { id, targets, row, card, event, list: this });
      dataTransfer.setData(taskDragType, id);
      dataTransfer.effectAllowed = "move";
      row.classList.add("is-task-dragging");
    });
    card.addEventListener("dragend", () => this.endDrag());
    const positionFor = (pointer) => {
      const { top, height } = row.getBoundingClientRect();
      const ratio = (pointer.clientY - top) / height;
      return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
    };
    const targetDrag = (pointer) => {
      const drag = taskDrags.get(this.plugin);
      // Across dates, let the group receive the drop even when hovering over another task.
      if (this.dateGroup && drag?.list.dateGroup && drag.list !== this) return null;
      if (!pointer.dataTransfer?.types.includes(taskDragType) || !drag?.targets.has(event.shadowId)) return null;
      const inside = positionFor(pointer) === "inside";
      if ((inside && event.series) || (drag.event.series && (inside || event.parentTaskId))) return null;
      return drag;
    };
    row.addEventListener("dragover", (pointer) => {
      const drag = targetDrag(pointer);
      if (!drag) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      pointer.dataTransfer.dropEffect = "move";
      if (drag.target !== row) drag.target?.removeAttribute("data-task-drop");
      drag.target = row;
      row.setAttribute("data-task-drop", positionFor(pointer));
    });
    row.addEventListener("dragleave", (pointer) => {
      if (!row.contains(pointer.relatedTarget)) row.removeAttribute("data-task-drop");
    });
    row.addEventListener("drop", async (pointer) => {
      const drag = targetDrag(pointer);
      if (!drag) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      const position = positionFor(pointer);
      this.endDrag();
      try {
        if (position === "inside") this.collapsedTasks.delete(event.noteKey);
        await this.plugin.moveTask(drag.id, event.shadowId, position);
      } catch (error) {
        new Notice(error.message || "Could not move the task.");
      }
    });
  }

  endDrag() {
    const drag = taskDrags.get(this.plugin);
    drag?.row.classList.remove("is-task-dragging");
    drag?.target?.removeAttribute("data-task-drop");
    drag?.dateTarget?.classList.remove("is-date-target");
    taskDrags.delete(this.plugin);
  }

  renderCheckbox(row, event, focused) {
    const { shadowId: id, title, series, taskDone, isReschedulePreview } = event;
    const action = (taskDone ? "Reopen " : "Complete ") + (series ? "occurrence: " : "") + title;
    const check = row.createEl("input", { attr: { type: "checkbox", "aria-label": action, title: action, "data-task-check": id } });
    check.checked = taskDone;
    check.indeterminate = Boolean(event.taskInProgress);
    if (event.taskInProgress) check.title = "In progress · " + action;
    check.disabled = this.pendingTasks.has(id) || Boolean(isReschedulePreview);
    check.addEventListener("change", async () => {
      const checked = check.checked;
      this.pendingTasks.add(id);
      check.disabled = true;
      try {
        if (event.noteTask) await this.plugin.setNoteChecked(event, checked);
        else await this.plugin.setTaskChecked(id, checked, event.occurrence);
      } catch (error) {
        new Notice(error.message || "Could not update the task.");
      } finally {
        this.pendingTasks.delete(id);
        if (this.element.isConnected) this.refresh();
      }
    });
    if (focused && !check.disabled) check.focus({ preventScroll: true });
  }
}

module.exports = { TaskList, completedSection };

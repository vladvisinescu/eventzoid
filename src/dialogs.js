// SPDX-License-Identifier: MPL-2.0
const { setIcon } = require("obsidian");
const { dismissPicker } = pickers;

function create(parent, title, mayClose = () => true) {
  const dialog = parent.createEl("dialog", { cls: "eventzoid-dialog", attr: { "aria-label": title } });
  const heading = dialog.createDiv("eventzoid-dialog-heading");
  heading.createEl("h3", { text: title });
  const close = heading.createEl("button", {
    cls: "eventzoid-icon-button", attr: { type: "button", "aria-label": "Close", title: "Close" },
  });
  setIcon(close, "x");
  close.addEventListener("click", () => { if (mayClose()) dialog.close(); });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (dismissPicker(dialog.ownerDocument)) return;
    if (mayClose()) dialog.close();
  }, true);
  dialog.addEventListener("cancel", (event) => {
    if (!mayClose()) event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove());
  return dialog;
}

// Keep submit buttons in their forms so Enter and native validation still work.
function footer(parent, dialog, label = "Cancel") {
  const actions = parent.createDiv("eventzoid-dialog-actions");
  const cancel = actions.createEl("button", { text: label, attr: { type: "button" } });
  cancel.addEventListener("click", () => dialog.close());
  return { actions, cancel };
}

function submit(form, dialog, text) {
  const { actions } = footer(form, dialog);
  return actions.createEl("button", { text, cls: "eventzoid-cta", attr: { type: "submit" } });
}

function confirm(parent, title, message, action) {
  const dialog = create(parent, title);
  dialog.addClass("is-compact");
  dialog.createEl("p", { text: message });
  const { actions, cancel } = footer(dialog, dialog);
  const accept = actions.createEl("button", { text: action, cls: "eventzoid-cta", attr: { type: "button" } });
  accept.addEventListener("click", () => dialog.close("accept"));
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "accept"), { once: true });
    dialog.showModal();
    cancel.focus();
  });
}

module.exports = { create, footer, submit, confirm };

// SPDX-License-Identifier: MPL-2.0
import { parse } from "@markmap/parse";
import { Markmap, resolveViewOptions } from "@markmap/view";
import { createToolbar } from "@markmap/toolbar";

// Never fetch images when previewing a private note. This runs before Markmap
// splits the document into branch labels and popover notes.
function labelImages() {
  function visit(node) {
    if (!node.children) return;
    node.children = node.children.map((child) => {
      if (child.type === "image") return { type: "text", value: child.alt || "Image" };
      visit(child);
      return child;
    });
  }
  return visit;
}

export function outline(markdown, title) {
  const { root, frontmatter } = parse(markdown, { plugins: [labelImages] });
  if (!root.content.length && !root.children.length && !root.notes.length) return null;
  if (!root.content.length) root.content = [{ type: "text", value: title }];
  return { root, settings: frontmatter.markmap };
}

const themes = { classic: "Classic", cards: "Cards", minimal: "Minimal" };
const layouts = { tree: "Tree", "two-sided": "Two-sided", "org-chart": "Org chart" };

export function previewOptions(settings, overrides, colorScheme) {
  const { options } = resolveViewOptions({
    colorScheme, wrapWidth: 210, fitPadding: 20, fitMaxScale: 1.4, duration: 160,
  }, { ...settings, ...overrides });
  return options;
}

export function mount(panel, overrides = {}) {
  const doc = panel.ownerDocument;
  const controls = panel.createDiv("eventzoid-map-options");
  function dropdown(key, label, choices) {
    const field = controls.createEl("label");
    field.createSpan({ text: label });
    const select = field.createEl("select", { attr: { "aria-label": label } });
    for (const [value, text] of Object.entries(choices)) {
      select.createEl("option", { text, attr: { value } });
    }
    const reset = select.createEl("option", { text: "Use note setting", attr: { value: "" } });
    select.addEventListener("change", () => {
      if (select.value) overrides[key] = select.value;
      else delete overrides[key];
      if (previous) render(previous.markdown, previous.title, true);
    });
    return (value) => {
      select.value = value;
      reset.hidden = !overrides[key];
    };
  }
  const showTheme = dropdown("theme", "Theme", themes);
  const showLayout = dropdown("layout", "Layout", layouts);
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-label", "Interactive mind map");
  panel.append(svg);
  const message = panel.createEl("p", { attr: { role: "status" } });
  const map = new Markmap(svg);
  const toolbar = createToolbar(map);
  panel.append(toolbar.element);
  const fit = () => {
    if (svg.clientWidth > 60 && svg.clientHeight > 60) map.fit();
  };
  const observer = new ResizeObserver(fit);
  observer.observe(svg);
  let previous, timer;

  function render(markdown, title, changeOptions = false) {
    const colorScheme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
    if (!changeOptions && previous?.markdown === markdown && previous.title === title && previous.colorScheme === colorScheme) return;
    try {
      const tree = changeOptions ? previous.tree : outline(markdown, title);
      if (tree) {
        const options = previewOptions(tree.settings, overrides, colorScheme);
        if (changeOptions) map.setOptions(options);
        else map.setTree(tree.root, options);
        showTheme(options.theme?.name ?? "classic");
        showLayout(options.layout?.name ?? "tree");
      }
      message.textContent = tree ? "" : "Start with a heading or a bulleted list to grow your map.";
      previous = { markdown, title, colorScheme, tree };
    } catch (error) {
      previous = undefined;
      message.textContent = "Could not preview this outline. " + error.message;
    }
    message.hidden = !message.textContent;
    controls.hidden = !message.hidden;
    svg.style.display = message.hidden ? "block" : "none";
    toolbar.element.hidden = !message.hidden;
    if (message.hidden) fit();
  }

  return {
    render,
    schedule(read) {
      doc.defaultView.clearTimeout(timer);
      timer = doc.defaultView.setTimeout(() => render(...read()), 200);
    },
    destroy() {
      doc.defaultView.clearTimeout(timer);
      observer.disconnect();
      toolbar.destroy();
      map.destroy();
      panel.empty();
    },
  };
}

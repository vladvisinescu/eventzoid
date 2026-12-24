// SPDX-License-Identifier: MPL-2.0

// Labels always go into text nodes. Never render HTML or request embedded files.
function label(text) {
  return text.replace(/<!--.*?-->/g, "")
    .replace(/!?\[\[([^\]]+)\]\]/g, (_, ref) => ref.split("|").at(-1))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
    .trim();
}

// Only a standalone delimiter separates the description. Code spans and link
// labels can contain literal double hyphens, and later delimiters are body text.
function parseLabel(raw) {
  for (const match of raw.matchAll(/`[^`]*`|\[\[[^\]]+\]\]|\[[^\]]*\]\([^)]*\)|<!--.*?-->|\s--\s/g)) {
    if (match[0].trim() !== "--") continue;
    const text = label(raw.slice(0, match.index));
    const body = label(raw.slice(match.index + match[0].length));
    if (text && body) return { text, body };
    break;
  }
  return { text: label(raw) };
}

function outline(markdown, title) {
  const root = { text: title, children: [] };
  const headings = [{ level: 0, node: root }];
  const items = [];
  let fence, mainHeading;
  const lines = markdown.split(/\r?\n/);
  let properties = lines[0].trim() === "---";
  for (const raw of lines.slice(properties ? 1 : 0)) {
    const line = raw.trim();
    if (properties) {
      if (line === "---" || line === "...") properties = false;
      continue;
    }
    if (fence) {
      if (line.startsWith(fence) && /^(`+|~+)$/.test(line)) fence = null;
      continue;
    }
    const marker = line.match(/^`{3,}|^~{3,}/);
    if (marker) { fence = marker[0]; continue; }
    if (!line) continue;

    const heading = line.match(/^(#{1,6})\s+(.+)/);
    const item = line.match(/^(?:[-+*]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+)/);
    if (!heading && !item) continue;
    const node = parseLabel(heading ? heading[2].replace(/\s+#+$/, "") : item[2]);
    if (!node.text) continue;
    node.children = [];
    if (heading) {
      items.length = 0;
      const level = heading[1].length;
      if (level === 1) mainHeading = node;
      while (headings.at(-1).level >= level) headings.pop();
      headings.at(-1).node.children.push(node);
      headings.push({ level, node });
    } else {
      const indent = raw.slice(0, raw.length - raw.trimStart().length).replaceAll("\t", "    ").length;
      while (items.length && items.at(-1).indent >= indent) items.pop();
      // Keep extreme indentation from overflowing the recursive DOM builder.
      if (items.length >= 32) items.pop();
      if (item[1] !== undefined) node.checked = item[1] !== " ";
      (items.at(-1) ?? headings.at(-1)).node.children.push(node);
      items.push({ indent, node });
    }
  }
  if (!root.children.length) return null;
  // A single nested bullet already supplies a title. Keep the filename
  // for flat lists and section-only memos without an H1.
  const first = root.children[0];
  const singleTree = headings.length === 1 && first.children.length && first.checked === undefined;
  return root.children.length === 1 && (mainHeading || singleTree) ? first : root;
}

function createSession() {
  return { layout: "classic", wrap: 340, folded: new Set() };
}

// Each node is measured above and below its underline. Stack whole subtrees
// independently on each side so a long description never covers a sibling.
function arrange(root, twoSided, gap = twoSided ? 52 : 82) {
  function measure(node, side, depth) {
    node.side = side;
    node.top = node.above;
    node.bottom = node.below;
    const groups = [[], []];
    node.children.forEach((child, i) => {
      const left = depth ? side < 0 : twoSided && node.children.length > 1 && i % 2 === 0;
      measure(child, left ? -1 : 1, depth + 1);
      groups[Number(left)].push(child);
    });
    for (const group of groups) {
      if (!group.length) continue;
      let offset = 0;
      for (const child of group) {
        child.dy = offset + child.top;
        offset += child.top + child.bottom + (depth ? 23 : 34);
      }
      const center = (group[0].dy + group.at(-1).dy) / 2;
      for (const child of group) {
        child.dy -= center;
        node.top = Math.max(node.top, child.top - child.dy);
        node.bottom = Math.max(node.bottom, child.bottom + child.dy);
      }
    }
  }

  measure(root, 1, 0);
  let min = 0, max = root.width;
  function place(node, x, y) {
    node.x = x;
    node.y = y;
    min = Math.min(min, x);
    max = Math.max(max, x + node.width);
    for (const child of node.children) {
      const start = child.side < 0 ? x : x + node.width;
      const end = start + child.side * gap;
      const mid = (start + end) / 2;
      const line = y + child.dy;
      child.path = `M${start} ${y} C${mid} ${y} ${mid} ${line} ${end} ${line}`;
      place(child, child.side < 0 ? end - child.width : end, line);
    }
  }
  place(root, 0, root.top);
  return { left: min, width: max - min, height: root.top + root.bottom };
}

const branches = ["#f29a58", "#59bab0", "#b998ee", "#e08daf", "#81a5ed"];
const leaves = [
  ["#ed836b", "#e6b964", "#c689b5"],
  ["#72c995", "#61c9c6", "#68a5eb"],
  ["#e49ed1", "#aea2f7", "#998de7"],
];

function mount(panel, session, setIcon) {
  const doc = panel.ownerDocument;
  const win = doc.defaultView;
  const controls = panel.createDiv("eventzoid-map-options");
  const layouts = controls.createDiv({ cls: "eventzoid-map-layouts", attr: { role: "group", "aria-label": "Map layout" } });
  for (const [value, text] of [["classic", "Classic"], ["two-sided", "Two-sided"]]) {
    const button = layouts.createEl("button", { text, attr: { type: "button", value } });
    button.addEventListener("click", () => {
      session.layout = value;
      zoom = "auto";
      draw(undefined, true);
    });
  }
  const wrap = controls.createEl("label", { cls: "eventzoid-map-wrap" });
  wrap.createSpan({ text: "Wrap at" });
  const slider = wrap.createEl("input", { attr: {
    type: "range", min: "140", max: "380", step: "10", "aria-label": "Wrap width",
  } });
  slider.value = String(session.wrap);
  const output = wrap.createSpan();
  slider.addEventListener("input", () => {
    session.wrap = slider.valueAsNumber;
    layout();
  });

  const viewport = panel.createDiv({ cls: "eventzoid-map-viewport", attr: { tabindex: "0" } });
  const sheet = viewport.createDiv("eventzoid-map-sheet");
  const tree = sheet.createDiv("eventzoid-map-tree");
  const hint = panel.createEl("p", { text: "Add a heading or list to start a mind map.", attr: { role: "status" } });
  const tools = panel.createDiv("eventzoid-map-tools");
  let timer, previous, root, bounds;
  let zoom = "auto", scale = 1;
  const nodes = [];

  function resize(center = false) {
    if (!root || !viewport.clientWidth || !viewport.clientHeight) return;
    if (!bounds) return;
    const fit = Math.min(1.12, (viewport.clientWidth - 40) / bounds.width,
      (viewport.clientHeight - 40) / bounds.height);
    // Keep a readable starting size on narrow splits. Explicit Fit can
    // still show the entire tree, even when it is very large.
    if (zoom === "auto") scale = Math.max(0.78, fit);
    else if (zoom === "fit") scale = fit;
    else scale = Math.min(3, Math.max(Math.min(fit, 0.15), zoom));
    sheet.style.width = Math.ceil(bounds.width * scale + 40) + "px";
    sheet.style.height = Math.ceil(bounds.height * scale + 40) + "px";
    tree.style.transform = "translate(20px, 20px) scale(" + scale + ") translateX(" + -bounds.left + "px)";
    if (center) {
      const rootCenter = 20 + (root.width / 2 - bounds.left) * scale;
      viewport.scrollLeft = session.layout === "two-sided" ? rootCenter - viewport.clientWidth / 2 : 0;
      viewport.scrollTop = 20 + root.y * scale - viewport.clientHeight / 2;
    }
  }

  function measure(wrap, gap) {
    tree.style.setProperty("--map-wrap", wrap + "px");
    // Read all actual text sizes together before positioning anything.
    for (const node of nodes) {
      node.width = node.el.offsetWidth;
      node.above = node.bar.offsetTop + node.bar.offsetHeight / 2;
      node.below = node.el.offsetHeight - node.above;
    }
    return arrange(root, session.layout === "two-sided", gap);
  }

  function layout(center = false) {
    output.textContent = session.wrap + " px";
    slider.setAttribute("aria-valuetext", output.textContent);
    bounds = null;
    if (!root || !viewport.clientWidth) return;
    bounds = measure(session.wrap);
    // In a narrow pane, try shorter lines before making text too small.
    // Budget for the root and two levels on each visible side.
    const available = (viewport.clientWidth - 40) / 0.78;
    if (bounds.width > available) {
      const columns = bounds.left < 0 ? 5 : 3;
      const gap = 38;
      const wrap = Math.floor((available - gap * (columns - 1)) / columns) - 14;
      bounds = measure(Math.max(140, Math.min(session.wrap, wrap)), gap);
    }
    for (const node of nodes) {
      node.el.toggleClass("is-left", node.side < 0);
      node.el.style.left = node.x + "px";
      node.el.style.top = (node.y - node.above) + "px";
      if (node.link) node.link.setAttribute("d", node.path);
    }
    resize(center);
  }
  const observer = new win.ResizeObserver(() => layout(true));
  observer.observe(viewport);

  function control(icon, name, factor) {
    const button = tools.createEl("button", {
      cls: "clickable-icon", attr: { type: "button", title: name, "aria-label": name },
    });
    setIcon(button, icon);
    button.addEventListener("click", () => {
      const x = (viewport.scrollLeft + Math.min(viewport.clientWidth, sheet.offsetWidth) / 2 - 20) / scale;
      const y = (viewport.scrollTop + Math.min(viewport.clientHeight, sheet.offsetHeight) / 2 - 20) / scale;
      zoom = factor ? scale * factor : "fit";
      resize();
      viewport.scrollTo(20 + x * scale - viewport.clientWidth / 2, 20 + y * scale - viewport.clientHeight / 2);
    });
  }
  control("minus", "Zoom out", 0.8);
  control("scan", "Fit mind map", null);
  control("plus", "Zoom in", 1.25);

  let drag;
  viewport.addEventListener("pointerdown", (event) => {
    if (event.button || event.pointerType !== "mouse" || event.target.closest("button")) return;
    viewport.setPointerCapture(event.pointerId);
    drag = { x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
  });
  viewport.addEventListener("pointermove", (event) => {
    if (drag) viewport.scrollTo(drag.x - event.clientX, drag.y - event.clientY);
  });
  viewport.addEventListener("lostpointercapture", () => { drag = null; });

  function draw(focusKey, center = false) {
    const split = session.layout === "two-sided";
    for (const button of layouts.children) button.setAttribute("aria-pressed", String(session.layout === button.value));
    tree.empty();
    nodes.length = 0;
    tree.toggleClass("is-two-sided", split);
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    tree.append(svg);

    function branch(data, key, depth, color, index) {
      const expandable = data.children.length > 0;
      const el = tree.createEl(expandable ? "button" : "div", { cls: "eventzoid-map-node" });
      const node = { key, el, children: [] };
      nodes.push(node);
      el.style.setProperty("--branch", color);
      el.style.setProperty("--line-size", depth === 0 ? "4px" : depth === 1 ? "2.5px" : "1.7px");
      if (!depth) {
        el.addClass("is-root");
        el.toggleClass("has-left", split && data.children.length > 1);
      } else {
        node.link = doc.createElementNS(svg.namespaceURI, "path");
        node.link.setAttribute("stroke", color);
        node.link.setAttribute("stroke-width", depth === 1 ? "2.5" : "1.7");
        svg.append(node.link);
      }
      const name = el.createSpan({ cls: "eventzoid-map-label" });
      if (data.checked !== undefined) {
        setIcon(name.createSpan({ attr: { "aria-label": data.checked ? "Done" : "Open" } }),
          data.checked ? "square-check" : "square");
        if (data.checked) name.addClass("is-done");
      }
      name.createSpan({ text: data.text });
      node.bar = el.createSpan({ cls: "eventzoid-map-line" });
      if (data.body) el.createSpan({ cls: "eventzoid-map-body", text: data.body });
      if (!expandable) return node;

      const folded = session.folded.has(key);
      el.type = "button";
      el.setAttribute("aria-expanded", String(!folded));
      el.addEventListener("click", () => {
        if (folded) session.folded.delete(key);
        else session.folded.add(key);
        draw(key);
      });
      if (folded) return node;

      // Preserve folds when a sibling is inserted or a description changes.
      const counts = new Map();
      data.children.forEach((child, i) => {
        const occurrence = (counts.get(child.text) ?? 0) + 1;
        counts.set(child.text, occurrence);
        const hue = !depth ? branches[i % branches.length] : split ? color : leaves[index % leaves.length][i % 3];
        node.children.push(branch(child, key + JSON.stringify([child.text, occurrence]), depth + 1, hue, i));
      });
      return node;
    }

    root = previous.root ? branch(previous.root, "", 0, split ? "#acb8ed" : "#ed6966", 0) : null;
    hint.hidden = !!root;
    viewport.hidden = tools.hidden = !root;
    layout(center);
    if (focusKey !== undefined) nodes.find(n => n.key === focusKey)?.el.focus({ preventScroll: true });
  }

  return {
    render(markdown, title) {
      if (previous?.markdown === markdown && previous.title === title) return layout();
      previous = { markdown, title, root: outline(markdown, title) };
      draw(undefined, !root);
    },
    schedule(read) {
      win.clearTimeout(timer);
      timer = win.setTimeout(() => this.render(...read()), 200);
    },
    destroy() {
      win.clearTimeout(timer);
      observer.disconnect();
      panel.empty();
    },
  };
}

module.exports = { outline, mount, createSession, arrange };

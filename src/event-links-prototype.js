// SPDX-License-Identifier: MPL-2.0
const { Menu } = require("obsidian");

function cardCorners(card, left, top) {
  const rect = card.getBoundingClientRect();
  const insetX = Math.min(6, rect.width / 2);
  const insetY = Math.min(5, rect.height / 2);
  const xLeft = rect.left - left + insetX;
  const xRight = rect.right - left - insetX;
  const yTop = rect.top - top + insetY;
  const yBottom = rect.bottom - top - insetY;
  // Prefer the bottom edge when equally close corners would otherwise tie.
  return [{ x: xRight, y: yBottom }, { x: xLeft, y: yBottom }, { x: xRight, y: yTop }, { x: xLeft, y: yTop }];
}

function closestCorners(from, to, left, top) {
  const toCorners = cardCorners(to, left, top);
  let distance = Infinity;
  let pair;
  for (const a of cardCorners(from, left, top)) {
    for (const b of toCorners) {
      const squared = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      if (squared >= distance) continue;
      distance = squared;
      pair = [a, b];
    }
  }
  return pair;
}

// Week-view experiment for tying visible event cards together with loose string.
class EventLinksPrototype {
  constructor(root, body) {
    this.body = body;
    this.links = [];
    this.cards = new Map();
    this.endpoints = new WeakMap();
    this.ropes = [];
    this.hoveredLink = null;
    this.canvas = body.createEl("canvas", {
      cls: "eventzoid-link-canvas", attr: { "aria-hidden": "true", hidden: "" },
    });
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || (!this.drag && !this.keyboardStart) || event.defaultPrevented) return;
      event.preventDefault();
      this.clearKeyboardStart();
      this.endDrag();
      this.draw();
    }, { signal });
    body.addEventListener("pointermove", (event) => {
      if (!this.drag) this.hover(this.linkAt(event));
      else if (this.drag.id === event.pointerId) this.moveDrag(event);
    }, { signal });
    body.addEventListener("pointerup", (event) => {
      if (this.drag?.id !== event.pointerId) return;
      const hit = body.ownerDocument.elementFromPoint(event.clientX, event.clientY);
      const target = this.targetFrame(hit);
      const { from } = this.endDrag();
      if (target) this.connect(from, this.endpoints.get(target));
      this.draw();
    }, { signal });
    const cancelDrag = (event) => {
      if (this.drag?.id !== event.pointerId) return;
      this.endDrag();
      this.draw();
    };
    body.addEventListener("pointercancel", cancelDrag, { signal });
    body.addEventListener("lostpointercapture", cancelDrag, { signal });
    body.addEventListener("pointerleave", () => this.hover(null), { signal });
    body.addEventListener("contextmenu", (event) => {
      const link = this.linkAt(event);
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      menu.addItem((item) => item.setTitle("Delete").setIcon("trash-2").onClick(() => {
        this.links = this.links.filter((candidate) => candidate !== link);
        this.draw();
      }));
      menu.showAtMouseEvent(event);
    }, { signal });
  }

  dispose() {
    this.listeners.abort();
    this.resetCards();
  }

  resetCards() {
    this.endDrag();
    this.clearKeyboardStart();
    this.cards.clear();
  }

  addCard(event, day, card) {
    const key = event.noteKey;
    if (!key) return card;
    const face = card.querySelector(".eventzoid-event") ?? card;
    if (!this.cards.has(key)) this.cards.set(key, new Map());
    this.cards.get(key).set(day, face);
    if (event.isReschedulePreview) return card;

    let frame = card;
    if (face === card) {
      frame = card.ownerDocument.createElement("div");
      frame.className = "eventzoid-event-frame";
      card.replaceWith(frame);
      frame.append(card);
    }
    const handle = frame.createEl("button", {
      cls: "eventzoid-link-handle",
      attr: { type: "button", title: "Drag to another event", "aria-label": `Connect ${event.title}`, "aria-pressed": "false" },
    });
    const endpoint = { key, day };
    this.endpoints.set(frame, endpoint);
    handle.addEventListener("pointerdown", (pointer) => this.startDrag(pointer, handle, endpoint));
    handle.addEventListener("click", (click) => {
      if (click.detail === 0) this.pickWithKeyboard(handle, endpoint);
    });
    return frame;
  }

  connect(from, to) {
    if (from.key === to.key) return;
    const index = this.links.findIndex(([a, b]) =>
      (a.key === from.key && b.key === to.key) || (a.key === to.key && b.key === from.key));
    if (index < 0) this.links.push([from, to]);
    else this.links[index] = [from, to];
  }

  pickWithKeyboard(handle, endpoint) {
    if (this.drag) return;
    const first = this.keyboardStart;
    if (first) {
      this.clearKeyboardStart();
      this.connect(first.endpoint, endpoint);
      this.draw();
      return;
    }
    this.keyboardStart = { handle, endpoint };
    handle.setAttribute("aria-pressed", "true");
  }

  clearKeyboardStart() {
    this.keyboardStart?.handle.setAttribute("aria-pressed", "false");
    this.keyboardStart = null;
  }

  startDrag(pointer, handle, from) {
    if (this.drag || pointer.button !== 0 || !pointer.isPrimary) return;
    pointer.preventDefault();
    this.clearKeyboardStart();
    this.hoveredLink = null;
    this.drag = { id: pointer.pointerId, handle, from, target: null, point: null };
    this.body.classList.add("is-connecting-events");
    handle.classList.add("is-connecting");
    handle.setPointerCapture(pointer.pointerId);
    this.draw();
  }

  targetFrame(element) {
    const frame = element?.closest(".eventzoid-event-frame");
    const endpoint = this.endpoints.get(frame);
    return endpoint && endpoint.key !== this.drag.from.key ? frame : null;
  }

  moveDrag(pointer) {
    const hit = this.body.ownerDocument.elementFromPoint(pointer.clientX, pointer.clientY);
    const target = this.targetFrame(hit);
    const drag = this.drag;
    if (drag.target !== target) {
      drag.target?.classList.remove("is-link-drop-target");
      drag.target = target;
      target?.classList.add("is-link-drop-target");
    }
    drag.point = { x: pointer.clientX, y: pointer.clientY };
    this.paint();
  }

  endDrag() {
    const drag = this.drag;
    if (!drag) return null;
    this.drag = null;
    this.body.classList.remove("is-connecting-events");
    drag.handle.classList.remove("is-connecting");
    drag.target?.classList.remove("is-link-drop-target");
    if (drag.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id);
    return drag;
  }

  cardFor({ key, day }) {
    const segments = this.cards.get(key);
    return segments?.get(day) ?? segments?.values().next().value;
  }

  linkAt(event) {
    if (!this.ropes.length) return null;
    const { left, top } = this.canvas.getBoundingClientRect();
    const ctx = this.canvas.getContext("2d");
    ctx.save();
    ctx.lineWidth = 12;
    ctx.lineCap = "round";
    const rope = this.ropes.findLast(({ path }) => ctx.isPointInStroke(path, event.clientX - left, event.clientY - top));
    ctx.restore();
    return rope?.link ?? null;
  }

  hover(link) {
    if (link === this.hoveredLink) return;
    this.hoveredLink = link;
    this.paint();
  }

  cordPath(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const sag = Math.min(90, 15 + Math.abs(dx) * 0.13 + Math.abs(dy) * 0.14);
    // Give nearly vertical strings a little sideways slack as well.
    const bow = Math.max(0, 24 - Math.abs(dx) / 2);
    const { Path2D } = this.canvas.ownerDocument.defaultView;
    const path = new Path2D();
    path.moveTo(a.x, a.y);
    path.bezierCurveTo(a.x + dx / 5 + bow, a.y + sag, b.x - dx / 5 + bow, b.y + sag, b.x, b.y);
    return path;
  }

  draw() {
    const visible = this.links.flatMap((link) => {
      const [from, to] = link.map((endpoint) => this.cardFor(endpoint));
      return from && to ? [{ link, from, to }] : [];
    });
    this.canvas.hidden = !visible.length && !this.drag;
    this.ropes = [];
    if (!visible.some(({ link }) => link === this.hoveredLink)) this.hoveredLink = null;
    if (this.canvas.hidden) return;

    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const win = this.canvas.ownerDocument.defaultView;
    this.scale = win.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * this.scale);
    this.canvas.height = Math.round(height * this.scale);
    const pins = new Map();
    const pin = (card, { x, y }) => {
      const key = `${x},${y}`;
      if (!pins.has(key)) pins.set(key, { x, y, color: win.getComputedStyle(card).borderInlineStartColor });
    };
    for (const { link, from, to } of visible) {
      const [a, b] = closestCorners(from, to, left, top);
      pin(from, a);
      pin(to, b);
      this.ropes.push({ link, path: this.cordPath(a, b) });
    }
    this.pins = pins;
    this.paint();
  }

  paint() {
    if (this.canvas.hidden) return;
    const ctx = this.canvas.getContext("2d");
    const win = this.canvas.ownerDocument.defaultView;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.save();
    ctx.scale(this.scale, this.scale);
    ctx.strokeStyle = win.getComputedStyle(this.canvas).getPropertyValue("--eventzoid-cord").trim();
    ctx.lineCap = "round";
    for (const { link, path } of this.ropes) {
      ctx.lineWidth = link === this.hoveredLink ? 4 : 2;
      ctx.stroke(path);
    }
    const drag = this.drag;
    const previewPins = [];
    if (drag?.point) {
      const { left, top } = this.canvas.getBoundingClientRect();
      const target = this.endpoints.get(drag.target);
      const from = this.cardFor(drag.from);
      const to = target && this.cardFor(target);
      const hook = drag.handle.getBoundingClientRect();
      const [origin, end] = to ? closestCorners(from, to, left, top) : [
        { x: hook.left + hook.width / 2 - left, y: hook.top + hook.height / 2 - top },
        { x: drag.point.x - left, y: drag.point.y - top },
      ];
      if (to) {
        previewPins.push({ ...origin, color: win.getComputedStyle(from).borderInlineStartColor },
          { ...end, color: win.getComputedStyle(to).borderInlineStartColor });
      }
      ctx.globalAlpha = target ? 1 : 0.65;
      ctx.lineWidth = 2;
      ctx.stroke(this.cordPath(origin, end));
      ctx.globalAlpha = 1;
    }
    const radius = 3.5;
    for (const { x, y, color } of [...this.pins.values(), ...previewPins]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

module.exports = { EventLinksPrototype };

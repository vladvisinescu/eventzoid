// SPDX-License-Identifier: MPL-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { outline, arrange, createSession } from "../src/memo-map.js";

test("empty, properties-only and paragraph-only memos show the writing hint", () => {
  for (const text of ["", "A paragraph", "---\neventzoid-date: 2026-12-18\ntags:\n  - dev\n---\n", "---\ntags:\n - incomplete"]) {
    assert.equal(outline(text, "Memo"), null);
  }
});

test("a single H1 becomes the root, and headings reset list nesting", () => {
  const root = outline("# Session\n## Samples\n- Metro\n  - [x] Chime\n  - [ ] Doors\n### Mix\n- Gain\n## Export\n1. Render", "Memo");
  assert.equal(root.text, "Session");
  assert.deepEqual(root.children.map(n => n.text), ["Samples", "Export"]);
  const [metro, mix] = root.children[0].children;
  assert.deepEqual(metro.children.map(n => [n.text, n.checked]), [["Chime", true], ["Doors", false]]);
  assert.equal(mix.children[0].text, "Gain");
  assert.equal(root.children[1].children[0].text, "Render");
});

test("lists and multiple H1s keep the memo title and all top-level branches", () => {
  for (const text of ["# One\n# Two", "- One\n# Two", "## One\n## Two", "1. One\n2) Two"]) {
    const root = outline(text, "Plan");
    assert.equal(root.text, "Plan");
    assert.deepEqual(root.children.map(n => n.text), ["One", "Two"]);
  }
});

test("mixed list indentation and outdents follow the nearest parent", () => {
  const root = outline("- Plan\n\t+ [X] Record\n\t\t* Edit\n    - Publish\n- Review", "Demo");
  const [plan, review] = root.children;
  assert.equal(review.text, "Review");
  assert.deepEqual(plan.children.map(n => n.text), ["Record", "Publish"]);
  assert.equal(plan.children[0].checked, true);
  assert.equal(plan.children[0].children[0].text, "Edit");
});

test("old settings, comments and fenced code are excluded from branches", () => {
  const root = outline(["---", "markmap:", "  layout: two-sided", "tags:", "  - music", "---",
    "- Plan <!-- markmap: fold -->", "````md", "# Code", "```", "- Example", "````", "~~~", "# More", "~~~", "- Ship"].join("\r\n"), "Demo");
  assert.deepEqual(root.children.map(n => n.text), ["Plan", "Ship"]);
});

test("link and image labels stay plain text without loading external content", () => {
  const root = outline("# ![Cover](https://example.org/a.png)\n- **[[Notes|Session]]**\n- [Photo](https://example.org/b.png)\n- ![[Demo.png]]", "Demo");
  assert.equal(root.text, "Cover");
  assert.deepEqual(root.children.map(n => n.text), ["Session", "Photo", "Demo.png"]);
  assert.doesNotMatch(JSON.stringify(root), /example\.org/);
});

test("a single parent bullet becomes the map root and descriptions stay on their nodes", () => {
  const root = outline("- note 1\n  - note 2 -- text to display below title\n  - note 3", "Memo");
  assert.equal(root.text, "note 1");
  assert.deepEqual(root.children[0], { text: "note 2", body: "text to display below title", children: [] });
  assert.equal(root.children[1].body, undefined);
});

test("headings and tasks split only on the first standalone separator outside inline code and links", () => {
  const root = outline("# **Plan** -- Today -- tomorrow\n## [[Field -- guide|Trip]] -- _Notes_\n- [X] `git -- foo` -- ![Map](https://example.org/map.png)\n- git --help\n- A--B\n- Stop --- here", "Memo");
  assert.equal(root.text, "Plan");
  assert.equal(root.body, "Today -- tomorrow");
  const section = root.children[0];
  assert.equal(section.text, "Trip");
  assert.equal(section.body, "_Notes_");
  const [task, ...rest] = section.children;
  assert.deepEqual(task, { text: "git -- foo", checked: true, body: "Map", children: [] });
  assert.deepEqual(rest.map(n => n.text), ["git --help", "A--B", "Stop --- here"]);
  assert.ok(rest.every(n => !n.body));
});

test("each memo gets its own Classic layout, 340px wrapping and fold state", () => {
  const first = createSession();
  first.layout = "two-sided";
  first.wrap = 160;
  first.folded.add("Keys");
  assert.deepEqual(createSession(), { layout: "classic", wrap: 340, folded: new Set() });
});

test("the two layouts keep wrapped descriptions apart and connect on the underline", () => {
  const node = (below, children = []) => ({ above: 24, below, width: 120, children });
  const a = node(155, [node(15), node(60)]), b = node(14), c = node(40, [node(90)]);
  const root = node(8, [a, b, c]);
  for (const twoSided of [false, true]) {
    const bounds = arrange(root, twoSided);
    assert.deepEqual(root.children.map(n => n.side), twoSided ? [-1, 1, -1] : [1, 1, 1]);
    assert.equal(a.children[0].side, a.side);
    assert.ok(a.y + a.below < c.y - c.above);
    if (!twoSided) assert.ok(a.y + a.below < b.y - b.above);
    assert.ok(b.path.startsWith("M120 " + root.y + " C"));
    for (const n of [root, a, b, c, ...a.children, ...c.children]) {
      assert.ok(n.x >= bounds.left && n.x + n.width <= bounds.left + bounds.width);
      assert.ok(n.y - n.above >= 0 && n.y + n.below <= bounds.height);
    }
  }
});

// SPDX-License-Identifier: MPL-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { outline, previewOptions } from "../src/memo-map.mjs";

test("empty memos with EventZoid properties show the writing hint", () => {
  assert.equal(outline('---\neventzoid-date: "2026-12-18"\ntype: Memo\n---\n\n', "Untitled memo"), null);
});

test("memo headings, nested bullets and tasks form branches", () => {
  const { root } = outline("# Session\n## Samples\n- Metro\n  - [x] Chime\n  - [ ] Doors", "Untitled");
  assert.equal(root.content[0].value, "Session");
  const samples = root.children[0];
  assert.equal(samples.content[0].value, "Samples");
  assert.deepEqual(samples.children[0].children.map(node => node.data.checked), [true, false]);
});

test("lists use the memo filename, preserve fold instructions and omit properties", () => {
  const { root, settings } = outline("---\nmarkmap:\n  layout: two-sided\n---\n- Plan <!-- markmap: fold -->\n  - Record", "Demo");
  assert.equal(root.content[0].value, "Demo");
  assert.equal(root.children.length, 1);
  assert.equal(root.children[0].data.fold, true);
  assert.equal(settings.layout, "two-sided");
});

test("images in both labels and note popovers stay local as alt text", () => {
  const { root } = outline("# ![Cover](https://example.org/a.png)\n\n![Photo](https://example.org/b.png)", "Demo");
  assert.equal(root.content[0].value, "Cover");
  assert.equal(root.notes[0].block.children[0].value, "Photo");
  assert.doesNotMatch(JSON.stringify(root), /example\.org/);
});

test("theme and layout overrides resolve independently without modifying YAML settings", () => {
  const settings = Object.freeze({ theme: "minimal", layout: "org-chart", foldLevel: 2 });
  for (const theme of ["classic", "cards", "minimal"]) {
    for (const layout of ["tree", "two-sided", "org-chart"]) {
      const options = previewOptions(settings, { theme, layout }, "dark");
      assert.equal(options.theme?.name ?? "classic", theme);
      assert.equal(options.layout.name, layout);
      assert.equal(options.foldLevel, 2);
    }
  }
  assert.equal(previewOptions(settings, { layout: "tree" }, "light").theme.name, "minimal");
  assert.equal(previewOptions(settings, { theme: "cards" }, "light").layout.name, "org-chart");
});

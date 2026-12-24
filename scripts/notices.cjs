// SPDX-License-Identifier: MPL-2.0
const fs = require("node:fs");
const path = require("node:path");

// Include only packages that actually contributed code to the browser bundles.
// Obsidian installs three files, so the notices travel inside main.js.
module.exports = function notices(outputs) {
  const roots = new Set();
  for (const { metafile } of outputs) {
    for (const output of Object.values(metafile.outputs)) {
      for (const file of Object.keys(output.inputs)) {
        const dir = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
        if (dir) roots.add(path.resolve(__dirname, "..", dir));
      }
    }
  }
  const packages = [];
  for (const dir of roots) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const id = pkg.name + "@" + pkg.version;
    const files = fs.readdirSync(dir).filter(name => /^(license|licence|notice)(\.(md|txt))?$/i.test(name));
    // format publishes MIT metadata and copyright headers but no LICENSE file.
    if (id === "format@0.2.2") files.push(path.resolve(__dirname, "licenses/format-0.2.2.txt"));
    if (!files.length) throw new Error("Missing third-party license for " + id);
    const text = files.sort().map(file => fs.readFileSync(path.resolve(dir, file), "utf8").trim()).join("\n");
    packages.push(id + "\n" + text);
  }
  return "/*! Third-party notices\n\n" + packages.sort().join("\n\n").replaceAll("*/", "* /") + "\n*/";
};

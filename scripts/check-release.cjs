// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const manifest = require("../manifest.json");
const pkg = require("../package.json");

const root = path.join(__dirname, "..");
const target = path.join(root, "dist", "eventzoid");
const read = file => fs.readFileSync(path.join(target, file), "utf8");
const { version } = manifest;
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
assert.equal(pkg.version, version, "package.json must match manifest.json");
if (process.argv[2]) assert.equal(process.argv[2], version, "Tag must match manifest.json");
assert.equal(manifest.id, "eventzoid");
assert.equal(manifest.isDesktopOnly, false);
assert.equal(pkg.license, "MPL-2.0");
assert.match(fs.readFileSync(path.join(root, "LICENSE"), "utf8"), /^Mozilla Public License Version 2\.0/);
assert.deepEqual(fs.readdirSync(target).sort(), ["main.js", "manifest.json", "styles.css"]);
for (const file of ["manifest.json", "styles.css"]) {
  assert.equal(read(file), fs.readFileSync(path.join(root, file), "utf8"), "Stale " + file);
}
const bundle = read("main.js");
assert.ok(bundle === require("./build.cjs"), "Stale main.js. Run pnpm build again.");
assert.ok(bundle.includes("https://github.com/vladvisinescu/eventzoid/tree/" + version));
assert.match(bundle, /Third-party notices[\s\S]*@noble\/hashes@[\s\S]*uuid@/);
assert.doesNotMatch(bundle, /@markmap\/|CodexStatus|registerCodexSessions|codex:\/\/threads|Nocilla|opentodo\.json|LlamaClient|eventzoid-assist-/);
assert.doesNotMatch(read("styles.css"), /eventzoid-(?:codex|assist)-/);

// Evaluate the packaged code, including its import guards, without a real vault.
const script = new vm.Script(bundle, { filename: "main.js" });
for (const isMobile of [false, true]) {
  const module = { exports: {} };
  const Plugin = class {};
  const obsidian = {
    Platform: { isMobile, isDesktop: !isMobile }, Plugin,
    ItemView: class {}, MarkdownView: class {}, Modal: class {},
  };
  script.runInNewContext({
    module, TextDecoder, TextEncoder, URL, crypto: globalThis.crypto,
    require(name) {
      if (name === "obsidian") return obsidian;
      assert.ok(!isMobile, "Mobile attempted to load " + name);
      if (name === "electron") return { shell: {} };
      assert.ok(["node:crypto", "node:http"].includes(name), "Unexpected import " + name);
      return require(name);
    },
  });
  assert.ok(module.exports.prototype instanceof Plugin);
}
console.log("Verified EventZoid " + version + " assets and desktop/mobile module loading.");

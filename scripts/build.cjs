const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const target = path.join(root, "dist", "eventzoid");
const read = (file) => fs.readFileSync(path.join(root, "src", file), "utf8");

function bundleModule(name) {
  return `const ${name} = (() => {\nconst module = { exports: {} };\n${read(name + ".js")}\nreturn module.exports;\n})();`;
}

fs.mkdirSync(target, { recursive: true });
fs.writeFileSync(path.join(target, "main.js"), [
  '"use strict";', bundleModule("calendar"), bundleModule("google"), bundleModule("scratch"), bundleModule("weather"),
  bundleModule("habits"), bundleModule("journal"), bundleModule("day"),
  bundleModule("assist"), read("main.js"),
].join("\n\n"));
for (const file of ["manifest.json", "styles.css"]) {
  fs.copyFileSync(path.join(root, file), path.join(target, file));
}
console.log("Built dist/eventzoid");

const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");

const root = path.join(__dirname, "..");
const target = path.join(root, "dist", "eventzoid");
const read = (file) => fs.readFileSync(path.join(root, "src", file), "utf8");

function bundleModule(name, binding = name) {
  return `const ${binding} = (() => {\nconst module = { exports: {} };\n${read(name + ".js")}\nreturn module.exports;\n})();`;
}

// Keep the preview in the normal three-file package, initialized on first use.
const mapBundle = buildSync({
  entryPoints: [path.join(root, "src/memo-map.mjs")],
  bundle: true, minify: true, write: false, format: "iife", globalName: "memoMap",
}).outputFiles[0].text;

fs.mkdirSync(target, { recursive: true });
fs.writeFileSync(path.join(target, "main.js"), [
  '"use strict";', `let mapModule; function getMemoMap() {
    if (mapModule) return mapModule;
    ${mapBundle}
    return mapModule = memoMap;
  }`,
  bundleModule("calendar"), bundleModule("google"), bundleModule("weather"),
  bundleModule("habits"), bundleModule("pickers"), bundleModule("dialogs"), bundleModule("scratch"), bundleModule("hours"), bundleModule("journal"),
  bundleModule("task-options", "taskOptions"), bundleModule("task-composer", "taskComposer"), bundleModule("task-list", "taskList"), bundleModule("day"), bundleModule("inbox"),
  bundleModule("note-tasks", "noteTasks"), bundleModule("task-calendars", "taskCalendars"), bundleModule("workspaces"), bundleModule("projects"), bundleModule("contacts"),
  bundleModule("todoist"), bundleModule("opentodo"), bundleModule("zoho"), bundleModule("integrations"),
  bundleModule("overview"), bundleModule("brain-dump", "brainDump"), bundleModule("home"),
  bundleModule("assist"), bundleModule("event-links-prototype", "eventLinksPrototype"),
  bundleModule("codex-sessions-prototype", "codexSessionsPrototype"), read("main.js"),
].join("\n\n"));
for (const file of ["manifest.json", "styles.css"]) {
  fs.copyFileSync(path.join(root, file), path.join(target, file));
}
console.log("Built dist/eventzoid");

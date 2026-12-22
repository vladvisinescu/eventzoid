const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");

const root = path.join(__dirname, "..");
const target = path.join(root, "dist", "eventzoid");
const read = (file) => fs.readFileSync(path.join(root, "src", file), "utf8");

// Do not evaluate desktop integrations (or their Node/Electron imports) on mobile.
function desktop(name, binding = name) {
  return bundleModule(name, binding, "onMobile ? undefined : ");
}

function bundleModule(name, binding = name, guard = "") {
  return `const ${binding} = ${guard}(() => {\nconst module = { exports: {} };\n${read(name + ".js")}\nreturn module.exports;\n})();`;
}

// Keep the preview in the normal three-file package, initialized on first use.
const mapBundle = buildSync({
  entryPoints: [path.join(root, "src/memo-map.mjs")],
  bundle: true, minify: true, write: false, format: "iife", globalName: "memoMap",
}).outputFiles[0].text;

const mobileIdentifiers = buildSync({
  entryPoints: [path.join(root, "src/mobile-identifiers.mjs")],
  platform: "browser", bundle: true, minify: true, write: false, format: "iife", globalName: "mobileIdentifiers",
}).outputFiles[0].text;

const bundle = [
  '"use strict";', `let mapModule; function getMemoMap() {
    if (mapModule) return mapModule;
    ${mapBundle}
    return mapModule = memoMap;
  }`,
  `const onMobile = require("obsidian").Platform.isMobile;
  const identifiers = onMobile ? (() => {
    ${mobileIdentifiers}
    return mobileIdentifiers;
  })() : require("node:crypto");`,
  bundleModule("calendar"), desktop("google"), desktop("weather"),
  bundleModule("habits"), bundleModule("pickers"), bundleModule("dialogs"), desktop("scratch"), bundleModule("hours"), bundleModule("journal"),
  bundleModule("quick-dates", "quickDates"), bundleModule("quick-entry", "quickEntry"),
  bundleModule("task-options", "taskOptions"), bundleModule("task-composer", "taskComposer"), bundleModule("task-list", "taskList"), bundleModule("day"), bundleModule("inbox"),
  bundleModule("note-tasks", "noteTasks"), bundleModule("task-calendars", "taskCalendars"), desktop("workspaces"), desktop("projects"), desktop("contacts"),
  desktop("todoist"), desktop("opentodo"), desktop("zoho"), desktop("integrations"),
  bundleModule("overview"), desktop("brain-dump", "brainDump"), desktop("home"),
  desktop("assist"), desktop("event-links-prototype", "eventLinksPrototype"),
  desktop("codex-sessions-prototype", "codexSessionsPrototype"), read("main.js"),
].join("\n\n");
module.exports = bundle;
if (require.main === module) {
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "main.js"), bundle);
  for (const file of ["manifest.json", "styles.css"]) {
    fs.copyFileSync(path.join(root, file), path.join(target, file));
  }
  console.log("Built dist/eventzoid");
}

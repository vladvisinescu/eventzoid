// Prototype: can a live Codex sidebar save a trip to the app to check what finished?
const { ItemView, Notice, Platform, setIcon } = require("obsidian");
const { shell } = require("electron");
const { spawn } = require("node:child_process");
const { constants, promises: fs } = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");

const VIEW_TYPE = "eventzoid-codex-sessions";
const HOOK_DIRECTORY = path.join(homedir(), "Library/Application Support/Nocilla/CodexStatus");
const STATUSES = {
  needsInput: { label: "Needs input", tone: "attention", active: true },
  approvalRequested: { label: "Approval requested", tone: "attention", active: true },
  working: { label: "Working", tone: "working", active: true },
  completed: { label: "Turn finished", tone: "finished", active: false },
  interrupted: { label: "Interrupted", tone: "recent", active: false },
  failed: { label: "Failed", tone: "attention", active: false },
};
const ACTIVE_LIFETIME = 4 * 60 * 60; // Match Nocilla's cutoff for stale Working observations.
const RECENT_LIFETIME = 30 * 60;
const DETAILS_INTERVAL = 30_000;
const dateFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const idPattern = /^[a-zA-Z0-9_-]{1,120}$/;

function isLive(pid) {
  if (!Number.isInteger(pid) || pid <= 1 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function compactText(text, limit) {
  if (typeof text !== "string") return "";
  const clean = text.replace(/\s+/gu, " ").trim();
  return clean.length <= limit ? clean : clean.slice(0, limit - 1).trimEnd() + "…";
}

async function readSessions() {
  const files = await fs.readdir(HOOK_DIRECTORY);
  if (!files.includes("installed.json")) return null;
  const now = Date.now() / 1000;
  const sessions = await Promise.all(files.filter((file) => /^session-[a-zA-Z0-9_-]{1,120}\.json$/.test(file)).map(async (file) => {
    try {
      const record = JSON.parse(await fs.readFile(path.join(HOOK_DIRECTORY, file), "utf8"));
      if (typeof record?.id !== "string" || !idPattern.test(record.id) || file !== `session-${record.id}.json`) return null;
      const key = record.status === "needsApproval" ? "approvalRequested" : record.status;
      const status = Object.hasOwn(STATUSES, key) ? STATUSES[key] : null;
      if (!status || !Number.isFinite(record.updated) || record.updated <= 0 ||
          now - record.updated >= (status.active ? ACTIVE_LIFETIME : RECENT_LIFETIME) ||
          record.updated > now + 60 || !isLive(record.ownerPID)) return null;
      return {
        id: record.id,
        title: compactText(record.chatTitle, 160),
        project: typeof record.directory === "string" ? compactText(path.basename(record.directory), 80) : "",
        updated: record.updated,
        revision: `${record.turnID ?? ""}:${status.active ? "active" : key}`,
        status,
      };
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      return null;
    }
  }));
  return sessions.filter(Boolean).sort((a, b) => Number(b.status.active) - Number(a.status.active)
    || Number(b.status.tone === "attention") - Number(a.status.tone === "attention")
    || b.updated - a.updated);
}

async function findCodex() {
  const candidates = [
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    path.join(homedir(), ".local/bin/codex"),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  throw new Error("Codex CLI unavailable");
}

function latestReply(history) {
  for (const turn of history?.data ?? []) {
    const reply = (turn.items ?? []).findLast((item) => item.type === "agentMessage"
      && (item.phase === "final_answer" || (!item.phase && turn.status === "completed"))
      && typeof item.text === "string" && item.text.trim());
    if (reply) return compactText(reply.text, 220);
  }
  return "";
}

async function readDetails(ids, signal) {
  const executable = await findCodex();
  signal.throwIfAborted();
  // This helper reads persisted thread data. Live status comes from Nocilla's hooks.
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["app-server", "--listen", "stdio://"], { stdio: ["pipe", "pipe", "ignore"] });
    const pending = new Map();
    const details = new Map();
    let serial = 0;
    let buffer = "";
    let remaining = ids.length * 2;
    let finished = false;
    const send = (method, params, receive) => {
      const id = receive ? ++serial : undefined;
      if (id) pending.set(id, receive);
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    };
    const finish = (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      child.kill();
      if (error && !details.size) reject(error);
      else resolve(details);
    };
    const stop = () => finish(new Error("Codex detail read cancelled"));
    const timer = setTimeout(() => finish(new Error("Codex detail read timed out")), 7000);
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", finish);
    child.stdin.on("error", finish);
    child.on("close", () => finish(new Error("Codex app-server closed")));
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        if (newline > 4_000_000) return finish(new Error("Codex response too large"));
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let response;
        try { response = JSON.parse(line); } catch { continue; }
        const receive = pending.get(response?.id);
        if (receive) {
          pending.delete(response.id);
          receive(response.result);
          if (finished) return;
        }
      }
      if (buffer.length > 4_000_000) finish(new Error("Codex response too large"));
    });
    function collect(id, fields) {
      if (fields) details.set(id, { ...details.get(id), ...fields });
      if (--remaining === 0) finish();
    }
    send("initialize", { clientInfo: { name: "eventzoid", title: "EventZoid", version: "0.1.0" } }, (initialized) => {
      if (!initialized) return finish(new Error("Codex app-server initialization failed"));
      send("initialized", {});
      for (const threadId of ids) {
        send("thread/read", { threadId, includeTurns: false }, ({ thread } = {}) => {
          collect(threadId, thread?.id === threadId ? {
            title: compactText(thread.name, 160), model: compactText(thread.model, 80),
          } : null);
        });
        send("thread/turns/list", { threadId, limit: 3, itemsView: "summary" }, (history) => {
          collect(threadId, history ? { excerpt: latestReply(history) } : null);
        });
      }
    });
  });
}

class CodexSessionsView extends ItemView {
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Codex Sessions"; }
  getIcon() { return "activity"; }

  onOpen() {
    this.lifetime = new AbortController();
    this.details = new Map();
    this.snapshot = null;
    this.contentEl.empty();
    this.contentEl.addClass("eventzoid-codex-sessions");
    const heading = this.contentEl.createDiv("eventzoid-codex-heading");
    const headingText = heading.createDiv("eventzoid-codex-heading-text");
    headingText.createEl("h2", { text: "Codex Sessions" });
    this.summary = headingText.createDiv({ cls: "eventzoid-codex-summary", text: "Checking session activity…" });
    const refresh = heading.createEl("button", {
      cls: "clickable-icon", attr: { type: "button", "aria-label": "Refresh sessions", title: "Refresh sessions" },
    });
    setIcon(refresh, "refresh-cw");
    refresh.addEventListener("click", () => void this.refresh(true));
    this.rowList = this.contentEl.createDiv("eventzoid-codex-rows");
    this.poll = this.contentEl.ownerDocument.defaultView.setInterval(() => void this.refresh(), 3000);
    void this.refresh();
  }

  onClose() {
    this.contentEl.ownerDocument.defaultView.clearInterval(this.poll);
    this.lifetime?.abort();
    this.details?.clear();
  }

  async refresh(force = false) {
    if (this.refreshing || this.lifetime.signal.aborted) return;
    this.refreshing = true;
    const { signal } = this.lifetime;
    try {
      const sessions = await readSessions();
      if (signal.aborted) return;
      if (!sessions) return this.render([], "Set up Codex status hooks in Nocilla to see live sessions.");
      const currentIds = new Set(sessions.map(({ id }) => id));
      const now = Date.now();
      const due = sessions.filter(({ id, revision }) => {
        const cached = this.details.get(id);
        return force || cached?.revision !== revision || now - cached.time >= DETAILS_INTERVAL;
      });
      for (const id of this.details.keys()) {
        if (!currentIds.has(id)) this.details.delete(id);
      }
      this.renderSessions(sessions);
      if (due.length) {
        const updates = await readDetails(due.map(({ id }) => id), signal).catch(() => new Map());
        if (signal.aborted) return;
        for (const { id, revision } of due) {
          this.details.set(id, { ...this.details.get(id), ...updates.get(id), revision, time: Date.now() });
        }
        this.renderSessions(sessions);
      }
    } catch (error) {
      if (!signal.aborted) this.render([], error.code === "ENOENT"
        ? "Set up Codex status hooks in Nocilla to see live sessions."
        : "Could not read Nocilla’s session activity.");
    } finally {
      this.refreshing = false;
    }
  }

  renderSessions(sessions) {
    if (!sessions.length) return this.render([], "No running sessions or recent turn activity.");
    const active = sessions.filter(({ status }) => status.active).length;
    const summary = `${active} active · ${sessions.length - active} recent`;
    this.render(sessions.map(({ id, title, project, status, updated }) => {
      const details = this.details.get(id);
      return {
        id, title: details?.title || title || `Chat · ${id.slice(0, 8)}`,
        project, status, model: details?.model, excerpt: details?.excerpt,
        time: dateFormat.format(updated * 1000),
      };
    }), summary);
  }

  render(rows, summary) {
    const snapshot = JSON.stringify([rows, summary]);
    if (snapshot === this.snapshot) return;
    this.snapshot = snapshot;
    const focused = this.rowList.ownerDocument.activeElement?.dataset.sessionId;
    this.summary.setText(summary);
    this.rowList.empty();
    for (const { id, title, project, status, model, excerpt, time } of rows) {
      const row = this.rowList.createEl("article", { cls: "eventzoid-codex-row" });
      const body = row.createDiv("eventzoid-codex-row-body");
      const heading = body.createDiv("eventzoid-codex-row-heading");
      heading.createSpan({ cls: "eventzoid-codex-time", text: time, attr: { title: "Last recorded activity" } });
      heading.createEl("h3", { text: title, attr: { title } });
      const meta = body.createDiv("eventzoid-codex-meta");
      meta.createSpan({ cls: `eventzoid-codex-status is-${status.tone}`, text: status.label });
      const metadata = [project, model].filter(Boolean).join(" · ");
      if (metadata) meta.createSpan({ cls: "eventzoid-codex-project", text: metadata, attr: { title: metadata } });
      if (excerpt) body.createEl("p", {
        cls: "eventzoid-codex-reply", text: excerpt, attr: { title: excerpt, "aria-label": "Latest reply" },
      });
      const open = row.createEl("button", {
        cls: "clickable-icon eventzoid-codex-open",
        attr: {
          type: "button", title: "Open in Codex", "aria-label": `Open ${title} in Codex`, "data-session-id": id,
        },
      });
      setIcon(open, "arrow-up-right");
      open.addEventListener("click", () => {
        shell.openExternal(`codex://threads/${id}`).catch(() => new Notice("Could not open the Codex session."));
      });
      if (focused === id) open.focus({ preventScroll: true });
    }
  }
}

function registerCodexSessions(plugin) {
  if (!Platform.isMacOS) return;
  const { workspace } = plugin.app;
  plugin.registerView(VIEW_TYPE, (leaf) => new CodexSessionsView(leaf));
  plugin.register(() => workspace.detachLeavesOfType(VIEW_TYPE));
  plugin.addCommand({
    id: "codex-sessions", name: "Open Codex sessions",
    callback: async () => {
      const leaf = workspace.getLeavesOfType(VIEW_TYPE)[0] ?? workspace.getRightLeaf(false);
      if (!leaf) return;
      if (leaf.getViewState().type !== VIEW_TYPE) await leaf.setViewState({ type: VIEW_TYPE, active: true });
      await workspace.revealLeaf(leaf);
    },
  });
}

module.exports = { registerCodexSessions };

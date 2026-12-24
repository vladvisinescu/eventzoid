// SPDX-License-Identifier: MPL-2.0
const KEY = "eventzoid-todoist";
const API = "https://api.todoist.com/api/v1/";

function filterTasks({ tasks, projects }, filter, today = new Date()) {
  const inbox = projects.find(p => p.inbox_project === true || p.is_inbox_project === true);
  if (filter === "Inbox" && !inbox) throw new Error("Todoist did not return an Inbox project. Try All or refresh.");
  return tasks.filter(task => {
    if (task.checked || task.is_deleted) return false;
    switch (filter) {
      case "Inbox": return task.project_id === inbox.id;
      case "Added today": return new Date(task.added_at).toDateString() === today.toDateString();
      case "No date": return !task.due;
      default: return true;
    }
  });
}

class Todoist {
  constructor(secrets, request) {
    this.secrets = secrets;
    this.request = request;
    this.pending = new Set();
  }

  token() { return this.secrets.getSecret(KEY); }
  disconnect() { this.secrets.setSecret(KEY, ""); }

  async send(token, path, method = "GET") {
    if (!token || /\s/.test(token)) throw new Error("Enter your Todoist API token.");
    let result;
    try {
      result = await this.request({ url: API + path, method, headers: { Authorization: "Bearer " + token }, throw: false });
    } catch {
      throw new Error(method === "GET" ? "Could not reach Todoist." : "Completion unconfirmed. Refresh Todoist before retrying.");
    }
    if (result.status === 401) throw new Error("Todoist rejected the token. Reconnect in settings.");
    if (result.status === 429) throw new Error("Todoist is rate limiting requests. Try again shortly.");
    if (result.status < 200 || result.status >= 300) throw new Error("Todoist request failed (HTTP " + result.status + ").");
    if (method === "GET") {
      try { return result.json; } catch { throw new Error("Invalid Todoist response."); }
    }
  }

  async list(token, endpoint) {
    const rows = [], seen = new Set();
    let cursor;
    do {
      const params = new URLSearchParams({ limit: "100" });
      if (cursor) params.set("cursor", cursor);
      const page = await this.send(token, endpoint + "?" + params);
      if (!Array.isArray(page?.results)) throw new Error("Todoist returned an invalid list.");
      rows.push(...page.results);
      cursor = page.next_cursor;
      if (cursor && seen.has(cursor)) throw new Error("Todoist repeated a page. Refresh to try again.");
      seen.add(cursor);
    } while (cursor);
    return rows;
  }

  async load(token = this.token()) {
    const [projects, tasks] = await Promise.all([this.list(token, "projects"), this.list(token, "tasks")]);
    return { projects, tasks };
  }

  async connect(token) {
    const data = await this.load(token);
    this.secrets.setSecret(KEY, token);
    return data;
  }

  async complete(id) {
    if (!/^[\w-]+$/.test(id) || !id || this.pending.has(id)) throw new Error("Refresh Todoist to check this task.");
    this.pending.add(id);
    try { await this.send(this.token(), "tasks/" + id + "/close", "POST"); }
    finally { this.pending.delete(id); }
  }
}

module.exports = { Todoist, filterTasks };

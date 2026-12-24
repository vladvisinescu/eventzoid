// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const todoist = require("../src/todoist");
const zoho = require("../src/zoho");
const { civilDate, dateKey, addDays } = require("../src/calendar");

function storage() {
  const values = new Map();
  return { getSecret: key => values.get(key), setSecret: (key, value) => values.set(key, value) };
}
const response = json => ({ status: 200, json });
const account = { client: "test", secret: "local", region: "eu" };
const auth = { access_token: "access", refresh_token: "refresh", scope: zoho.SCOPES };
const source = { name: "Team", uid: "ab==", isdefault: true, color: "#cc4444" };
const start = civilDate("2026-12-14");
const until = addDays(start, 7);

test("Todoist opens the real Inbox including scheduled tasks and paginates without importing", async () => {
  const secrets = storage(), calls = [];
  const client = new todoist.Todoist(secrets, async opt => {
    const url = new URL(opt.url);
    assert.equal(url.origin, "https://api.todoist.com");
    assert.equal(opt.headers.Authorization, "Bearer fixture");
    assert.equal(opt.method, "GET");
    calls.push(url.pathname);
    if (url.pathname === "/api/v1/projects") return response({ results: [{ id: "in", inbox_project: true, name: "Entrada" }] });
    if (url.searchParams.get("cursor") === "c+/") return response({ results: [
      { id: "B", content: "Date", project_id: "in", due: { date: "2026-12-18" } },
      { id: "C", content: "Other", project_id: "music", added_at: start.toISOString() },
    ] });
    return response({ results: [{ id: "A", project_id: "in", content: "Notes" }], next_cursor: "c+/" });
  });
  const result = await client.connect("fixture");
  assert.deepEqual(calls, ["/api/v1/projects", "/api/v1/tasks", "/api/v1/tasks"]);
  const ids = filter => todoist.filterTasks(result, filter, start).map(task => task.id);
  assert.deepEqual(ids("Inbox"), ["A", "B"]);
  assert.deepEqual(ids("Added today"), ["C"]);
  assert.deepEqual(ids("No date"), ["A", "C"]);
  assert.deepEqual(ids("All"), ["A", "B", "C"]);
  client.disconnect();
  assert.ok(!client.token());
});

test("only explicit Todoist completion posts, once per pending task, without retries", async () => {
  const secrets = storage(), calls = [];
  secrets.setSecret("eventzoid-todoist", "fixture");
  const client = new todoist.Todoist(secrets, async opt => {
    calls.push(opt);
    return { status: 204 };
  });
  const first = client.complete("aB23");
  await assert.rejects(client.complete("aB23"), /Refresh/);
  await first;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://api.todoist.com/api/v1/tasks/aB23/close");
  await assert.rejects(client.complete("../bad"), /Refresh/);
  client.request = async () => { throw new Error("sensitive content"); };
  await assert.rejects(client.complete("item"), /unconfirmed/);
});

test("Todoist handles bad tokens and repeated cursors without replacing a working token", async () => {
  const secrets = storage();
  secrets.setSecret("eventzoid-todoist", "old");
  const client = new todoist.Todoist(secrets, async () => ({ status: 401 }));
  await assert.rejects(client.connect("new"), /rejected/);
  client.request = async () => response({ results: [], next_cursor: "loop" });
  await assert.rejects(client.load(), /repeated/);
  assert.equal(client.token(), "old");
});

test("Zoho uses only read endpoints and selected calendars, with instance expansion and local date ranges", async () => {
  const secrets = storage(), calls = [];
  const client = new zoho.Zoho(secrets, async opt => {
    calls.push(opt);
    const url = new URL(opt.url);
    if (url.hostname === "accounts.zoho.eu") {
      assert.equal(opt.method, "POST");
      assert.equal(new URLSearchParams(opt.body).get("code"), "grant");
      return response(auth);
    }
    assert.equal(opt.method, "GET");
    assert.equal(url.hostname, "calendar.zoho.eu");
    assert.equal(opt.headers.Authorization, "Zoho-oauthtoken access");
    if (url.pathname === "/api/v1/calendars") {
      assert.equal(url.searchParams.get("category"), "all");
      return response({ calendars: [source, { uid: "skip" }] });
    }
    assert.equal(url.pathname, "/api/v1/calendars/ab%3D%3D/events");
    assert.deepEqual(JSON.parse(url.searchParams.get("range")), { start: "20261214", end: "20261220" });
    assert.equal(url.searchParams.get("byinstance"), "true");
    return response({ events: [15,16].map(day => ({ uid: "repeat",
      dateandtime: { start: "202612" + day + "T090000+0530", end: "202612" + day + "T100000+0530" } })) });
  });
  await client.connect(account, "grant");
  assert.deepEqual(client.account().selected, [source.uid]);
  assert.ok(!JSON.stringify(client.account()).includes("grant"));
  const events = await client.events(start, until);
  assert.equal(events.length, 2);
  assert.notEqual(events[0].key, events[1].key);
  assert.equal(events[0].startMs, Date.parse("2026-12-15T03:30Z"));
  assert.equal(events[0].source, "zoho");
  await assert.rejects(client.events(start, addDays(start, 32)), /31/);
  client.select([]);
  assert.deepEqual(await client.events(start, until), []);
  client.disconnect();
  assert.equal(client.account(), null);
  assert.equal(calls.length, 4);
});

test("Zoho display colors persist by ID across refresh and reset to the current provider color", async () => {
  const secrets = storage();
  const team = { ...source };
  const other = { uid: "other", name: source.name, color: "#117733" };
  const request = async opt => {
    if (opt.method === "POST") return response(auth);
    assert.equal(opt.method, "GET");
    if (opt.url.includes("/events?")) return response({ events: [
      { uid: "day", start: "20261214", end: "20261214" },
      { uid: "timed", start: "20261214T120000", end: "20261214T130000" },
    ] });
    return response({ calendars: [team, other] });
  };
  const client = new zoho.Zoho(secrets, request);
  await client.connect(account, "grant");
  const ids = [team.uid, other.uid];
  client.select(ids, { [team.uid]: "#8977ee", [other.uid]: "bad color" });
  client.select([other.uid]);
  client.select(ids);
  team.name = "Renamed";
  team.color = "#009999";
  const reloaded = new zoho.Zoho(secrets, request);
  const events = await reloaded.events(start, until);
  assert.deepEqual(events.map(e => e.color), ["#8977ee", "#8977ee", other.color, other.color]);
  assert.equal((await reloaded.list())[0].originalColor, team.color);
  assert.deepEqual(reloaded.account().colors, { [team.uid]: "#8977ee" });
  reloaded.select(ids, {});
  assert.equal((await reloaded.events(start, until))[0].color, team.color);
  assert.equal(reloaded.account().refresh, auth.refresh_token);
});

test("Zoho keeps all-day dates local, supports a midnight end and skips invalid events", () => {
  const record = { uid: "day", isallday: true, start: "20260329", end: "20260329" };
  const event = zoho.normalizeEvent(record, source);
  assert.equal(event.start, "2026-03-29");
  assert.equal(dateKey(new Date(event.endMs)), "2026-03-30");
  assert.equal(zoho.normalizeEvent({ ...record, end: "20260330T000000" }, source).end, event.end);
  assert.equal(zoho.normalizeEvent({ ...record, end: "20260331" }, source).end, "2026-03-31");
  assert.equal(zoho.normalizeEvent({ ...record, start: "bad" }, source), null);
  assert.equal(zoho.normalizeEvent({ ...record, status: "cancelled" }, source), null);
});

test("Zoho rejects write scopes and untrusted regions, and shares concurrent token renewals", async () => {
  const secrets = storage();
  const client = new zoho.Zoho(secrets, async () => response({ ...auth, scope: "ZohoCalendar.event.ALL" }));
  await assert.rejects(client.connect(account, "code"), /only/);
  await assert.rejects(client.connect({ ...account, region: "evil.invalid" }, "code"), /data centre/);
  assert.equal(client.account(), null);
  let renewals = 0;
  client.request = async opt => {
    if (opt.method === "GET") return response({ calendars: [] });
    assert.equal(new URLSearchParams(opt.body).get("grant_type"), "refresh_token");
    renewals++;
    return response(auth);
  };
  secrets.setSecret("eventzoid-zoho", JSON.stringify({ ...account, refresh: "refresh" }));
  await Promise.all([client.list(), client.list()]);
  assert.equal(renewals, 1);
});

test("late Zoho responses cannot repopulate a view after disconnect", async () => {
  const mod = { exports: {} };
  const mock = { ItemView: class {}, Modal: class {} };
  new Function("require", "module", "google", "todoist", "zoho", fs.readFileSync(path.join(__dirname, "../src/integrations.js"), "utf8"))(
    () => mock, mod, {}, todoist, zoho);
  let resolve;
  const provider = { account: () => account, events: () => new Promise(done => { resolve = done; }) };
  const view = { plugin: { zoho: provider } };
  const pending = mod.exports.loadZoho(view, start, until, () => assert.fail());
  provider.account = () => null;
  await mod.exports.loadZoho(view, start, until, () => {});
  resolve([{ title: "stale" }]);
  await pending;
  assert.deepEqual(view.zohoEvents, []);
});

test("one unavailable Zoho calendar does not hide events on accessible calendars", async () => {
  const secrets = storage();
  secrets.setSecret("eventzoid-zoho", JSON.stringify({ ...account, refresh: "refresh", selected: ["open", "closed"] }));
  const client = new zoho.Zoho(secrets, async opt => {
    if (opt.method === "POST") return response(auth);
    if (opt.url.includes("/closed/")) return { status: 403 };
    if (opt.url.includes("/open/")) return response({ events: [{ uid: "day", start: "20261214", end: "20261214" }] });
    return response({ calendars: [{ uid: "open", name: "Team" }, { uid: "closed", name: "Restricted" }] });
  });
  const errors = [];
  const events = await client.events(start, until, failed => errors.push(...failed));
  assert.deepEqual(errors, ["Restricted"]);
  assert.deepEqual(events.map(event => event.eventId), ["day"]);
});

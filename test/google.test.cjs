// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const test = require("node:test");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/google.js"), "utf8");

test("Google login validates the callback and reads only opted-in calendars", async () => {
  const values = new Map();
  const secrets = {
    getSecret: (key) => values.get(key),
    setSecret: (key, value) => values.set(key, value),
  };
  let callback;
  let authorize;
  const requests = [];
  let eventPosts = 0;
  let declineWrite = false;
  let candidateAccount = "original@example.invalid";
  const allowedScopes = ["calendar.calendarlist.readonly", "calendar.events.readonly"];
  const module = { exports: {} };

  // Run the real adapter with an in-process Google and loopback substitute.
  function mockRequire(name) {
    if (name === "node:http") return {
      createServer(_settings, handle) {
        callback = handle;
        return {
          once() {},
          close() {},
          address: () => ({ port: 43210 }),
          listen(port, host, listening) {
            assert.equal(port, 0);
            assert.equal(host, "127.0.0.1");
            listening();
          },
        };
      },
    };
    if (name === "electron") return {
      shell: { async openExternal(url) { authorize = new URL(url); } },
    };
    if (name === "obsidian") return {
      async requestUrl(options) {
        requests.push(options);
        const url = new URL(options.url);
        if (url.hostname === "oauth2.googleapis.com") {
          const body = new URLSearchParams(options.body);
          assert.equal(body.get("code"), "example-authorization-code");
          assert.equal(body.get("redirect_uri"), authorize.searchParams.get("redirect_uri"));
          assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"),
            authorize.searchParams.get("code_challenge"));
          const scope = declineWrite ? allowedScopes.map((name) => "https://www.googleapis.com/auth/" + name).join(" ")
            : authorize.searchParams.get("scope");
          const accessToken = scope.endsWith("/calendar.events") ? "mock-write" : "mock-access";
          return { status: 200, json: { access_token: accessToken, refresh_token: "mock-refresh-" + accessToken, expires_in: 3600, scope } };
        }
        if (url.pathname.endsWith("/calendarList/primary")) {
          const id = options.headers.Authorization === "Bearer mock-write" ? candidateAccount : "original@example.invalid";
          return { status: 200, json: { id } };
        }
        assert.ok(["Bearer mock-access", "Bearer mock-write"].includes(options.headers.Authorization));
        if (options.method === "POST") {
          assert.equal(url.pathname, "/calendar/v3/calendars/shared%40example.invalid/events");
          assert.equal(options.contentType, "application/json");
          const event = JSON.parse(options.body);
          assert.equal(event.id, "abc123456");
          assert.deepEqual(event.recurrence, ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"]);
          return ++eventPosts === 1 ? { status: 200, json: event } : { status: 409, json: {} };
        }
        assert.ok(!options.method || options.method === "GET");
        if (url.pathname.endsWith("/events/abc123456")) return { status: 200, json: { id: "abc123456" } };
        if (url.pathname.endsWith("/calendarList")) {
          if (url.searchParams.has("pageToken")) return {
            status: 200, json: { items: [{ id: "secondary", selected: true }] },
          };
          return {
            status: 200, json: { items: [{ id: "primary", primary: true }, { id: "hidden" }], nextPageToken: "second" },
          };
        }
        assert.ok(url.pathname.endsWith("/events"));
        assert.equal(url.searchParams.get("singleEvents"), "true");
        return { status: 200, json: { items: [{ id: url.pathname.split("/")[4] }] } };
      },
    };
    return require(name);
  }
  new Function("require", "module", source)(mockRequire, module);
  const { GoogleCalendar, googleCalendarVisible, parseGoogleClient } = module.exports;
  assert.throws(() => parseGoogleClient('{"web":{"client_id":"test"}}'), /Desktop app/);
  const client = parseGoogleClient('{"installed":{"client_id":"eventzoid-test.apps.googleusercontent.com"}}');
  const google = new GoogleCalendar(secrets);
  const login = google.signIn(client);
  assert.equal(authorize.hostname, "accounts.google.com");
  assert.deepEqual(authorize.searchParams.get("scope").split(" "), allowedScopes.map((name) =>
    "https://www.googleapis.com/auth/" + name));
  const respond = (query) => {
    let code = 200;
    const res = {
      setHeader() {},
      writeHead(status) { code = status; return this; },
      end() {},
    };
    callback({ method: "GET", url: "/?" + new URLSearchParams(query) }, res);
    return code;
  };
  assert.equal(respond({ state: "wrong", code: "ignored" }), 400);
  assert.equal(requests.length, 0);
  assert.equal(respond({ state: authorize.searchParams.get("state"), code: "example-authorization-code" }), 200);
  await login;
  assert.equal(google.connected(), true);

  const first = new Date("2026-12-07T00:00:00+01:00");
  const end = new Date("2026-12-14T00:00:00+01:00");
  const allCalendars = await google.listCalendars();
  assert.deepEqual(allCalendars.map((entry) => entry.id), ["primary", "hidden", "secondary"]);
  const calendars = await google.weekEvents(first, end, allCalendars.filter((entry) => googleCalendarVisible(entry, {})));
  assert.deepEqual(calendars.map((entry) => entry.source.id), ["primary", "secondary"]);
  assert.equal(requests.filter((entry) => entry.method === "POST").length, 1);
  assert.ok(!requests.some((entry) => entry.url.includes("/hidden/events")));
  const before = requests.length;
  const choices = { primary: false, secondary: false, hidden: true };
  const visible = await google.weekEvents(first, end, allCalendars.filter((entry) => googleCalendarVisible(entry, choices)));
  assert.deepEqual(visible.map((entry) => entry.source.id), ["hidden"]);
  assert.equal(requests.length, before + 1);
  assert.deepEqual(await google.weekEvents(first, end, []), []);
  assert.equal(requests.length, before + 1);
  const draft = { id: "abc123456", recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"] };
  await assert.rejects(google.createEvent("shared@example.invalid", draft), /Enable Google event creation/);
  const waitForChooser = async (previous) => {
    for (let attempt = 0; attempt < 10 && authorize === previous; attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.notEqual(authorize, previous);
  };
  declineWrite = true;
  let previous = authorize;
  const denied = assert.rejects(google.enableEventCreation(), /did not grant permission/);
  await waitForChooser(previous);
  assert.equal(respond({ state: authorize.searchParams.get("state"), code: "example-authorization-code" }), 200);
  await denied;
  assert.equal(google.connected(), true);
  assert.equal(google.canCreateEvents(), false);
  declineWrite = false;
  candidateAccount = "another@example.invalid";
  const originalCredentials = [...values.values()];
  previous = authorize;
  const wrongAccount = assert.rejects(google.enableEventCreation(), /same Google account/);
  await waitForChooser(previous);
  assert.equal(respond({ state: authorize.searchParams.get("state"), code: "example-authorization-code" }), 200);
  await wrongAccount;
  assert.deepEqual([...values.values()], originalCredentials);
  assert.equal(await google.accessToken(), "mock-access");
  candidateAccount = "original@example.invalid";
  previous = authorize;
  const upgraded = google.enableEventCreation();
  await waitForChooser(previous);
  assert.equal(authorize.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events");
  assert.equal(respond({ state: authorize.searchParams.get("state"), code: "example-authorization-code" }), 200);
  await upgraded;
  assert.equal(google.canCreateEvents(), true);
  assert.equal((await google.createEvent("shared@example.invalid", draft)).id, draft.id);
  assert.equal((await google.createEvent("shared@example.invalid", draft)).id, draft.id);
  google.disconnect();
  assert.equal(google.connected(), false);
});

test("Google API errors identify the refused request and activation problem", async () => {
  const module = { exports: {} };
  let body = {
    error: {
      code: 403,
      message: "Internal Google text that should not be copied to the UI.",
      errors: [{ reason: "accessNotConfigured" }],
      details: [{
        reason: "SERVICE_DISABLED",
        metadata: { consumer: "projects/123456789012", service: "calendar-json.googleapis.com" },
      }],
    },
  };
  const requireMock = (name) => {
    if (name === "electron") return { shell: {} };
    if (name === "obsidian") return { requestUrl: async () => ({ status: 403, json: body }) };
    return require(name);
  };
  new Function("require", "module", source)(requireMock, module);
  const google = new module.exports.GoogleCalendar({});
  google.acceptToken({ access_token: "mock-access" });
  await assert.rejects(google.get("users/me/calendarList", {}), (error) => {
    assert.match(error.message, /Calendar API is disabled.*123456789012/i);
    assert.doesNotMatch(error.message, /Internal Google text|mock-access/);
    return true;
  });
  body = { error: { errors: [{ reason: "insufficientPermissions" }] } };
  await assert.rejects(google.get("calendars/private-fixture/events", {}), (error) => {
    assert.match(error.message, /read permission/i);
    assert.doesNotMatch(error.message, /private-fixture/);
    return true;
  });
});

test("Google reschedules a writable occurrence with only conditional date fields", async () => {
  const module = { exports: {} };
  const requests = [];
  let status = 200;
  const requireMock = (name) => {
    if (name === "electron") return { shell: {} };
    if (name === "obsidian") return { requestUrl: async (request) => {
      requests.push(request);
      return { status, json: status === 200 ? { id: "specific occurrence", ...JSON.parse(request.body) } : {} };
    } };
    return require(name);
  };
  new Function("require", "module", source)(requireMock, module);
  const google = new module.exports.GoogleCalendar({});
  google.acceptToken({ access_token: "mock-access" });
  const event = {
    calendarId: "shared@example.invalid", eventId: "specific occurrence", etag: '"123"',
    calendarWritable: true, timeWritable: true, series: true,
  };
  const times = { start: { date: "2026-12-15" }, end: { date: "2026-12-17" }, description: "Not sent" };
  await assert.rejects(google.reschedule(event, times), /write access/);
  google.canCreateEvents = () => true;
  await assert.rejects(google.reschedule({ ...event, timeWritable: false }, times), /cannot be rescheduled/);
  assert.equal(requests.length, 0);
  await google.reschedule(event, times);
  const [request] = requests;
  assert.equal(request.method, "PATCH");
  assert.match(request.url, /shared%40example.invalid\/events\/specific%20occurrence\?sendUpdates=none$/);
  assert.equal(request.headers["If-Match"], '"123"');
  assert.deepEqual(JSON.parse(request.body), { start: times.start, end: times.end });
  status = 412;
  await assert.rejects(google.reschedule(event, times), /changed on Google/);
  assert.equal(requests.length, 2);
});

test("whole Google series checks the first instance and exceptions before a master ETag write", async () => {
  const module = { exports: {} };
  const requests = [];
  let exception = false;
  const master = { id: "series", etag: '"master"', recurrence: ["RRULE:FREQ=DAILY"], organizer: { self: true },
    start: { date: "2099-12-10" }, end: { date: "2099-12-11" } };
  const requireMock = (name) => {
    if (name === "electron") return { shell: {} };
    if (name === "obsidian") return { requestUrl: async (request) => {
      requests.push(request);
      const url = new URL(request.url);
      if (request.method === "PATCH") return { status: 200, json: { id: "series", ...JSON.parse(request.body) } };
      if (url.pathname.endsWith("/events/series")) return { status: 200, json: master };
      assert.equal(url.searchParams.get("singleEvents"), "false");
      assert.equal(url.searchParams.get("showDeleted"), "true");
      return { status: 200, json: { items: exception ? [{ recurringEventId: "series" }] : [] } };
    } };
    return require(name);
  };
  new Function("require", "module", source)(requireMock, module);
  const google = new module.exports.GoogleCalendar({});
  google.canCreateEvents = () => true;
  google.acceptToken({ access_token: "mock-access" });
  const event = { calendarId: "test", eventId: "instance", seriesId: "series", etag: '"instance"',
    calendarWritable: true, timeWritable: true, series: true, occurrence: "2099-12-10" };
  await assert.rejects(google.masterForReschedule({ ...event, occurrence: "2099-12-11" }), /first occurrence/);
  exception = true;
  await assert.rejects(google.masterForReschedule(event), /edited or skipped/);
  exception = false;
  const persisted = await google.masterForReschedule(event);
  const times = { start: { date: "2099-12-17" }, end: { date: "2099-12-18" } };
  await google.reschedule({ ...event, eventId: persisted.id, etag: persisted.etag }, times, persisted.recurrence);
  const patch = requests.filter((request) => request.method === "PATCH");
  assert.equal(patch.length, 1);
  assert.match(patch[0].url, /\/events\/series\?sendUpdates=none$/);
  assert.equal(patch[0].headers["If-Match"], '"master"');
  assert.deepEqual(JSON.parse(patch[0].body), { ...times, recurrence: master.recurrence });
});

test("Google sidebar writes target a specific event revision and delete sends no body", async () => {
  const module = { exports: {} };
  const requests = [];
  let response = { status: 200, json: { id: "instance", etag: '"updated"' } };
  const requireMock = (name) => {
    if (name === "electron") return { shell: {} };
    if (name === "obsidian") return { requestUrl: async (request) => { requests.push(request); return response; } };
    return require(name);
  };
  new Function("require", "module", source)(requireMock, module);
  const google = new module.exports.GoogleCalendar({});
  google.canCreateEvents = () => true;
  google.acceptToken({ access_token: "mock-access" });
  const event = { calendarId: "work", eventId: "instance", seriesId: "series", etag: '"original"',
    calendarWritable: true, timeWritable: true };
  const updated = await google.updateEventDetails(event, { title: "Agenda", location: "", description: "Notes" });
  const [patch] = requests;
  assert.equal(patch.method, "PATCH");
  assert.match(patch.url, /\/events\/instance\?sendUpdates=none$/);
  assert.equal(patch.headers["If-Match"], event.etag);
  assert.deepEqual(JSON.parse(patch.body), { summary: "Agenda", location: "", description: "Notes" });

  response = { status: 412 };
  await assert.rejects(google.deleteEvent(event), /changed on Google/);
  response = { status: 204 };
  await google.deleteEvent({ ...event, etag: updated.etag });
  const remove = requests.at(-1);
  assert.equal(remove.method, "DELETE");
  assert.equal(remove.url, patch.url);
  assert.equal(remove.headers["If-Match"], '"updated"');
  assert.equal(remove.body, undefined);
  await assert.rejects(google.deleteEvent({ ...event, calendarWritable: false }), /cannot be deleted/);
  assert.equal(requests.length, 3);
});

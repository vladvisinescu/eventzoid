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
          return { status: 200, json: { access_token: "mock-access", refresh_token: "mock-refresh", expires_in: 3600 } };
        }
        assert.equal(options.headers.Authorization, "Bearer mock-access");
        assert.ok(!options.method || options.method === "GET");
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
  const { GoogleCalendar, parseGoogleClient } = module.exports;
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

  const calendars = await google.weekEvents(new Date("2026-12-07T00:00:00+01:00"), new Date("2026-12-14T00:00:00+01:00"));
  assert.deepEqual(calendars.map((entry) => entry.source.id), ["primary", "secondary"]);
  assert.equal(requests.filter((entry) => entry.method === "POST").length, 1);
  assert.ok(!requests.some((entry) => entry.url.includes("/hidden/events")));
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

// SPDX-License-Identifier: MPL-2.0
const { createHash, randomBytes } = require("node:crypto");
const { createServer } = require("node:http");
const { shell } = require("electron");
const { requestUrl } = require("obsidian");

const GOOGLE_SETUP_URL = "https://console.cloud.google.com/auth/overview/personal";
const CALENDAR_API_SETUP = "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3/";
const PRIMARY_CALENDAR = "users/me/calendarList/primary";
const KEY = "eventzoid-google";
const SCOPE_BASE = "https://www.googleapis.com/auth/";
const CALENDAR_LIST_SCOPE = SCOPE_BASE + "calendar.calendarlist.readonly";
const EVENT_READ_SCOPE = SCOPE_BASE + "calendar.events.readonly";
const EVENT_WRITE_SCOPE = SCOPE_BASE + "calendar.events";
const READ_SCOPES = [CALENDAR_LIST_SCOPE, EVENT_READ_SCOPE];
const CREATE_SCOPES = [CALENDAR_LIST_SCOPE, EVENT_WRITE_SCOPE];
const CREATION_UNCONFIRMED = "Google could not confirm the event was created. Retry with the same details to avoid a duplicate.";

function parseGoogleClient(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Choose the Desktop app JSON downloaded from Google Cloud.");
  }
  const client = data?.installed;
  if (typeof client?.client_id !== "string" ||
      !/^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(client.client_id)) {
    throw new Error("This file is not a Google Desktop app registration.");
  }
  return {
    clientId: client.client_id,
    clientSecret: typeof client.client_secret === "string" ? client.client_secret : "",
  };
}

function openBrowser(url) {
  return shell.openExternal(url);
}

function googleCalendarVisible(calendar, overrides) {
  return Object.hasOwn(overrides, calendar.id) ? overrides[calendar.id] : Boolean(calendar.primary || calendar.selected);
}

function googleCalendarWritable(calendar) {
  return ["owner", "writer", "writerWithoutPrivateAccess"].includes(calendar.accessRole);
}

function tokenFields(client) {
  const fields = { client_id: client.clientId };
  if (client.clientSecret) fields.client_secret = client.clientSecret;
  return fields;
}

function readJson(response) {
  try {
    return response.json;
  } catch {
    return null;
  }
}

function calendarAccessError(response, path) {
  const error = readJson(response)?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const legacy = Array.isArray(error?.errors) ? error.errors : [];
  const reasons = [...details, ...legacy].map((item) => item?.reason)
    .filter((reason) => typeof reason === "string" && /^[A-Za-z0-9_]{1,60}$/.test(reason));
  const serviceDisabled = details.find((detail) => detail?.reason === "SERVICE_DISABLED");
  if (serviceDisabled || reasons.includes("accessNotConfigured")) {
    const project = /^projects\/(\d+)$/.exec(serviceDisabled?.metadata?.consumer ?? "")?.[1]
      ?? /\bproject (\d{5,20})\b/i.exec(typeof error?.message === "string" ? error.message : "")?.[1];
    return new Error("Google Calendar API is disabled" + (project ? " in project " + project : " in your Google Cloud project")
      + ". Enable it in that project, then refresh EventZoid.");
  }
  if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || reasons.includes("insufficientPermissions")) {
    return new Error("Google did not grant the required Calendar read permission. Disconnect and sign in again.");
  }
  if (["RATE_LIMIT_EXCEEDED", "rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].some((reason) => reasons.includes(reason))) {
    return new Error("Google Calendar is rate limiting requests. Wait a moment, then refresh EventZoid.");
  }
  const action = path === "users/me/calendarList" ? "the calendar list" : "events from one of the selected calendars";
  const code = reasons[0] ? " (" + reasons[0] + ")" : " (HTTP 403)";
  return new Error("Google refused access to " + action + code + ".");
}

async function tokenRequest(parameters, scopes) {
  let response;
  try {
    response = await requestUrl({
      url: TOKEN_URL,
      method: "POST",
      contentType: "application/x-www-form-urlencoded",
      body: new URLSearchParams(parameters).toString(),
      throw: false,
    });
  } catch {
    throw new Error("EventZoid could not reach Google. Check your connection and try again.");
  }
  const data = readJson(response);
  if (!data || response.status >= 400 || typeof data.access_token !== "string") {
    const errors = {
      invalid_grant: "Google declined or expired this sign-in. Please sign in again.",
      invalid_client: "Google rejected this client. Check the Desktop app JSON and try again.",
    };
    throw new Error(errors[data?.error] ?? "Google could not finish sign-in. Please try again.");
  }
  if (typeof data.scope === "string") {
    const granted = data.scope.split(/\s+/);
    if (!scopes.every((scope) => granted.includes(scope) || (scope === EVENT_READ_SCOPE && granted.includes(EVENT_WRITE_SCOPE)))) {
      throw new Error(scopes.includes(EVENT_WRITE_SCOPE)
        ? "Google did not grant permission to create events. Your existing connection is still available."
        : "Allow both requested read-only Calendar permissions and try again.");
    }
  }
  return data;
}

class GoogleCalendar {
  constructor(secretStorage) {
    this.secrets = secretStorage;
    this.generation = 0;
    this.session = null;
    this.refreshing = null;
    this.cancelCallback = null;
  }

  credentials() {
    try {
      const credentials = JSON.parse(this.secrets.getSecret(KEY));
      if (credentials?.clientId && credentials.refreshToken) return credentials;
    } catch { /* Unreadable credentials leave the integration disconnected. */ }
    return null;
  }

  connected() { return Boolean(this.credentials()); }

  canCreateEvents() { return this.credentials()?.canCreateEvents === true; }

  async enableEventCreation() {
    const credentials = this.credentials();
    if (!credentials) throw new Error("Connect Google Calendar first.");
    const generation = this.generation;
    const { id } = await this.get(PRIMARY_CALENDAR, { fields: "id" });
    if (generation !== this.generation) throw new Error("The Google connection changed. Try again.");
    if (typeof id !== "string" || !id) throw new Error("Could not identify your connected Google account.");
    const { clientId, clientSecret } = credentials;
    return this.signIn({ clientId, clientSecret }, id);
  }

  acceptToken(token) {
    this.session = {
      token: token.access_token,
      expires: Date.now() + (Number(token.expires_in) || 3600) * 1000,
    };
  }

  async signIn(client, expectedCalendarId = null) {
    this.cancelSignIn();
    const generation = this.generation;
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const canCreateEvents = expectedCalendarId !== null;
    const scopes = canCreateEvents ? CREATE_SCOPES : READ_SCOPES;
    const result = await this.authorizationCode(client, state, challenge, scopes);
    const token = await tokenRequest({
      ...tokenFields(client), grant_type: "authorization_code", code: result.code,
      redirect_uri: result.redirect, code_verifier: verifier,
    }, scopes);
    if (generation !== this.generation) throw new Error("Sign-in was cancelled.");
    if (!token.refresh_token) throw new Error("Google did not provide continued access. Sign in again and approve the request.");
    if (canCreateEvents) {
      let candidate;
      try {
        const response = await requestUrl({
          url: API + PRIMARY_CALENDAR + "?fields=id",
          headers: { Authorization: "Bearer " + token.access_token }, throw: false,
        });
        if (response.status < 400) candidate = readJson(response)?.id;
      } catch { /* Missing identity is handled below without replacing the connection. */ }
      if (generation !== this.generation) throw new Error("Sign-in was cancelled.");
      if (!candidate) throw new Error("Could not verify the selected Google account. Your existing connection is still available.");
      if (candidate !== expectedCalendarId) {
        throw new Error("Choose the same Google account that is already connected to EventZoid.");
      }
    }
    this.secrets.setSecret(KEY, JSON.stringify({ ...client, refreshToken: token.refresh_token, canCreateEvents }));
    this.acceptToken(token);
  }

  authorizationCode(client, state, challenge, scopes) {
    return new Promise((resolve, reject) => {
      let redirect;
      let completed = false;
      const finish = (error, code) => {
        if (completed) return;
        completed = true;
        globalThis.clearTimeout(timeout);
        this.cancelCallback = null;
        server.close();
        if (error) reject(error);
        else resolve({ code, redirect });
      };
      const server = createServer({ headersTimeout: 10000, requestTimeout: 10000 }, (req, res) => {
        const parameters = new URLSearchParams(req.url?.startsWith("/?") ? req.url.slice(2) : "");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        if (req.method !== "GET" || parameters.get("state") !== state) {
          res.writeHead(400).end("This is not the active EventZoid sign-in.");
          return;
        }
        const code = parameters.get("code");
        if (parameters.get("error") || !code) {
          res.writeHead(400).end("Sign-in was cancelled. Return to EventZoid to try again.");
          finish(new Error("Google sign-in was cancelled."));
          return;
        }
        res.end("Google authorization received. You can close this tab and return to EventZoid.");
        finish(null, code);
      });
      const timeout = globalThis.setTimeout(() => finish(new Error("Google sign-in timed out. Please try again.")), 300000);
      this.cancelCallback = () => finish(new Error("Sign-in was cancelled."));
      server.once("error", () => finish(new Error("EventZoid could not open the local sign-in callback.")));
      server.listen(0, "127.0.0.1", () => {
        redirect = "http://127.0.0.1:" + server.address().port;
        const params = new URLSearchParams({
          client_id: client.clientId, response_type: "code", redirect_uri: redirect,
          scope: scopes.join(" "), access_type: "offline", prompt: "consent select_account",
          state, code_challenge: challenge, code_challenge_method: "S256",
        });
        openBrowser(AUTH_URL + "?" + params)
          .catch(() => finish(new Error("Could not open your browser for Google sign-in.")));
      });
    });
  }

  cancelSignIn() {
    this.generation++;
    this.cancelCallback?.();
  }

  async accessToken() {
    if (this.session && this.session.expires - Date.now() > 60000) return this.session.token;
    if (!this.refreshing) {
      const generation = this.generation;
      const credentials = this.credentials();
      if (!credentials) throw new Error("Sign in to Google to see your calendars.");
      const work = tokenRequest({
        ...tokenFields(credentials), grant_type: "refresh_token", refresh_token: credentials.refreshToken,
      }, credentials.canCreateEvents ? CREATE_SCOPES : READ_SCOPES).then((response) => {
        if (generation !== this.generation) throw new Error("The Google connection changed. Refresh the calendar.");
        if (response.refresh_token) {
          this.secrets.setSecret(KEY, JSON.stringify({ ...credentials, refreshToken: response.refresh_token }));
        }
        this.acceptToken(response);
        return this.session.token;
      });
      this.refreshing = work;
      try {
        return await work;
      } finally {
        if (this.refreshing === work) this.refreshing = null;
      }
    }
    return this.refreshing;
  }

  get(path, parameters) { return this.request(path, parameters); }

  async request(path, parameters, body) {
    const generation = this.generation;
    const url = API + path + "?" + new URLSearchParams(parameters);
    const send = async (token) => {
      try {
        return await requestUrl({
          url, headers: { Authorization: "Bearer " + token }, throw: false,
          ...(body && { method: "POST", contentType: "application/json", body: JSON.stringify(body) }),
        });
      } catch (error) {
        if (body) throw new Error(CREATION_UNCONFIRMED);
        throw error;
      }
    };
    let token = await this.accessToken();
    let response = await send(token);
    if (response.status === 401 && generation === this.generation) {
      if (this.session?.token === token) this.session = null;
      token = await this.accessToken();
      response = await send(token);
    }
    if (generation !== this.generation) throw new Error("The Google connection changed. Refresh the calendar.");
    if (body && response.status === 409) return this.get(path + "/" + encodeURIComponent(body.id), {});
    if (response.status === 403) {
      if (body) throw new Error("Google refused to create the event. Check your permission to write to this calendar.");
      throw calendarAccessError(response, path);
    }
    if (body && response.status >= 400) {
      throw new Error(response.status === 400 ? "Google rejected these event details. Check the date and recurrence."
        : CREATION_UNCONFIRMED);
    }
    if (response.status >= 400) throw new Error("Google Calendar could not provide these events. Refresh to try again.");
    const json = readJson(response);
    if (!json) throw new Error("Google Calendar returned an unreadable response.");
    return json;
  }

  async allPages(path, parameters) {
    const items = [];
    let pageToken;
    const seen = new Set();
    do {
      const page = await this.get(path, { ...parameters, ...(pageToken ? { pageToken } : {}) });
      if (Array.isArray(page.items)) items.push(...page.items);
      pageToken = page.nextPageToken;
      if (pageToken && seen.has(pageToken)) throw new Error("Google Calendar returned a repeated results page.");
      seen.add(pageToken);
    } while (pageToken);
    return items;
  }

  async listCalendars() {
    const lists = await this.allPages("users/me/calendarList", {
      minAccessRole: "reader", maxResults: "250",
      fields: "nextPageToken,items(id,summary,summaryOverride,backgroundColor,selected,primary,accessRole)",
    });
    return lists.filter((calendar) => typeof calendar?.id === "string" && calendar.id);
  }

  async createEvent(calendarId, event) {
    if (!this.canCreateEvents()) throw new Error("Enable Google event creation first.");
    return this.request("calendars/" + encodeURIComponent(calendarId) + "/events", {}, event);
  }

  async masterForReschedule(event) {
    if (!this.canCreateEvents() || !event.calendarWritable || !event.timeWritable || !event.seriesId || !event.calendarId) {
      throw new Error("This Google series cannot be edited here.");
    }
    const root = "calendars/" + encodeURIComponent(event.calendarId) + "/events";
    const master = await this.get(root + "/" + encodeURIComponent(event.seriesId), {
      fields: "id,etag,recurrence,status,start,end,eventType,organizer(self),locked,endTimeUnspecified",
    });
    if (master.id !== event.seriesId || !master.etag || master.status === "cancelled" ||
      master.organizer?.self !== true || (master.eventType ?? "default") !== "default" ||
      master.locked === true || master.endTimeUnspecified === true) {
      throw new Error("Google does not allow this series to be moved here.");
    }
    const anchor = master.start?.date ?? Date.parse(master.start?.dateTime);
    if (anchor !== event.occurrence) {
      throw new Error("Open the first occurrence to change a whole Google series.");
    }
    // With no time bounds, a non-expanded list includes recurring masters and
    // exceptions rather than every occurrence, including deleted exceptions.
    let pageToken;
    const visited = new Set();
    do {
      const page = await this.get(root, {
        singleEvents: "false", showDeleted: "true", maxResults: "2500",
        fields: "nextPageToken,items(recurringEventId)",
        ...(pageToken && { pageToken }),
      });
      if (page.items?.some(({ recurringEventId }) => recurringEventId === master.id)) {
        throw new Error("This Google series has edited or skipped occurrences. Change just this event.");
      }
      pageToken = page.nextPageToken;
      if (pageToken && (visited.has(pageToken) || visited.size >= 3)) {
        throw new Error("Could not verify every Google series exception. Change just this event.");
      }
      visited.add(pageToken);
    } while (pageToken);
    return master;
  }

  async reschedule(event, times, recurrence = null) {
    const saved = await this.writeEvent(event, {
      start: times.start, end: times.end, ...(recurrence && { recurrence }),
    }, "rescheduled");
    if (!saved.start || !saved.end) {
      throw new Error("Google did not confirm the change. Refresh the calendar before trying again.");
    }
    return saved;
  }

  updateEventDetails(event, { title, location, description }) {
    return this.writeEvent(event, { summary: title, location, description }, "edited");
  }

  deleteEvent(event) {
    return this.writeEvent(event, null, "deleted");
  }

  async writeEvent(event, fields, action) {
    if (!this.canCreateEvents()) throw new Error("Enable Google Calendar write access first.");
    if (!event.calendarWritable || !event.timeWritable || !event.calendarId || !event.eventId || !event.etag) {
      throw new Error("This Google event cannot be " + action + " here.");
    }
    const generation = this.generation;
    const path = "calendars/" + encodeURIComponent(event.calendarId) + "/events/" + encodeURIComponent(event.eventId);
    const url = API + path + "?sendUpdates=none";
    const send = async (token) => {
      if (generation !== this.generation) throw new Error("The Google connection changed. Refresh and try again.");
      try {
        return await requestUrl({
          url, method: fields ? "PATCH" : "DELETE", headers: { Authorization: "Bearer " + token, "If-Match": event.etag },
          ...(fields && { contentType: "application/json", body: JSON.stringify(fields) }),
          throw: false,
        });
      } catch {
        throw new Error("Google did not confirm the change. Refresh the calendar before trying again.");
      }
    };
    let token = await this.accessToken();
    let response = await send(token);
    if (response.status === 401 && generation === this.generation) {
      if (this.session?.token === token) this.session = null;
      token = await this.accessToken();
      response = await send(token);
    }
    if (generation !== this.generation) throw new Error("The Google connection changed. Refresh and try again.");
    if (response.status === 412) throw new Error("This event changed on Google. Refresh and try again.");
    if (!fields && response.status === 410) return;
    if ([403, 404, 410].includes(response.status)) throw new Error("Google no longer lets you change this event.");
    if (response.status >= 400) throw new Error("Google did not confirm the change. Refresh the calendar before trying again.");
    if (!fields) return;
    const saved = readJson(response);
    if (saved?.id !== event.eventId) {
      throw new Error("Google did not confirm the change. Refresh the calendar before trying again.");
    }
    return saved;
  }

  async weekEvents(first, lastExclusive, calendars) {
    const timeMin = first.toISOString();
    const timeMax = lastExclusive.toISOString();
    const events = [];
    for (let offset = 0; offset < calendars.length; offset += 4) {
      const batch = await Promise.all(calendars.slice(offset, offset + 4).map(async (source) => ({
        source,
        items: await this.allPages("calendars/" + encodeURIComponent(source.id) + "/events", {
          timeMin, timeMax, singleEvents: "true", showDeleted: "false", maxResults: "250",
          fields: "nextPageToken,items(id,etag,eventType,locked,endTimeUnspecified,organizer(self),status,summary,start,end,recurringEventId,originalStartTime,description,location,htmlLink,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),attendees(self,responseStatus))",
        }),
      })));
      events.push(...batch);
    }
    return events;
  }

  disconnect() {
    this.cancelSignIn();
    this.session = null;
    this.refreshing = null;
    this.secrets.setSecret(KEY, "");
  }

  dispose() {
    this.cancelSignIn();
    this.session = null;
    this.refreshing = null;
  }
}

module.exports = { GoogleCalendar, googleCalendarVisible, googleCalendarWritable, parseGoogleClient, openBrowser, GOOGLE_SETUP_URL, CALENDAR_API_SETUP };

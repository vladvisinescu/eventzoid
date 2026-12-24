// SPDX-License-Identifier: MPL-2.0
const { dateKey, civilDate, startOfDay, addDays, civilIndex } = typeof calendar === "undefined" ? require("./calendar") : calendar;
const KEY = "eventzoid-zoho";
const REGIONS = { eu: "Europe", com: "United States", in: "India", "com.au": "Australia", "com.cn": "China" };
const SCOPES = "ZohoCalendar.calendar.READ,ZohoCalendar.event.READ";
const isColor = value => typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value);

function endpoint(service, region) {
  if (!Object.hasOwn(REGIONS, region)) throw new Error("Choose your Zoho data centre.");
  return "https://" + service + ".zoho." + region;
}

function stamp(raw) {
  return typeof raw === "string" && raw.replace(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d))?/, (_, y, m, d, h, min, s) =>
    y + "-" + m + "-" + d + (h ? "T" + h + ":" + min + ":" + s : ""));
}

function normalizeEvent(raw, source) {
  if (!raw?.uid || raw.isdeleted || raw.status === "cancelled") return null;
  const dates = raw.dateandtime ?? raw;
  const start = stamp(dates.start), end = stamp(dates.end);
  if (!start || !end) return null;
  const allDay = raw.isallday === true || raw.isallday === "true" || start.length === 10;
  let startMs, endMs;
  if (allDay) {
    const first = civilDate(start.slice(0, 10)), last = civilDate(end.slice(0, 10));
    if (!first || !last) return null;
    startMs = +startOfDay(first);
    endMs = +startOfDay(addDays(last, 1));
    // Some responses express the end as midnight of the following day.
    if (last > first && (/T00:00:00/.test(end) || Number(raw.duration) === (civilIndex(last) - civilIndex(first)) * 86400000)) {
      endMs = +startOfDay(last);
    }
  } else {
    // Request unqualified times in the device zone. Explicit offsets take precedence.
    startMs = Date.parse(start);
    endMs = Date.parse(end);
  }
  if (!(startMs < endMs)) return null;
  const occurrence = raw.recurrenceid || (allDay ? dateKey(new Date(startMs)) : startMs);
  const key = JSON.stringify(["zoho", source.uid, raw.uid, occurrence]);
  return {
    key, noteKey: key, source: "zoho", eventId: raw.uid, calendarId: source.uid,
    calendar: source.name + " · Zoho", color: source.color, title: raw.title || "Busy",
    allDay, startMs, endMs, start: allDay ? dateKey(new Date(startMs)) : start,
    end: allDay ? dateKey(new Date(endMs - 1)) : end,
    location: typeof raw.location === "string" ? raw.location : "",
    description: typeof raw.description === "string" ? raw.description : "",
  };
}

class Zoho {
  constructor(secrets, request) {
    this.secrets = secrets;
    this.request = request;
    this.generation = 0;
  }

  account() {
    try {
      const a = JSON.parse(this.secrets.getSecret(KEY));
      if (a?.client && a.secret && a.refresh && Object.hasOwn(REGIONS, a.region)) return a;
    } catch { /* Unreadable credentials leave the integration disconnected. */ }
    return null;
  }

  reset() {
    this.generation++;
    this.session = this.renewal = null;
  }

  disconnect() {
    this.secrets.setSecret(KEY, "");
    this.reset();
  }

  async send(options) {
    let response;
    try { response = await this.request({ ...options, throw: false }); }
    catch { throw new Error("Could not reach Zoho Calendar. Check your connection and data centre."); }
    if (response.status === 429) throw new Error("Zoho is rate limiting requests. Try again shortly.");
    if (response.status === 401 || response.status === 403) throw new Error("Zoho denied access. Check the two Calendar read scopes and reconnect.");
    if (response.status >= 400) throw new Error("Zoho request failed (HTTP " + response.status + ").");
    if (response.status === 204) return {};
    try { return response.json; } catch { throw new Error("Invalid Zoho response. Check your data centre."); }
  }

  async token(account, grant) {
    const data = await this.send({
      url: endpoint("accounts", account.region) + "/oauth/v2/token", method: "POST",
      contentType: "application/x-www-form-urlencoded",
      body: new URLSearchParams({ client_id: account.client, client_secret: account.secret, ...grant }).toString(),
    });
    if (!data?.access_token) throw new Error("Zoho rejected the credentials. Check the region and generate a fresh code.");
    if (data.scope) {
      const granted = data.scope.split(/[,\s]+/).filter(Boolean);
      if (granted.sort().join(",") !== SCOPES.split(",").sort().join(",")) throw new Error("Use only the two listed Zoho read scopes.");
    }
    return { token: data.access_token, refresh: data.refresh_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  }

  async connect(account, code) {
    const generation = this.generation;
    const session = await this.token(account, { grant_type: "authorization_code", code });
    if (!session.refresh) throw new Error("Zoho did not return a refresh token. Generate a new authorization code.");
    const sources = await this.list(account, session.token);
    if (generation !== this.generation) throw new Error("Zoho connection changed.");
    const selected = sources.filter(c => c.isdefault).map(c => c.uid);
    this.secrets.setSecret(KEY, JSON.stringify({ ...account, refresh: session.refresh, selected }));
    this.reset();
    this.session = session;
    return sources;
  }

  select(ids, colors) {
    const account = this.account();
    if (!account) throw new Error("Connect to Zoho first.");
    if (colors) account.colors = Object.fromEntries(Object.entries(colors).filter(([, color]) => isColor(color)));
    this.secrets.setSecret(KEY, JSON.stringify({ ...account, selected: ids }));
  }

  async access(account) {
    if (this.session?.expires > Date.now() + 60000) return this.session.token;
    if (!this.renewal) {
      const generation = this.generation;
      this.renewal = this.token(account, { grant_type: "refresh_token", refresh_token: account.refresh })
        .then(session => {
          if (generation !== this.generation) throw new Error("Zoho connection changed.");
          this.session = session;
          return session.token;
        }).finally(() => { if (generation === this.generation) this.renewal = null; });
    }
    return this.renewal;
  }

  get(account, token, path, query) {
    return this.send({
      method: "GET", headers: { Authorization: "Zoho-oauthtoken " + token },
      url: endpoint("calendar", account.region) + "/api/v1/calendars" + path + "?" + new URLSearchParams(query),
    });
  }

  async list(account = this.account(), token) {
    if (!account) return [];
    const result = await this.get(account, token || await this.access(account), "", { category: "all" });
    if (!Array.isArray(result?.calendars)) throw new Error("Could not read the Zoho calendar list.");
    return result.calendars.filter(c => c.uid && c.status !== false).map(c => {
      const originalColor = isColor(c.color) ? c.color : "#639ad7";
      const override = account.colors?.[c.uid];
      return {
        uid: c.uid, name: c.name || "Untitled", isdefault: c.isdefault,
        originalColor, color: isColor(override) ? override : originalColor,
      };
    });
  }

  async events(first, after, onPartialFailure) {
    const account = this.account();
    if (!account?.selected?.length) return [];
    const days = civilIndex(after) - civilIndex(first);
    if (days < 1 || days > 31) throw new Error("Choose a Zoho range of 1–31 days.");
    const token = await this.access(account);
    const sources = (await this.list(account, token)).filter(c => account.selected.includes(c.uid));
    const compact = date => dateKey(date).replaceAll("-", "");
    const query = { range: JSON.stringify({ start: compact(first), end: compact(addDays(after, -1)) }),
      byinstance: "true", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const groups = await Promise.allSettled(sources.map(async source => {
      const result = await this.get(account, token, "/" + encodeURIComponent(source.uid) + "/events", query);
      if (result.error || result.events && !Array.isArray(result.events)) throw new Error("Could not read Zoho events.");
      return (result.events ?? []).map(raw => normalizeEvent(raw, source)).filter(Boolean);
    }));
    const failed = groups.filter(group => group.status === "rejected");
    if (failed.length) {
      if (!onPartialFailure || failed.length === groups.length) throw failed[0].reason;
      onPartialFailure(sources.filter((_, i) => groups[i].status === "rejected").map(c => c.name));
    }
    return groups.flatMap(group => group.status === "fulfilled" ? group.value : []);
  }
}

module.exports = { Zoho, REGIONS, SCOPES, normalizeEvent };

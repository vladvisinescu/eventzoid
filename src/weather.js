// SPDX-License-Identifier: MPL-2.0
const { requestUrl } = require("obsidian");

const WEATHER_SOURCE = "https://open-meteo.com/";
const DAILY_FIELDS = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max", "wind_speed_10m_max"];

function readWeatherLocation(value) {
  if (typeof value?.label !== "string" || !value.label.trim()) return null;
  const { latitude, longitude } = value;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return { label: value.label.trim(), latitude, longitude };
}

function weatherCondition(code) {
  if (code === 0 || code === 1) return { text: code === 0 ? "Clear" : "Mostly clear", icon: "sun" };
  if (code === 2) return { text: "Partly cloudy", icon: "cloud-sun" };
  if (code === 3) return { text: "Overcast", icon: "cloud" };
  if (code === 45 || code === 48) return { text: "Fog", icon: "cloud-fog" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { text: "Snow", icon: "cloud-snow" };
  if ([95, 96, 97, 99].includes(code)) return { text: "Thunderstorms", icon: "cloud-lightning" };
  if ([51, 53, 55, 56, 57].includes(code)) return { text: "Drizzle", icon: "cloud-drizzle" };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { text: "Rain", icon: "cloud-rain" };
  return { text: "Conditions unavailable", icon: "cloud" };
}

async function weatherJson(url, parameters) {
  const response = await requestUrl({ url: url + "?" + new URLSearchParams(parameters), throw: false });
  if (response.status !== 200 || response.json?.error) throw new Error("Open-Meteo is unavailable.");
  return response.json;
}

class Weather {
  async searchPlaces(query) {
    const data = await weatherJson("https://geocoding-api.open-meteo.com/v1/search", { name: query, count: "8" });
    return (data.results ?? []).map(({ name, admin1, country, latitude, longitude }) => readWeatherLocation({
      label: [...new Set([name, admin1, country].filter(Boolean))].join(", "), latitude, longitude,
    })).filter(Boolean);
  }

  forecast(location) {
    const key = `${location.latitude},${location.longitude}`;
    if (this.cached?.key === key && Date.now() < this.cached.expires) return this.cached.result;

    const result = weatherJson("https://api.open-meteo.com/v1/forecast", {
      latitude: location.latitude, longitude: location.longitude, timezone: "auto", forecast_days: "16",
      daily: DAILY_FIELDS.join(","),
    }).then(({ daily }) => new Map((daily?.time ?? []).map((day, i) => [day, {
      ...weatherCondition(daily.weather_code?.[i]),
      high: daily.temperature_2m_max?.[i], low: daily.temperature_2m_min?.[i],
      rain: daily.precipitation_probability_max?.[i], wind: daily.wind_speed_10m_max?.[i],
    }]))).catch((error) => {
      if (this.cached?.result === result) this.cached = null;
      throw error;
    });
    this.cached = { key, result, expires: Date.now() + 30 * 60 * 1000 };
    return result;
  }
}

module.exports = { Weather, readWeatherLocation, WEATHER_SOURCE };

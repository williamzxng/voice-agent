import { zodResponsesFunction } from "openai/helpers/zod";
import { z } from "zod";
import type { ToolResult } from "../../../lib/toolTypes.ts";
import { parseToolArguments } from "./tool-arguments.ts";

export const argumentsSchema = z.strictObject({
  location: z.string().trim().min(2).max(120)
    .refine(value => /^[\p{L}\p{M} .’'()-]+(?:, *[\p{L}\p{M} .’'()-]+)?$/u.test(value))
    .refine(value => /\p{L}/u.test(value))
    .describe("City or town, optionally followed by a comma and its country or state, e.g. Sydney, Australia."),
});

export const weatherTool = zodResponsesFunction({
  name: "weather",
  description: "Look up current weather for a named place. Use for current conditions only. Ask for the location if it is missing.",
  parameters: argumentsSchema,
});

const placeSchema = z.object({
  name: z.string(), admin1: z.string().optional(), country: z.string().optional(),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
});
const placesSchema = z.object({ results: z.array(placeSchema).optional() });
const forecastSchema = z.object({
  timezone: z.string(),
  current: z.object({
    time: z.string(), temperature_2m: z.number(), precipitation: z.number(),
    wind_speed_10m: z.number(), weather_code: z.number().int(),
  }),
});

// Open-Meteo uses WMO codes. Related intensity levels share a plain-language label.
const conditions: Record<number, string> = {
  0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
  56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
  66: "Freezing rain", 67: "Freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow",
  77: "Snow grains", 80: "Light rain showers", 81: "Rain showers", 82: "Heavy rain showers",
  85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm",
  96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
};

async function fetchJson(url: URL, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Weather service request failed.");
  return response.json();
}

function placeName(place: z.infer<typeof placeSchema>) {
  return [place.name, place.admin1, place.country].filter(Boolean).join(", ");
}

export async function getWeather(rawArguments: string, requestSignal?: AbortSignal): Promise<ToolResult> {
  const parsed = parseToolArguments(rawArguments, argumentsSchema, "Provide a city or town in the location field (2–120 characters).");
  if ("error" in parsed) return parsed;

  // One deadline covers both requests, including reading their response bodies.
  const timeout = AbortSignal.timeout(10000);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  try {
    const search = new URL("https://geocoding-api.open-meteo.com/v1/search");
    search.search = new URLSearchParams({ name: parsed.data.location, count: "5", language: "en" }).toString();
    const { results } = placesSchema.parse(await fetchJson(search, signal));
    if (!results?.length) return { error: "No matching place found. Ask for a city and its state or country." };

    const city = parsed.data.location.split(",")[0].trim().toLowerCase();
    const exactMatches = results.filter(place => place.name.toLowerCase() === city);
    if (exactMatches.length > 1) {
      const choices = exactMatches.slice(0, 3).map(placeName).join(" or ");
      return { error: "Several places match. Ask which location the user means: " + choices };
    }
    const place = exactMatches[0] ?? results[0];

    const forecast = new URL("https://api.open-meteo.com/v1/forecast");
    forecast.search = new URLSearchParams({
      latitude: String(place.latitude), longitude: String(place.longitude), timezone: "auto",
      current: "temperature_2m,weather_code,precipitation,wind_speed_10m",
      temperature_unit: "celsius", wind_speed_unit: "kmh", precipitation_unit: "mm",
    }).toString();
    const { current, timezone } = forecastSchema.parse(await fetchJson(forecast, signal));
    return { value: {
      location: placeName(place),
      localTime: current.time,
      timezone,
      conditions: conditions[current.weather_code] ?? "Unclassified weather code " + current.weather_code,
      temperatureC: current.temperature_2m,
      precipitationMm: current.precipitation,
      windKmh: current.wind_speed_10m,
      source: "Open-Meteo",
    } };
  } catch {
    requestSignal?.throwIfAborted();
    return { error: timeout.aborted
      ? "The weather lookup timed out. Please try again later."
      : "Current weather is unavailable from Open-Meteo. Please try again later." };
  }
}

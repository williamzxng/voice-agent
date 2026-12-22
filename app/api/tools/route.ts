import { z } from "zod";
import { calculate } from "./calculator.ts";
import { convertCurrency } from "./currency.ts";
import { argumentsSchema, getWeather } from "./weather.ts";
import { parseToolArguments } from "./tool-arguments.ts";
import type { Approval, ToolResult } from "../../../lib/toolTypes.ts";

const call = z.strictObject({
  name: z.enum(["calculator", "currency_exchange", "weather"]),
  arguments: z.string().min(2).max(1024),
});
const decision = z.strictObject({ ticket: z.uuid(), approved: z.boolean() });

// Local demo only. A single-use ticket binds the decision to the exact place
// displayed by the browser. The model never receives the ticket.
const pending = new Map<string, { location: string; expires: number }>();

function result(body: ToolResult | Approval, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const site = url.protocol + "//" + (request.headers.get("host") ?? url.host);
  if (request.headers.get("origin") !== site) return result({ error: "Use the Voice Agent page." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return result({ error: "Expected a JSON tool request." }, 415);
  }
  const size = Number(request.headers.get("content-length"));
  if (!Number.isInteger(size) || size <= 0 || size > 4096) return result({ error: "Invalid request size." }, 413);
  const body = await request.json().catch(() => null);
  const now = Date.now();
  for (const [key, task] of pending) if (task.expires <= now) pending.delete(key);

  const choice = decision.safeParse(body);
  if (choice.success) {
    const { ticket, approved } = choice.data;
    const task = pending.get(ticket);
    if (!task) return result({ error: "Approval expired or already used. Ask again." }, 409);
    pending.delete(ticket);
    if (!approved) return result({ error: "Weather lookup declined. Do not retry." });
    return result(await getWeather(JSON.stringify({ location: task.location }), request.signal));
  }

  const parsed = call.safeParse(body);
  if (!parsed.success) return result({ error: "Unknown tool or invalid request." }, 400);
  const { name, arguments: raw } = parsed.data;
  if (name === "calculator") return result(calculate(raw));
  if (name === "currency_exchange") return result(await convertCurrency(raw, request.signal));

  const place = parseToolArguments(raw, argumentsSchema, "Provide a city or town and optionally a state or country.");
  if ("error" in place) return result(place, 400);
  if (pending.size >= 100) return result({ error: "Too many pending requests. Try again shortly." }, 429);
  const ticket = crypto.randomUUID();
  const { location } = place.data;
  pending.set(ticket, { location, expires: now + 60_000 });
  return result({ ticket, location }, 202);
}

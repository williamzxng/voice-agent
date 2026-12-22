import { formatNumber } from "./expression.ts";
import type { Activity, Approval, ToolResult } from "./toolTypes.ts";
import { readCalculation } from "./numberCorrection.ts";

export type Call = { call_id: string; name: string; arguments: string };

async function post(body: object, signal: AbortSignal): Promise<Approval | ToolResult> {
  const response = await fetch("/api/tools", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  const data = await response.json();
  if (response.status === 202 && typeof data.ticket === "string" && typeof data.location === "string") return data;
  if (typeof data.error === "string" || (response.ok && data.value != null)) return data;
  throw new Error("Invalid tool result");
}

function money(amount: number, currency: string) {
  const digits = new Intl.NumberFormat("en-AU", { style: "currency", currency })
    .resolvedOptions().maximumFractionDigits;
  return currency + " " + amount.toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: 20 });
}

function summary(result: ToolResult) {
  if ("error" in result) return result.error;
  const { value } = result;
  if (typeof value === "number") return formatNumber(value);
  if ("convertedAmount" in value) {
    return money(value.amount, value.from) + " = " + money(value.convertedAmount, value.to);
  }
  return value.location + " · " + value.temperatureC + " °C · " + value.conditions;
}

function calculation(raw: string) {
  const args = readCalculation(raw);
  if (!args) return "";
  const symbols = { add: "+", subtract: "−", multiply: "×", divide: "÷" };
  return [formatNumber(args.a), symbols[args.operation], formatNumber(args.b)].join(" ");
}

export function createToolRunner(update: (activity: Activity) => void) {
  let confirmation: { id: string; decide: (approved: boolean) => void } | undefined;

  function decide(id: string, approved: boolean) {
    if (confirmation?.id === id) confirmation.decide(approved);
  }

  function ask(id: string, signal: AbortSignal) {
    return new Promise<boolean>(resolve => {
      const expire = () => finish(false);
      const timeout = setTimeout(expire, 45_000);
      function finish(approved: boolean) {
        clearTimeout(timeout);
        signal.removeEventListener("abort", expire);
        confirmation = undefined;
        resolve(approved);
      }
      confirmation = { id, decide: finish };
      signal.addEventListener("abort", expire, { once: true });
    });
  }

  async function run(call: Call, signal: AbortSignal): Promise<ToolResult> {
    const { call_id: id, name, arguments: raw } = call;
    const expression = name === "calculator" ? calculation(raw) : "";
    const show = (status: Activity["status"], detail: string) => update({ id, name, status, detail });
    show("Running", name === "currency_exchange" ? "Checking the exchange rate…" : expression || "Checking request…");
    try {
      let result = await post({ name, arguments: raw }, signal);
      signal.throwIfAborted();
      if ("ticket" in result) {
        const { location, ticket } = result;
        const choice = ask(id, signal);
        show("Confirm", location);
        const approved = await choice;
        signal.throwIfAborted();
        show("Running", approved ? location : "Declining…");
        result = await post({ ticket, approved }, signal);
        signal.throwIfAborted();
        if (!approved) {
          show("Declined", location);
          return { error: "Weather lookup declined. Do not retry." };
        }
        if ("ticket" in result) throw new Error("Unexpected second approval");
      }
      const detail = summary(result);
      if ("error" in result) show("Failed", detail);
      else if (typeof result.value === "object" && "convertedAmount" in result.value) {
        update({ id, name, status: "Done", detail, conversion: result.value });
      }
      else if (result.expression && result.steps) {
        update({ id, name, status: "Done", detail: result.expression + " = " + detail, steps: result.steps });
      } else show("Done", expression ? expression + " = " + detail : detail);
      return result;
    } catch {
      if (signal.aborted) {
        show("Cancelled", "Request interrupted");
        return { error: "Request interrupted." };
      }
      const error = "Tool request failed. Try again.";
      show("Failed", error);
      return { error };
    }
  }
  return { decide, run };
}

import { zodResponsesFunction } from "openai/helpers/zod";
import { z } from "zod";
import type { ToolResult } from "../../../lib/toolTypes.ts";
import { parseToolArguments } from "./tool-arguments.ts";

const currencyCode = z.string().regex(/^[A-Za-z]{3}$/).describe("Three-letter currency code, e.g. AUD.");
const argumentsSchema = z.strictObject({
  amount: z.number(),
  from: currencyCode.describe("Currency of the supplied amount, e.g. AUD."),
  to: currencyCode.describe("Currency to convert into, e.g. USD."),
});

export const currencyTool = zodResponsesFunction({
  name: "currency_exchange",
  description: "Convert an amount between currencies using the latest published reference rate. Ask for clarification if the currencies are ambiguous. Return the converted amount and rate date.",
  parameters: argumentsSchema,
});

const rateSchema = z.object({
  date: z.iso.date(),
  base: z.string(),
  quote: z.string(),
  rate: z.number().positive(),
});

export async function convertCurrency(rawArguments: string, requestSignal?: AbortSignal): Promise<ToolResult> {
  const parsed = parseToolArguments(rawArguments, argumentsSchema,
    "Provide a numeric amount and two three-letter currency codes in from and to.");
  if ("error" in parsed) return parsed;

  const { amount } = parsed.data;
  const from = parsed.data.from.toUpperCase();
  const to = parsed.data.to.toUpperCase();
  if (from === to) {
    if (!Intl.supportedValuesOf("currency").includes(from)) return { error: "Unrecognised currency code: " + from };
    return { value: { amount, from, to, convertedAmount: amount, rate: 1, rateDate: null, source: null } };
  }

  const timeout = AbortSignal.timeout(10000);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  try {
    const response = await fetch(`https://api.frankfurter.dev/v2/rate/${from}/${to}`, { signal, cache: "no-store" });
    if (response.status === 404 || response.status === 422) {
      return { error: `Frankfurter has no reference rate for ${from} to ${to}. Check the currency codes.` };
    }
    if (!response.ok) throw new Error("Rate service unavailable.");

    const quote = rateSchema.parse(await response.json());
    if (quote.base !== from || quote.quote !== to) return { error: "The provider returned a rate for a different currency pair." };

    const total = amount * quote.rate;
    if (!Number.isFinite(total)) return { error: "The converted amount exceeds the numeric range." };
    // Round in the target currency's minor units (e.g. cents for USD, whole yen for JPY).
    const digits = new Intl.NumberFormat("en", { style: "currency", currency: to }).resolvedOptions().maximumFractionDigits;
    const convertedAmount = Number(new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, useGrouping: false }).format(total));
    return { value: { amount, from, to, convertedAmount, rate: quote.rate, rateDate: quote.date, source: "Frankfurter" } };
  } catch {
    requestSignal?.throwIfAborted();
    return { error: timeout.aborted
      ? "The exchange rate lookup timed out. Please try again later."
      : "The exchange rate is unavailable from Frankfurter. Please try again later." };
  }
}

import type { Activity } from "../lib/toolTypes.ts";

// Word error rate = minimum insertions, deletions and substitutions / reference words.
export function wordErrors(reference: string, transcript: string) {
  const words = (s: string) => s.toLowerCase().replace(/[’']/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const expected = words(reference);
  const actual = words(transcript);
  let previous = Array.from({ length: actual.length + 1 }, (_, i) => i);
  for (const word of expected) {
    const row = [previous[0] + 1];
    actual.forEach((value, i) => {
      row.push(Math.min(row[i] + 1, previous[i + 1] + 1, previous[i] + Number(word !== value)));
    });
    previous = row;
  }
  return { errors: previous[actual.length], words: expected.length };
}

export function percentile(values: number[], p: number) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}

// Repeatable white noise with a target signal-to-noise ratio over the entire clip.
export function noisy(input: Float32Array, snrDb: number) {
  const rms = Math.sqrt(input.reduce((sum, n) => sum + n * n, 0) / input.length);
  const gain = rms * Math.sqrt(3) / 10 ** (snrDb / 20);
  let seed = 117;
  return input.map(n => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const mixed = n + (seed / 2 ** 31 - 1) * gain;
    return Math.min(1, Math.max(-1, mixed));
  });
}

// Score the first attempt as well as eventual success. A wrong operation
// followed by a correction should not get full credit.
const math: Record<string, string> = {
  multiply: "17 × 23 = 391", divide: "84 ÷ 7 = 12",
  add: "37 + 45 = 82", subtract: "50 − 19 = 31",
  prior: "25000 + 10 = 25010",
  compound: "45000 + 10 + 5 + 1000 × 10 = 55015",
  ordering: "45000 + 10 + 5 + 1000 × 10 = 55015",
  base: "25 × 4 = 100", thousand: "25000 × 4 = 100000", clarify: "25000 × 4 = 100000",
  shorthand: "25000 ÷ 5 = 5000", replace: "25000 ÷ 10 = 2500", million: "1500000 − 25000 = 1475000",
};

const conversions: Record<string, [number, string]> = {
  aussie: [100, "JPY"], largeAmount: [25000, "USD"], newTarget: [25000, "EUR"],
};

export function scoreTool(name: string, calls: Activity[]) {
  function matches(call: Activity) {
    if (name in conversions) {
      const [amount, to] = conversions[name];
      const quote = call.conversion;
      return call.name === "currency_exchange" && call.status === "Done" && !!quote &&
        quote.amount === amount && quote.from === "AUD" && quote.to === to && !!quote.rateDate &&
        Math.abs(quote.convertedAmount - amount * quote.rate) <= (to === "JPY" ? .500001 : .005001);
    }
    if (name === "decline") return call.name === "weather" && call.status === "Declined" && /^London\b/i.test(call.detail);
    if (name === "weather") return call.name === "weather" && call.status === "Done" && /^Sydney\b/i.test(call.detail);
    if ((name === "compound" || name === "ordering") && call.steps?.[0] !== "1,000 × 10 = 10,000") return false;
    return call.name === "calculator" && call.status === "Done" && call.detail.replaceAll(",", "") === math[name];
  }
  if (!(name in math) && !(name in conversions) && name !== "decline" && name !== "weather") {
    return calls.length ? "unexpected" : "none";
  }
  if (!calls.length || !calls.some(matches)) return "miss";
  if (!matches(calls[0])) return "corrected";
  return calls.length === 1 ? "pass" : "extra";
}

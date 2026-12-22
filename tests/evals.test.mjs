import test from "node:test";
import assert from "node:assert/strict";
import { noisy, percentile, wordErrors } from "../evals/metrics.ts";

test("word errors include insertions, deletions and substitutions, ignoring punctuation and case", () => {
  assert.deepEqual(wordErrors("It’s blue!", "ITS blue"), { errors: 0, words: 2 });
  assert.deepEqual(wordErrors("the blue bike", "the main bike"), { errors: 1, words: 3 });
  assert.equal(wordErrors("blue bike", "a blue bike").errors, 1);
  assert.equal(wordErrors("blue bike", "").errors, 2);
  assert.equal(wordErrors("a", "a b c").errors, 2);
});

test("latency percentiles use nearest rank and do not change turn order", () => {
  const times = [3000, 1500, 2000];
  assert.equal(percentile(times, .5), 2000);
  assert.equal(percentile(times, .95), 3000);
  assert.equal(percentile([], .5), undefined);
  assert.equal(times[0], 3000);
});

test("noise is deterministic and close to the requested power ratio without clipping", () => {
  const original = new Float32Array(24000).fill(.1);
  const mixed = noisy(original, 8);
  assert.deepEqual(mixed, noisy(original, 8));
  const power = mixed.reduce((sum, n) => sum + (n - .1) ** 2, 0) / mixed.length;
  assert.ok(Math.abs(10 * Math.log10(.01 / power) - 8) < .1);
});

test("tool grades flag corrected operations, missing calls and inappropriate weather lookups", async () => {
  const { scoreTool } = await import("../evals/metrics.ts");
  const correct = { name: "calculator", status: "Done", detail: "37 + 45 = 82" };
  assert.equal(scoreTool("add", [correct]), "pass");
  assert.equal(scoreTool("add", [{ ...correct, detail: "37 × 45 = 1665" }, correct]), "corrected");
  assert.equal(scoreTool("add", []), "miss");
  assert.equal(scoreTool("recall", [correct]), "unexpected");
  assert.equal(scoreTool("decline", [{ name: "weather", status: "Done", detail: "London, England" }]), "miss");
  assert.equal(scoreTool("decline", [{ name: "weather", status: "Declined", detail: "London, England" }]), "pass");
});

test("a correct total cannot hide an incorrect first operation", async () => {
  const { scoreTool } = await import("../evals/metrics.ts");
  const match = { name: "calculator", status: "Done", detail: "45,000 + 10 + 5 + 1,000 × 10 = 55,015" };
  assert.equal(scoreTool("ordering", [{ ...match, steps: ["45,000 + 10 = 45,010"] }]), "miss");
  assert.equal(scoreTool("ordering", [{ ...match, steps: ["1,000 × 10 = 10,000"] }]), "pass");
});

test("currency grading checks the amount, direction, date and rounding rather than a fixed rate", async () => {
  const { scoreTool } = await import("../evals/metrics.ts");
  const quote = { amount: 25000, from: "AUD", to: "EUR", convertedAmount: 15000, rate: .6, rateDate: "2026-12-21" };
  const grade = patch => scoreTool("newTarget", [{ name: "currency_exchange", status: "Done", conversion: { ...quote, ...patch } }]);
  assert.equal(grade({}), "pass");
  for (const patch of [{ amount: 25 }, { to: "USD" }, { from: "EUR" }, { convertedAmount: 15001 }, { rateDate: null }]) {
    assert.equal(grade(patch), "miss");
  }
  assert.equal(scoreTool("ambiguousDollars", []), "none");
  assert.equal(scoreTool("ambiguousDollars", [{ name: "currency_exchange" }]), "unexpected");
});

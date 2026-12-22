import test from "node:test";
import assert from "node:assert/strict";
import { scaleCorrection } from "../lib/numberCorrection.ts";

const base = { a: 25, b: 4, operation: "multiply" };
test("a scale correction only replaces the uniquely matching operand", () => {
  for (const phrase of ["twenty-five thousand.", "twenty five K", "25k", "25,000", "25000",
    "No, I meant 25 thousand.", "Sorry, twenty-five grand"]) {
    assert.deepEqual(scaleCorrection(base, phrase), { ...base, a: 25000 }, phrase);
  }
  const right = { operation: "divide", a: 100000, b: 25 };
  assert.deepEqual(scaleCorrection(right, "25 thousand"), { ...right, b: 25000 });
  assert.deepEqual(scaleCorrection({ ...base, a: 25000 }, "I said twenty-five."), base);
  assert.deepEqual(scaleCorrection({ ...base, a: 1.5 }, "1.5 million"), { ...base, a: 1500000 });
});

test("ambiguous corrections and unrelated requests never silently change the calculation", () => {
  assert.equal(scaleCorrection({ ...base, b: 25 }, "25K"), "ambiguous");
  for (const phrase of ["25", "42 thousand", "25,00", "25 thousand kilometres", "What is 25K?",
    "25,000 plus nine", "Don't use twenty-five thousand", "25K divided by five", "-25,000"]) {
    assert.equal(scaleCorrection(base, phrase), undefined, phrase);
  }
});

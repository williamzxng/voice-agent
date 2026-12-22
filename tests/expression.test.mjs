import test from "node:test";
import assert from "node:assert/strict";
import { parseExpression } from "../lib/expression.ts";
import { calculate } from "../app/api/tools/calculator.ts";
import { orderTurns } from "../evals/cases.ts";

function compute(text) {
  return calculate(JSON.stringify({ expression: parseExpression(text) }));
}

test("the full spoken expression starts with multiplication, even when addition comes first in speech", () => {
  const expected = {
    expression: "45,000 + 10 + 5 + 1,000 × 10", value: 55015,
    steps: ["1,000 × 10 = 10,000", "45,000 + 10 = 45,010", "45,010 + 5 = 45,015", "45,015 + 10,000 = 55,015"],
  };
  for (const text of [orderTurns[1][1], "45,000 + 10 + 5 + 1,000 × 10", "What's 45 thousand plus ten plus five plus 1,000 multiplied by 10?"]) {
    assert.deepEqual(compute(text), expected);
  }
});

test("brackets override precedence and equal priority operators run left to right", () => {
  for (const [text, answer] of [
    ["(45,000 + 10 + 5 + 1,000) × 10", 460150],
    ["open bracket two plus three close bracket times four", 20],
    ["2 × (3 + (5 - 1))", 14],
    ["48 divided by 6 times 2", 16],
    ["10 minus 5 plus 3", 8],
    ["2 + 3 * 4 - 6 / 2", 11],
  ]) assert.equal(compute(text).value, answer, text);
});

test("invalid syntax, oversized inputs and division by zero cannot produce a result", () => {
  for (const expression of [
    [1, "÷", 0], [2, "+", "(", 4, "−", 1], [2, 4, "×", 6], [3, "×", "×", 7],
    [2, "×", 1e308], [1, "+", "process.exit()"], Array(65).fill(1),
  ]) assert.ok(calculate(JSON.stringify({ expression })).error);
  assert.equal(parseExpression("ten plus three and then multiply the entire sum by five"), undefined);
});

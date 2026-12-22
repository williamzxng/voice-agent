import { z } from "zod";
import { displayExpression, formatNumber, type Token } from "../../../lib/expression.ts";
import type { ToolResult } from "../../../lib/toolTypes.ts";

export const expressionSchema = z.strictObject({
  expression: z.array(z.union([z.number(), z.enum(["+", "−", "×", "÷", "(", ")"])])).min(3).max(63),
});

// Evaluate the innermost group first. Within each group, reduce pairs in
// two passes, left to right within each precedence level.
export function evaluateExpression(expression: Token[]): ToolResult {
  const tokens = [...expression];
  const steps: string[] = [];
  const invalid = { error: "Please repeat the full expression and say where any brackets go." };
  while (tokens.length > 1) {
    const open = tokens.lastIndexOf("(");
    const close = open < 0 ? tokens.length : tokens.indexOf(")", open);
    if (close < 0) return invalid;
    const group = tokens.slice(open + 1, close);
    if (group.length % 2 !== 1 || group.some((t, i) =>
      i % 2 === 0 ? typeof t !== "number" : typeof t === "number" || t === "(" || t === ")"
    )) return invalid;

    for (const operators of ["×÷", "+−"]) {
      for (let i = 1; i < group.length;) {
        const op = group[i];
        const a = group[i - 1], b = group[i + 1];
        if (typeof op !== "string" || typeof a !== "number" || typeof b !== "number") return invalid;
        if (!operators.includes(op)) { i += 2; continue; }
        if (op === "÷" && b === 0) return { error: "Division by zero is undefined." };
        const value = op === "×" ? a * b : op === "÷" ? a / b : op === "+" ? a + b : a - b;
        if (!Number.isFinite(value)) return { error: "The result exceeds the numeric range." };
        steps.push(displayExpression([a, op, b]) + " = " + formatNumber(value));
        group.splice(i - 1, 3, value);
      }
    }
    if (open < 0) tokens.splice(0, tokens.length, group[0]);
    else tokens.splice(open, close - open + 1, group[0]);
  }
  const value = tokens[0];
  if (typeof value !== "number" || !steps.length) return invalid;
  return { value, expression: displayExpression(expression), steps };
}

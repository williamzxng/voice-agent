import { zodResponsesFunction } from "openai/helpers/zod";
import { evaluateExpression, expressionSchema } from "./expression.ts";
import { z } from "zod";
import { parseToolArguments } from "./tool-arguments.ts";
import type { ToolResult } from "../../../lib/toolTypes.ts";

const argumentsSchema = z.strictObject({
  operation: z.enum(["add", "subtract", "multiply", "divide"]),
  a: z.number().describe("Left operand as a full number, including any scale like thousand or million."),
  b: z.number().describe("Right operand as a full number, including any scale like thousand or million."),
});

export const calculatorTool = zodResponsesFunction({
  name: "calculator",
  description: "Calculate a + b, a - b, a × b or a ÷ b. For multi-step arithmetic, respect parentheses, then multiplication and division left to right, then addition and subtraction left to right.",
  parameters: argumentsSchema,
});

export function calculate(rawArguments: string): ToolResult {
  const parsed = parseToolArguments(rawArguments, z.union([argumentsSchema, expressionSchema]),
    "Provide an operation (add, subtract, multiply or divide) and two finite numbers, a and b.");
  if ("error" in parsed) return parsed;

  if ("expression" in parsed.data) return evaluateExpression(parsed.data.expression);
  const { operation, a, b } = parsed.data;
  const symbols = { add: "+", subtract: "−", multiply: "×", divide: "÷" } as const;
  const result = evaluateExpression([a, symbols[operation], b]);
  return "error" in result ? result : { value: result.value };
}

import { calculatorTool } from "./calculator.ts";
import { currencyTool } from "./currency.ts";
import { weatherTool } from "./weather.ts";

// Reuse the agentic chatbot's Zod schemas, passing only Realtime fields.
export const tools = [calculatorTool, currencyTool, weatherTool].map(({ name, description, parameters }) => ({
  type: "function" as const, name, description: description ?? undefined, parameters,
}));

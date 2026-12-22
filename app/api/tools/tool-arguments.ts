import type { ZodType } from "zod";

// Function-call arguments arrive as a JSON string, even when the model used a strict schema.
export function parseToolArguments<T>(
  raw: string, schema: ZodType<T>, invalidMessage: string,
): { data: T } | { error: string } {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return { error: "Arguments must be valid JSON." };
  }

  const parsed = schema.safeParse(input);
  return parsed.success ? { data: parsed.data } : { error: invalidMessage };
}

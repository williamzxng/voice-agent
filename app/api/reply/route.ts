import { contextLength, type Message } from "../../../lib/voice.ts";
import { problem, runStage } from "../server.ts";

function isMessage(value: unknown): value is Message {
  if (!value || typeof value !== "object") return false;
  return "role" in value && (value.role === "user" || value.role === "assistant")
    && "content" in value && typeof value.content === "string"
    && !!value.content.trim() && value.content.length <= 8000;
}

export async function POST(request: Request) {
  return runStage(request, "Reply generation", async (client) => {
    const body = await request.json().catch(() => null);
    const messages = body?.messages;
    if (!Array.isArray(messages) || messages.length > contextLength ||
        !messages.every(isMessage) || messages.at(-1)?.role !== "user") {
      return problem("Invalid conversation. Start a new chat and try again.");
    }

    const response = await client.responses.create({
      model: "gpt-6-luna",
      store: false,
      reasoning: { effort: "none" },
      instructions: "You are a helpful voice assistant. Respond naturally in the user's language. Use one to three short sentences suitable for reading aloud. Avoid markdown, lists and emojis.",
      input: messages.map(({ role, content }) => ({ role, content })),
      max_output_tokens: 240,
    }, { signal: request.signal });

    const text = response.output_text.trim();
    if (!text) return problem("No reply was generated. Try asking again.", 502);
    return Response.json({ text });
  });
}

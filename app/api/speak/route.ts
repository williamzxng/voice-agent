import { voices } from "../../../lib/voice.ts";
import { problem, runStage } from "../server.ts";
import { synthesize } from "./synthesize.ts";

export async function POST(request: Request) {
  return runStage(request, "Voice generation", async (client) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.text !== "string" || !body.text.trim() ||
        body.text.length > 4000 || !voices.includes(body.voice)) {
      return problem("Choose a voice and provide a short reply.");
    }

    const audio = await synthesize(client, body.text, body.voice, request.signal);
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/pcm" } });
  });
}

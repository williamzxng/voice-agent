import { maxAudioBytes } from "../../../lib/voice.ts";
import { problem, runStage } from "../server.ts";

export async function POST(request: Request) {
  return runStage(request, "Transcription", async (client) => {
    if (Number(request.headers.get("content-length")) > maxAudioBytes + 4096) {
      return problem("Try a shorter recording.", 413);
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("audio");
    if (!(file instanceof File) || !file.size) {
      return problem("No audio received. Hold the button while speaking.");
    }
    if (file.size > maxAudioBytes) return problem("Try a shorter recording.", 413);
    if (!/^audio\/(webm|mp4|ogg|wav)(;|$)/i.test(file.type)) {
      return problem("Unsupported recording format. Try another browser.", 415);
    }

    const transcript = await client.audio.transcriptions.create(
      { model: "gpt-transcribe", file },
      { signal: request.signal },
    );
    const text = transcript.text.trim();
    if (!text) return problem("No speech heard. Move closer to your mic and try again.", 422);
    return Response.json({ text });
  });
}

import type { RealtimeServerEvent } from "openai/resources/realtime/realtime";
import type { Message } from "./voice.ts";

export type Line = Message & { id: string; responseId?: string; interrupted?: boolean };

// One spoken response may have several caption items generated ahead of playback.
// Replace the whole group with one marker instead of guessing the last word heard.
export function markInterrupted(lines: Line[], responseId: string) {
  const first = lines.find(line => line.responseId === responseId);
  if (!first) return lines;
  return lines
    .filter(line => line.responseId !== responseId || line === first)
    .map(line => line === first ? { ...line, content: "", interrupted: true } : line);
}

// Input transcription can finish after the answer starts. Reserve the user's
// place on commit, then update the same line by item ID as text arrives.
export function liveTranscript(lines: Line[], event: RealtimeServerEvent): Line[] {
  function write(id: string, role: Message["role"], content: string, append = false) {
    const previous = lines.find(line => line.id === id);
    if (!previous) {
      const responseId = "response_id" in event ? event.response_id : undefined;
      return [...lines, { id, role, content, responseId }];
    }
    const text = append ? previous.content + content : content;
    return lines.map(line => line.id === id ? { ...line, content: text } : line);
  }

  switch (event.type) {
    case "input_audio_buffer.committed":
      return lines.some(line => line.id === event.item_id) ? lines : write(event.item_id, "user", "");
    case "conversation.item.input_audio_transcription.delta":
      return write(event.item_id, "user", event.delta ?? "", true);
    case "conversation.item.input_audio_transcription.completed":
      return write(event.item_id, "user", event.transcript.trim() || "No speech recognised.");
    case "conversation.item.input_audio_transcription.failed":
      return write(event.item_id, "user", "Transcript unavailable.");
    case "response.output_audio_transcript.delta":
      return write(event.item_id, "assistant", event.delta, true);
    case "response.output_audio_transcript.done":
      return write(event.item_id, "assistant", event.transcript);
    default:
      return lines;
  }
}

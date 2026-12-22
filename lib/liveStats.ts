import type { RealtimeServerEvent } from "openai/resources/realtime/realtime";

// USD per million tokens for gpt-realtime-2.1-mini, and per minute for
// gpt-live-transcribe. Review alongside the model IDs when upgrading.
// https://developers.openai.com/api/docs/pricing
const rates = { audioIn: 10, textIn: 0.60, audioOut: 20, textOut: 2.40,
  cachedAudio: 0.30, cachedText: 0.06, captionsPerMinute: 0.017 };

export const limits = [1, 5, 10, 15, 30] as const;
export type Limit = typeof limits[number];

export type Stats = {
  responses: number;
  input: number;
  cached: number;
  output: number;
  captionSeconds: number;
  modelCost: number;
  captionCost: number;
  partial: boolean;
  timedTurns: number;
  lastMs?: number;
  averageMs?: number;
  pauseMs?: number;
};

export const emptyStats: Stats = {
  responses: 0, input: 0, cached: 0, output: 0, captionSeconds: 0,
  modelCost: 0, captionCost: 0, partial: false, timedTurns: 0,
};

export function createStats(report: (stats: Stats) => void) {
  const stats = { ...emptyStats };
  const seen = new Set<string>();
  let pending: { voice: number; commit: number } | undefined;

  function usage(event: RealtimeServerEvent) {
    if (event.type === "response.done") {
      const id = event.response.id ?? event.event_id;
      if (!id || seen.has(id)) return;
      seen.add(id);
      stats.responses++;
      const u = event.response.usage;
      const input = u?.input_token_details;
      const output = u?.output_token_details;
      const cached = input?.cached_tokens_details;
      const audio = input?.audio_tokens ?? 0;
      const text = input?.text_tokens ?? 0;
      const outAudio = output?.audio_tokens ?? 0;
      const outText = output?.text_tokens ?? 0;
      const cachedAudio = Math.min(audio, cached?.audio_tokens ?? 0);
      const cachedText = Math.min(text, cached?.text_tokens ?? 0);

      stats.input += u?.input_tokens ?? audio + text;
      stats.output += u?.output_tokens ?? outAudio + outText;
      stats.cached += input?.cached_tokens ?? cachedAudio + cachedText;
      // Cache hits are already included in the input counts.
      stats.modelCost += (
        (audio - cachedAudio) * rates.audioIn + cachedAudio * rates.cachedAudio +
        (text - cachedText) * rates.textIn + cachedText * rates.cachedText +
        outAudio * rates.audioOut + outText * rates.textOut
      ) / 1_000_000;
      if (!u || (u.input_tokens ?? 0) !== audio + text ||
          (u.output_tokens ?? 0) !== outAudio + outText ||
          (input?.cached_tokens ?? 0) !== cachedAudio + cachedText) stats.partial = true;
    } else if (event.type === "conversation.item.input_audio_transcription.completed") {
      if (seen.has(event.item_id)) return;
      seen.add(event.item_id);
      if (event.usage?.type === "duration") {
        stats.captionSeconds += event.usage.seconds;
        stats.captionCost = stats.captionSeconds * rates.captionsPerMinute / 60;
      } else stats.partial = true;
    } else return;
    report({ ...stats });
  }

  // Count the first audible remote signal just once, even for a tool call
  // with a spoken introduction and a second response containing the answer.
  function speechEnded(voice: number, commit: number) {
    pending = { voice, commit };
  }

  function audioReceived(now: number) {
    if (!pending) return;
    stats.lastMs = Math.max(0, now - pending.voice);
    stats.pauseMs = pending.commit - pending.voice;
    stats.averageMs = ((stats.averageMs ?? 0) * stats.timedTurns + stats.lastMs) / (stats.timedTurns + 1);
    stats.timedTurns++;
    pending = undefined;
    report({ ...stats });
  }

  return { usage, speechEnded, audioReceived, resetTurn: () => { pending = undefined; } };
}

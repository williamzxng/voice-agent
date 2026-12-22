import test from "node:test";
import assert from "node:assert/strict";
import { createStats } from "../lib/liveStats.ts";

test("cached tokens, cancelled turns and input captions are each priced once", () => {
  let stats;
  const tracker = createStats(value => { stats = value; });
  const usage = {
    input_tokens: 150, output_tokens: 35,
    input_token_details: { audio_tokens: 100, text_tokens: 50, cached_tokens: 50,
      cached_tokens_details: { audio_tokens: 40, text_tokens: 10 } },
    output_token_details: { audio_tokens: 30, text_tokens: 5 },
  };
  for (const id of ["cancelled", "done", "done"]) {
    tracker.usage({ type: "response.done", response: { id, status: id, usage } });
    tracker.usage({ type: "conversation.item.input_audio_transcription.completed",
      item_id: "question", usage: { type: "duration", seconds: 15 } });
  }
  assert.equal(stats.partial, false);
  assert.equal(stats.responses, 2);
  assert.equal(stats.cached, 100);
  assert.equal(stats.input, 300);
  assert.equal(stats.output, 70);
  assert.ok(Math.abs(stats.modelCost - 2 * (600 + 24 + 12 + .6 + 600 + 12) / 1e6) < 1e-10);
  assert.equal(stats.captionCost, .017 / 4);
});

test("incomplete usage is marked and stale or repeated audio cannot skew latency", () => {
  let stats;
  const tracker = createStats(value => { stats = value; });
  tracker.usage({ type: "response.done", response: { id: "no-usage" } });
  assert.equal(stats.partial, true);
  tracker.speechEnded(0, 850);
  tracker.resetTurn();
  tracker.audioReceived(1200);
  assert.equal(stats.timedTurns, 0);
  tracker.speechEnded(2000, 2850);
  tracker.audioReceived(3100);
  tracker.audioReceived(3200);
  tracker.speechEnded(4000, 4850);
  tracker.audioReceived(5500);
  assert.equal(stats.timedTurns, 2);
  assert.equal(stats.averageMs, 1300);
});

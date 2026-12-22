// Send paired WAVs to the same local endpoint used by push-to-talk.
import { readFileSync } from "node:fs";
import { phrases, speakers } from "./cases.ts";
import { noisy, percentile, wordErrors } from "./metrics.ts";
import { pcmFloats } from "../lib/audio.ts";

function wav(samples) {
  const size = samples.length * 2;
  const bytes = Buffer.alloc(44 + size);
  bytes.write("RIFF"); bytes.writeUInt32LE(36 + size, 4);
  bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(48000, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(size, 40);
  samples.forEach((v, i) => bytes.writeInt16LE(Math.min(32767, Math.round(v * 32768)), 44 + i * 2));
  return new Blob([bytes], { type: "audio/wav" });
}

const port = Number(process.argv[2] ?? 3001);
const levels = process.argv[3] ? [Number(process.argv[3])] : [null, 8, -5];
const results = [];
async function check(i, j, db) {
  const pcm = readFileSync(".eval-cache/phrase-" + i + "-" + j + ".pcm");
  const samples = pcmFloats(Uint8Array.from(pcm).buffer);
  const body = new FormData();
  body.set("audio", wav(db === null ? samples : noisy(samples, db)), "sample.wav");
  const start = performance.now();
  const response = await fetch("http://127.0.0.1:" + port + "/api/transcribe", {
    method: "POST", body, signal: AbortSignal.timeout(55000),
  });
  const result = await response.json();
  const ms = Math.round(performance.now() - start);
  const score = wordErrors(phrases[j], result.text ?? "");
  console.log(speakers[i][0], db === null ? "clean" : db + "dB", ms, score, result.text ?? result.error);
  if (!response.ok) process.exitCode = 1;
  results.push({ db, ms, ...score, failed: !response.ok });
}
for (const i of speakers.keys()) {
  for (const j of phrases.keys()) await Promise.all(levels.map(db => check(i, j, db)));
}
for (const db of levels) {
  const rows = results.filter(r => r.db === db);
  const total = key => rows.reduce((sum, row) => sum + Number(row[key]), 0);
  console.log({ db, failures: total("failed"), edits: total("errors"), words: total("words"),
    wer: total("errors") / total("words"), medianMs: percentile(rows.map(r => r.ms), .5) });
}

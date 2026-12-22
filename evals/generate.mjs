// Explicit opt-in. AI-generated test speech only. No recordings or user data.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import OpenAI from "openai";
import { synthesize } from "../app/api/speak/synthesize.ts";
import { phrases, speakers, turns, numberTurns, orderTurns, currencyTurns } from "./cases.ts";

mkdirSync(".eval-cache", { recursive: true });
const queue = speakers.flatMap(([accent, voice], i) =>
  phrases.map((text, j) => ({ name: "phrase-" + i + "-" + j, accent, voice, text })));
[...turns, ...numberTurns, ...orderTurns, ...currencyTurns].forEach(([name, text], i) => {
  const [accent, voice] = speakers[i % speakers.length];
  queue.push({ name, text, accent, voice });
});
const client = new OpenAI({ maxRetries: 0 });
async function worker() {
  while (queue.length) {
    const { name, text, accent, voice } = queue.shift();
    const path = ".eval-cache/" + name + ".pcm";
    if (existsSync(path)) continue;
    try {
      const pcm = await synthesize(client, text, voice, AbortSignal.timeout(45_000), accent);
      writeFileSync(path, pcm);
      console.log(name, (pcm.length / 48000).toFixed(2) + "s");
    } catch {
      console.error("Failed to generate " + name + ". Rerun to retry missing files.");
      process.exitCode = 1;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);

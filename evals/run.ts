import { turns, numberTurns, orderTurns, currencyTurns } from "./cases.ts";
import { noisy, percentile, scoreTool } from "./metrics.ts";
import { record, play, pcmFloats } from "../lib/audio.ts";
import { connectRealtime, offline } from "../lib/realtime.ts";
import { runPipeline } from "../lib/pipeline.ts";
import type { Message } from "../lib/voice.ts";

const log = (text: string) => { document.querySelector("pre")!.textContent += text + "\n"; };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const button = (id: string) => document.querySelector<HTMLButtonElement>("#" + id)!;

async function clip(ctx: AudioContext, name: string) {
  const response = await fetch(name + ".pcm");
  if (!response.ok) throw new Error("Missing fixture " + name);
  const raw = pcmFloats(await response.arrayBuffer());
  const buffer = ctx.createBuffer(1, raw.length, 24000);
  buffer.copyToChannel(name === "noise" ? noisy(raw, 8) : raw, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

function silent(ctx: AudioContext) {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.connect(ctx.destination);
  return gain;
}

async function cascade(signal: AbortSignal) {
  const ctx = new AudioContext();
  const output = silent(ctx);
  let history: Message[] = [];
  signal.addEventListener("abort", () => void ctx.close(), { once: true });
  try {
    await ctx.resume();
    for (const name of ["memory", "recall"]) {
      const audio = await clip(ctx, name);
      const input = ctx.createMediaStreamDestination();
      audio.connect(input);
      audio.connect(output);
      const capture = record(ctx, input.stream, () => {});
      audio.start(ctx.currentTime + .2);
      audio.onended = capture.stop;
      const file = await capture.done;
      const start = performance.now();
      const bytes = await runPipeline({
        file, history, voice: "marin", signal, update: messages => { history = messages; },
        report: (stage, ms) => log(stage + " " + Math.round(ms) + " ms"),
      });
      let peak = 0;
      const playback = play(ctx, bytes, level => { peak = Math.max(peak, level); }, output);
      log(name + " " + history.slice(-2).map(m => m.content).join(" → ") +
        " (" + Math.round(performance.now() - start) + " ms after capture)");
      await playback;
      if (!peak) throw new Error("Silent playback");
      log("Playback completed. Peak " + peak.toFixed(2));
    }
  } finally {
    if (ctx.state !== "closed") await ctx.close();
  }
}

async function live(signal: AbortSignal, mode: "general" | "numbers" | "order" | "currency" = "general") {
  let state = offline;
  let ctx: AudioContext;
  let bus: GainNode;
  const times: number[] = [];
  const grades: string[] = [];
  const session = connectRealtime("marin", value => { state = value; }, mode === "general" ? "Concise" : "Friendly", {
    minutes: 5,
    input(context) {
      ctx = context;
      bus = ctx.createGain();
      bus.connect(silent(ctx));
      return bus;
    },
  });
  signal.addEventListener("abort", () => session.end(), { once: true });
  async function waitFor(test: () => boolean, timeout = 55000) {
    const start = performance.now();
    while (!test()) {
      signal.throwIfAborted();
      if (state.endedAt || performance.now() - start > timeout) {
        log("Last reply: " + state.lines.at(-1)?.content + " Last tool: " + state.activity.at(-1)?.detail);
        throw new Error(state.error || "Stopped while " + state.state);
      }
      await sleep(50);
    }
  }
  const decided = new Set<string>();
  try {
    await waitFor(() => state.state === "Listening");
    log("Connected in " + Math.round(state.elapsed!) + " ms");
    await sleep(600);
    const scripts = { general: turns, numbers: numberTurns, order: orderTurns, currency: currencyTurns };
    for (const [name] of scripts[mode]) {
      const before = state;
      log("Sending " + name);
      const source = await clip(ctx!, name);
      source.connect(bus!);
      const start = performance.now();
      source.start();
      await waitFor(() => state.state === "Speech detected", 10000);
      if (name === "interrupt" || name === "ordering") {
        log("Speech detected after " + Math.round(performance.now() - start) +
          " ms. Interrupted marker " + state.lines.some(line => line.interrupted));
      }
      await waitFor(() => {
        const latest = state.activity.at(-1);
        if (latest?.status === "Confirm" && !decided.has(latest.id)) {
          decided.add(latest.id);
          const approve = name === "weather" && /^Sydney(, (NSW|New South Wales))?(, Australia)?$/i.test(latest.detail);
          log((approve ? "Approved " : "Declined ") + latest.detail);
          session.decide(latest.id, approve);
        }
        return (name === "story" || name === "compound") ? state.state === "Speaking" : state.state === "Listening";
      });
      if (name === "story" || name === "compound") await sleep(950);
      else await sleep(350);
      const ms = state.stats.timedTurns > before.stats.timedTurns ? state.stats.lastMs : undefined;
      if (ms !== undefined) times.push(Math.round(ms));
      const calls = state.activity.filter(a => !before.activity.some(b => a.id === b.id));
      log(state.lines.slice(before.lines.length).map(l => l.content).join(" → ") +
        " | " + (ms ? Math.round(ms) + " ms" : "no audio timing"));
      const grade = scoreTool(name, calls);
      if (grade !== "none") {
        grades.push(grade);
        log("Tool check " + grade);
      }
      for (const a of calls) {
        log(a.name + " " + a.status + " " + a.detail);
        if (a.conversion) log("Reference rate " + a.conversion.rate + " on " + a.conversion.rateDate);
        if (a.steps) log(a.steps.join(" → "));
      }
    }
  } finally {
    session.end();
    log("Exact tool outcomes " + grades.filter(g => g === "pass").length + (mode === "order" || mode === "currency" ? "/3" : "/6") + ". Unexpected turns " +
      grades.filter(g => g === "unexpected").length);
    log("Timed " + times.length + " p50 " + percentile(times, .5) + " ms p95 " + percentile(times, .95) +
      " ms. Estimated USD " + (state.stats.modelCost + state.stats.captionCost).toFixed(4));
  }
}

const runs: Record<string, (signal: AbortSignal) => Promise<void>> = {
  live, cascade,
  numbers: signal => live(signal, "numbers"),
  order: signal => live(signal, "order"),
  currency: signal => live(signal, "currency"),
};

for (const [id, run] of Object.entries(runs)) {
  button(id).onclick = async () => {
    const controller = new AbortController();
    for (const name of Object.keys(runs)) button(name).disabled = true;
    button("stop").disabled = false;
    button("stop").onclick = () => controller.abort();
    log("Starting " + id);
    try {
      await run(controller.signal);
      log("Finished " + id);
    } catch (error) {
      log("Failed " + id + " " + String(error));
    } finally {
      for (const name of Object.keys(runs)) button(name).disabled = false;
      button("stop").disabled = true;
    }
  };
}

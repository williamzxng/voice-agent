// Build a throwaway test page without adding an evaluation route to the app.
import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from "node:fs";
import { transpileModule, ModuleKind, ScriptTarget } from "typescript";
import { turns, numberTurns, orderTurns, currencyTurns } from "./cases.ts";

const root = "public/voice-eval/";
for (const dir of ["lib", "evals"]) mkdirSync(root + dir, { recursive: true });
for (const [name] of [...turns, ...numberTurns, ...orderTurns, ...currencyTurns]) copyFileSync(".eval-cache/" + name + ".pcm", root + name + ".pcm");
for (const file of ["evals/run", "evals/metrics", "evals/cases", "lib/realtime", "lib/audio",
  "lib/currencySpeech", "lib/liveStats", "lib/liveTurns", "lib/liveTranscript", "lib/liveTools", "lib/numberCorrection", "lib/expression", "lib/voice", "lib/vad", "lib/pipeline"]) {
  const source = readFileSync(file + ".ts", "utf8");
  const js = transpileModule(source, { compilerOptions: {
    module: ModuleKind.ESNext, target: ScriptTarget.ES2022, rewriteRelativeImportExtensions: true,
  } });
  writeFileSync(root + file + ".js", js.outputText);
}
writeFileSync(root + "run.html", `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Voice evaluation</title>
<style>body{max-width:940px;margin:4% auto;padding:1rem;font:16px system-ui;color:#500724;background:#fdf2f8}
button{padding:.7rem;margin:.3rem;font:inherit}pre{white-space:pre-wrap;line-height:1.6}</style>
<h1>Local voice evaluation</h1>
<p>Uses AI-generated clips and paid OpenAI calls. No microphone or audible playback.
Live declines London and allows one Sydney weather lookup via Open-Meteo.</p>
<button id="live">Run live conversation</button><button id="cascade">Run push to talk</button>
<button id="numbers">Run number corrections</button>
<button id="order">Run order of operations</button>
<button id="currency">Run currency conversions</button>
<button id="stop" disabled>Stop</button><pre></pre><script type="module" src="evals/run.js"></script></html>`);
console.log("Open /voice-eval/run.html on the local dev server. Run npm run eval:clean when finished.");

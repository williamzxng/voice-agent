import { Activity, ChevronDown, Clock3, DollarSign } from "lucide-react";
import { useEffect, useState } from "react";
import type { Connection } from "../lib/realtime";

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function time(ms?: number) {
  if (ms === undefined) return "—";
  return ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(2) + " s";
}

export function SessionStats({ connection }: { connection: Connection }) {
  const { stats, startedAt, endedAt, limit, elapsed } = connection;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === undefined || endedAt !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt, endedAt]);
  if (startedAt === undefined) return null;

  const seconds = Math.min(limit * 60, Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000)));
  const left = limit * 60 - seconds;
  const ended = endedAt !== undefined;
  const total = stats.modelCost + stats.captionCost;
  const details = [
    ["Duration", duration(seconds)],
    ["Connection setup", time(elapsed)],
    ["Average response", time(stats.averageMs)],
    ["Last pause", time(stats.pauseMs)],
    ["Timed turns", stats.timedTurns],
    ["Model responses", stats.responses],
    ["Input tokens", stats.input.toLocaleString("en-US")],
    ["Cached input", stats.cached.toLocaleString("en-US")],
    ["Output tokens", stats.output.toLocaleString("en-US")],
    ["Transcribed audio", stats.captionSeconds.toFixed(1) + " s"],
    ["Voice model", "$" + stats.modelCost.toFixed(4)],
    ["Transcription", "$" + stats.captionCost.toFixed(4)],
  ];

  return (
    <details className="session-stats mb-4 w-full rounded-2xl border border-pink-200/80 bg-white/65 tabular-nums">
      <summary className="flex items-center justify-between gap-2 rounded-2xl px-4 py-3 sm:px-6">
        <span className={!ended && left <= 30 ? "text-accent" : ""}>
          <Clock3 /> <span>{ended ? "Duration" : "Time left"}</span>
          <strong>{duration(ended ? seconds : left)}</strong>
        </span>
        <span><Activity /> <span>Response</span><strong>{time(stats.lastMs)}</strong></span>
        <span><DollarSign /> <span>Est. USD</span><strong>${total.toFixed(4)}{stats.partial ? "*" : ""}</strong></span>
        <ChevronDown size={16} aria-hidden className="chevron" />
      </summary>
      <div className="border-t border-pink-100 px-4 py-4 sm:px-6">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {details.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="hint">{label}</dt><dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="hint mt-3 text-xs leading-relaxed">
          Response measures the last detected speech to the first incoming voice audio, including the pause.
          {" "}USD estimates use reported usage and <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noreferrer" className="underline">OpenAI rates</a>.
          {" "}{stats.partial ? "* Some usage details were unavailable." : "Unreported usage is excluded."}
        </p>
      </div>
    </details>
  );
}

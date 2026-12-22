import { ArrowRightLeft, Calculator, CloudSun, LoaderCircle } from "lucide-react";
import { formatNumber } from "../lib/expression";
import type { Activity } from "../lib/toolTypes";

type Props = { entries: Activity[]; decide: (id: string, approved: boolean) => void };

function Result({ entry }: { entry: Activity }) {
  const { name, status, detail, conversion } = entry;
  const Icon = name === "currency_exchange" ? ArrowRightLeft : name === "calculator" ? Calculator : CloudSun;
  return (
    <div className="flex items-center gap-3 py-2 text-sm">
      <Icon aria-hidden size={18} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <span className="font-semibold capitalize">{name === "currency_exchange" ? "Currency conversion" : name}</span>
        <span className="hint ml-2 text-xs">{status}</span>
        <p className="tabular-nums">{detail}</p>
        {conversion?.rateDate && (
          <p className="hint mt-1 text-xs leading-5 tabular-nums">
            1 {conversion.from} = {formatNumber(conversion.rate)} {conversion.to} · {conversion.rateDate} ·{" "}
            <a href="https://frankfurter.dev/" target="_blank" rel="noreferrer" className="underline">
              Frankfurter reference rate
            </a>
          </p>
        )}
        {entry.steps && (
          <ol aria-label="Calculation steps" className="hint mt-2 list-decimal pl-5 text-[13px] leading-6 tabular-nums">
            {entry.steps.map((step, index) => <li key={index}>{step}</li>)}
          </ol>
        )}
        {name === "weather" && status === "Done" && (
          <a className="hint text-xs underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Weather data by Open-Meteo
          </a>
        )}
      </div>
      {status === "Running" && <LoaderCircle size={16} className="motion-safe:animate-spin" />}
    </div>
  );
}

export function ToolActivity({ entries, decide }: Props) {
  if (!entries.length) return null;
  const latest = entries.at(-1)?.earlier ? undefined : entries.at(-1);
  const history = latest ? entries.slice(0, -1) : entries;
  return (
    <section aria-label="Tool activity" className="mb-4 w-full rounded-2xl border border-pink-200 bg-white/75 px-5 py-2">
      {latest && <div aria-live="polite">
        {latest.status === "Confirm" ? (
          <div className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <CloudSun aria-hidden size={21} className="text-accent" />
            <div className="min-w-40 flex-1 wrap-anywhere">
              <p className="font-semibold">Share “{latest.detail}” with Open-Meteo?</p>
              <p className="hint mt-1 text-xs">For this weather lookup only. Choose within 45 seconds.</p>
            </div>
            <div className="flex gap-2">
              <button className="new-chat rounded-full" onClick={() => decide(latest.id, false)}>Decline</button>
              <button className="rounded-full bg-accent px-4 py-2 font-semibold text-white"
                onClick={() => decide(latest.id, true)}>Allow once</button>
            </div>
          </div>
        ) : <Result entry={latest} />}
      </div>}
      {history.length > 0 && (
        <details className={latest ? "border-t border-pink-100" : ""}>
          <summary className="rounded-md py-1.5 text-xs font-medium">Earlier tool calls ({history.length})</summary>
          {history.map(entry => <Result key={entry.id} entry={entry} />)}
        </details>
      )}
    </section>
  );
}

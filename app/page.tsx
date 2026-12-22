"use client";

import { useEffect, useRef, useState } from "react";
import { Transcript } from "../components/Transcript";
import { LiveSession } from "../components/LiveSession";
import { Activity, ChevronDown, LoaderCircle, Mic, Plus, Sparkles, Volume2 } from "lucide-react";
import { useVoice } from "../lib/useVoice";
import { stages, type Timings } from "../lib/pipeline";
import { personalities, voices, type Personality, type Voice } from "../lib/voice";

function Wave({ right = false }: { right?: boolean }) {
  return (
    <svg viewBox="0 0 291 120" className={right ? "wave mirror" : "wave"}>
      {Array.from({ length: 42 }, (_, i) => {
        const x = i / 41;
        const phase = right ? 1.6 : 0;
        const envelope = 0.16 + 0.84 * Math.sin(6.7 * x + phase) ** 2;
        const variation = 0.33 + 0.67 * Math.sin(235 * x + phase) ** 2;
        // Keep server and browser SVG attributes identical across math engines.
        const height = Math.round(4 + 102 * envelope * variation * x ** 1.25);
        return <rect key={i} x={i * 7} y={60 - height / 2} width="3.5" height={height} rx="1.75" opacity={0.2 + 0.72 * x} />;
      })}
    </svg>
  );
}

function duration(ms?: number) {
  if (ms === undefined) return "—";
  return ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(2) + " s";
}

function Latency({ timings }: { timings: Timings }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: Event) {
      if (details.current && !details.current.contains(event.target as Node)) details.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const rows: (keyof Timings)[] = [...stages, "Release to audio"];

  return (
    <details ref={details} className="relative" onKeyDown={event => {
      if (event.key === "Escape") event.currentTarget.open = false;
    }}>
      <summary className="flex cursor-pointer items-center gap-2 rounded-full px-2.5 py-1.5 text-[13px] font-medium">
        <Activity size={16} /> Latency
        {timings["Release to audio"] !== undefined && <span>{duration(timings["Release to audio"])}</span>}
        <ChevronDown className="chevron" size={15} />
      </summary>
      <div className="timings absolute right-0 bottom-full z-10 mb-2 w-60 rounded-2xl bg-white p-4 text-sm">
        <h3 className="mb-3 font-semibold">Last turn</h3>
        <dl className="space-y-2">
          {rows.map(stage => (
            <div key={stage} className="flex justify-between last:border-t last:border-pink-100 last:pt-2 last:font-semibold">
              <dt>{stage}</dt>
              <dd className="tabular-nums">{duration(timings[stage])}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}

export default function Home() {
  const [live, setLive] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [style, setStyle] = useState<Personality>("Friendly");
  const { status, pending, error, messages, timings, voice, setVoice, begin, release, reset, visual } = useVoice(!live);
  const recording = status === "Recording";
  const busy = status === "Processing" || status === "Speaking";
  const waiting = status === "Processing" || pending;
  const label = pending ? "Opening mic" : recording ? "Release to send" : busy ? status : "Hold to talk";
  const Icon = waiting ? LoaderCircle : status === "Speaking" ? Volume2 : Mic;

  return (
    <div className="shell">
      <header className="relative mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-y-5">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-[-0.05em] sm:text-2xl">
          <span className="logo flex items-center gap-[3px]" aria-hidden="true">
            {[13, 24, 32, 20, 11].map(h => <i key={h} style={{ height: h }} />)}
          </span>
          Voice Agent
        </h1>
        <div role="group" aria-label="Voice mode" className="modes">
          <button aria-pressed={!live} onClick={event => { setLive(false); event.currentTarget.blur(); }}>Push to talk</button>
          <button aria-pressed={live} disabled={status !== "Idle" || pending} onClick={() => setLive(true)}>Live</button>
        </div>
        <div className="settings flex min-h-10 items-center gap-2 sm:gap-4">
            <label className="voice relative flex cursor-pointer items-center gap-2 rounded-full px-2 py-2 text-sm font-medium">
              <Volume2 size={17} /><span className="capitalize">{voice}</span><ChevronDown size={15} />
              <select aria-label="Assistant voice" value={voice} disabled={liveActive || status !== "Idle" || pending}
                onChange={e => { setVoice(e.target.value as Voice); e.target.blur(); }}
                className="absolute inset-0 w-full cursor-pointer opacity-0">
                {voices.map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}
              </select>
            </label>
          {live ? (
            <label className="voice relative flex cursor-pointer items-center gap-2 rounded-full px-2 py-2 text-sm font-medium">
              <Sparkles size={16} /> {style}<ChevronDown size={15} />
              <select aria-label="Speaking style" value={style} disabled={liveActive}
                onChange={e => setStyle(e.target.value as Personality)}
                className="absolute inset-0 w-full cursor-pointer opacity-0">
                {personalities.map(p => <option key={p}>{p}</option>)}
              </select>
            </label>
          ) : (
            <button type="button" className="new-chat flex items-center gap-1.5 rounded-full text-sm font-medium"
              onClick={event => { reset(); event.currentTarget.blur(); }}
              aria-label="New chat" disabled={status !== "Idle" || pending || (!messages.length && !error && !Object.keys(timings).length)}>
              <Plus size={17} /><span>New chat</span>
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[820px] flex-col items-center">
        <div className="visual flex w-full items-center justify-center" aria-hidden="true" ref={visual} data-state={status}>
          <Wave /><div className="orb" /><Wave right />
        </div>
        {live ? <LiveSession visual={visual} voice={voice} style={style} onActive={setLiveActive} /> : <>
          <div className="controls flex flex-col items-center">
            <div role="status" className="status inline-flex items-center gap-2 text-sm font-medium" data-active={status !== "Idle"}>
              <i className="size-2 rounded-full" /> {pending ? "Connecting microphone" : status}
            </div>
            <button id="talk" type="button" aria-keyshortcuts="Space Enter" aria-pressed={recording}
              disabled={busy}
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                void begin(event.pointerId);
              }}
              onPointerUp={event => release(event.pointerId)}
              onLostPointerCapture={event => release(event.pointerId)}
              onPointerCancel={event => release(event.pointerId)}
              onContextMenu={event => event.preventDefault()}
              onKeyDown={event => {
                if (event.code === "Enter" && !event.repeat) void begin(event.code);
              }}
              onKeyUp={event => release(event.code)}
              onBlur={() => release("Enter")}
              className="talk inline-flex touch-none items-center justify-center gap-2.5 rounded-full text-white select-none">
              <Icon size={21} strokeWidth={2.1} className={waiting ? "motion-safe:animate-spin" : ""} />
              {label}
            </button>
            <div className="hint flex min-h-6 items-center justify-center gap-1.5 text-center text-[13px]">
              {error ? <span role="alert">{error}</span> : pending ? "Allow microphone access in your browser" :
                recording ? "Release when you finish speaking" : busy ? (status === "Speaking" ? "Playing your reply" : "Preparing your reply") :
                  <><span className="key-hint">or hold <kbd>Space</kbd></span><span className="touch-hint">Release to send</span></>}
            </div>
          </div>
          <Transcript messages={messages}><Latency timings={timings} /></Transcript>
        </>}
      </main>
      <footer className="flex items-center justify-center gap-1.5 text-[13px]">
        <Sparkles size={14} /> This voice is AI-generated
      </footer>
    </div>
  );
}

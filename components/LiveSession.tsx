import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, Clock3, LoaderCircle, Mic, MicOff, PhoneOff, Radio, Volume2, X } from "lucide-react";
import { connectRealtime, offline, type Connection } from "../lib/realtime";
import { limits, type Limit } from "../lib/liveStats";
import type { Personality, Voice } from "../lib/voice";
import { Transcript } from "./Transcript";
import { ToolActivity } from "./ToolActivity";
import { SessionStats } from "./SessionStats";

const hints = {
  Offline: "Your mic streams to OpenAI until you mute or end the call",
  "Opening mic": "Allow microphone access in your browser",
  Connecting: "Setting up your audio connection",
  Listening: "Mic on · Speak naturally, then pause for a reply",
  "Speech detected": "Mic on · Pause when you’re finished",
  Thinking: "Mic on · Keep talking to add to your question",
  Speaking: "Mic on · Speak to interrupt",
  Disconnected: "Mic off · Reconnect to start a new conversation",
  "Time limit reached": "Mic off · Your session ended automatically",
  Failed: "Mic off",
};

type Props = {
  voice: Voice; style: Personality; onActive: (active: boolean) => void;
  visual: RefObject<HTMLDivElement | null>;
};

export function LiveSession({ voice, style, onActive, visual }: Props) {
  const [connection, setConnection] = useState<Connection>(offline);
  const [limit, setLimit] = useState<Limit>(10);
  const session = useRef<ReturnType<typeof connectRealtime> | null>(null);
  const { state, lines, activity, muted, recovering, error, playbackBlocked } = connection;
  const latest = activity.at(-1)?.earlier ? undefined : activity.at(-1);
  const confirming = latest?.status === "Confirm";
  const running = latest?.status === "Running";
  const connecting = state === "Opening mic" || state === "Connecting";
  const listening = state === "Listening" || state === "Speech detected";
  const connected = listening || state === "Thinking" || state === "Speaking";
  const active = connecting || connected;
  const retry = state === "Failed" && connection.startedAt !== undefined;

  useEffect(() => {
    onActive(active);
    return () => onActive(false);
  }, [active, onActive]);

  useEffect(() => {
    const node = visual.current;
    if (!node) return;
    node.dataset.live = recovering ? "Reconnecting" : muted && listening ? "Muted" : state;
    if (!connected || recovering || (muted && state !== "Speaking")) node.style.setProperty("--level", "0");
    return () => { delete node.dataset.live; };
  }, [visual, state, connected, recovering, muted, listening]);

  useEffect(() => {
    const node = visual.current;
    const end = () => session.current?.end();
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      session.current?.close();
      node?.style.setProperty("--level", "0");
    };
  }, [visual]);

  function primaryAction() {
    if (active) return session.current?.end();
    session.current = connectRealtime(voice, setConnection, style, {
      minutes: limit, startMuted: state === "Failed" && muted,
      onLevel: level => visual.current?.style.setProperty("--level", String(level)),
    });
  }

  const Icon = connecting ? X : connected ? PhoneOff : Radio;
  const label = connecting ? "Cancel" : connected ? "End session" : retry ? "Reconnect" : error ? "Try again" : "Connect";
  const status = recovering ? "Reconnecting" : confirming ? "Waiting for approval" :
    running && latest.name === "currency_exchange" ? "Converting currency" : running ? "Using " + latest.name :
    muted && listening ? "Muted" : state;
  const hint = recovering ? "Mic paused · Trying to restore this session" : confirming ? "Choose below to allow or decline" :
    muted && connected ? "Mic muted · You can still hear replies" : hints[state];

  return (
    <>
      <div className="controls flex flex-col items-center">
        <div role="status" className="status inline-flex items-center gap-2 text-sm font-medium" data-active={connected}>
          {recovering || state === "Thinking" ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> :
            state === "Speaking" ? <Volume2 size={16} /> : muted && connected ? <MicOff size={16} /> :
            listening ? <Mic size={16} /> : <i className="size-2 rounded-full" />}
          {status}
        </div>
        <div className="flex items-center gap-3">
          {connected && (
            <button className="mute-button inline-flex items-center justify-center gap-2 rounded-full text-sm font-semibold"
              disabled={recovering} aria-pressed={muted} aria-label="Mute microphone"
              onClick={() => session.current?.setMuted(!muted)}>
              {muted ? <MicOff size={17} /> : <Mic size={17} />} {muted ? "Unmute" : "Mute"}
            </button>
          )}
          <button className="talk inline-flex items-center justify-center gap-2.5 rounded-full text-white"
            data-connected={connected} onClick={primaryAction}>
            <Icon size={20} /> {label}
          </button>
        </div>
        <div className="hint flex min-h-6 items-center justify-center gap-1.5 text-center text-[13px]">
          {error ? <span role="alert">{error}</span> : hint}
        </div>
        {playbackBlocked && (
          <button className="mt-1 inline-flex items-center gap-2 text-sm font-semibold text-accent underline"
            onClick={() => session.current?.play()}><Volume2 size={16} /> Enable sound</button>
        )}
      </div>
      <ToolActivity entries={activity} decide={(id, approved) => session.current?.decide(id, approved)} />
      <SessionStats connection={connection} />
      <Transcript messages={lines} streaming={connected} empty="Try “Convert 100 Australian dollars to yen” or ask about maths or weather.">
        <label className="voice relative inline-flex items-center gap-1.5 rounded-full px-2 py-1.5 text-[13px] font-medium">
          <Clock3 size={15} /> {limit} min limit <ChevronDown size={14} />
          <select aria-label="Session time limit" className="absolute inset-0 w-full cursor-pointer opacity-0"
            disabled={active} value={limit} onChange={e => setLimit(Number(e.target.value) as Limit)}>
            {limits.map(n => <option key={n} value={n}>{n} min</option>)}
          </select>
        </label>
      </Transcript>
    </>
  );
}

import { useEffect, useRef, useState } from "react";
import { microphoneError, play, record, releaseMic } from "./audio";
import { runPipeline, type Timings } from "./pipeline";
import type { Message, Voice } from "./voice";

type Status = "Idle" | "Recording" | "Processing" | "Speaking";
type Turn = {
  input: number | string; // Pointer ID or keyboard code
  controller: AbortController;
  released?: number;
  stop?: () => void;
};

export function useVoice(enabled = true) {
  const [status, setStatus] = useState<Status>("Idle");
  const [pending, setPending] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState("");
  const [timings, setTimings] = useState<Timings>({});
  const [voice, setVoice] = useState<Voice>("marin");
  const visual = useRef<HTMLDivElement>(null);
  const active = useRef<Turn | null>(null);
  const audio = useRef<AudioContext | null>(null);

  function setLevel(level: number) {
    visual.current?.style.setProperty("--level", String(level));
  }

  function release(input: Turn["input"]) {
    const turn = active.current;
    if (!turn || turn.input !== input || turn.released !== undefined) return;
    turn.released = performance.now();
    turn.stop?.();
  }

  async function begin(input: Turn["input"]) {
    if (!enabled || active.current) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.AudioContext) {
      setError("Use a recent browser on localhost or HTTPS to enable microphone access.");
      return;
    }

    const turn: Turn = { input, controller: new AbortController() };
    const { signal } = turn.controller;
    active.current = turn;
    setPending(true);
    let stream: MediaStream | undefined;
    try {
      // Resume during the button gesture so delayed playback is permitted.
      try {
        const context = audio.current ??= new AudioContext();
        await context.resume();
        if (signal.aborted) return;
        if (turn.released !== undefined) {
          setError("Hold the button while you speak, then release.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        throw new Error(microphoneError(error));
      }
      if (signal.aborted) return;
      if (turn.released !== undefined) {
        setError("Microphone ready. Hold again to record.");
        return;
      }

      setPending(false);
      setTimings({});
      const context = audio.current!;
      const capture = record(context, stream, setLevel);
      turn.stop = capture.stop;
      setStatus("Recording");
      const start = performance.now();
      const file = await capture.done;
      signal.throwIfAborted();
      const released = turn.released ?? performance.now();
      turn.released = released;
      setTimings({ Recording: released - start });
      setStatus("Processing");

      const bytes = await runPipeline({
        file, history: messages, voice, signal, update: setMessages,
        report: (stage, ms) => setTimings(previous => ({ ...previous, [stage]: ms })),
      });
      signal.throwIfAborted();
      const playback = play(context, bytes, setLevel);
      const playing = performance.now();
      setStatus("Speaking");
      setTimings(previous => ({ ...previous, "Release to audio": playing - released }));
      await playback;
      const elapsed = performance.now() - playing;
      setTimings(previous => ({ ...previous, Playback: elapsed }));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TypeError) setError("Connection failed. Check the server and try again.");
      else if (error instanceof Error && error.name === "TimeoutError") setError("Request timed out. Try again.");
      else setError(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      if (stream) releaseMic(stream);
      active.current = null;
      setPending(false);
      setStatus("Idle");
    }
  }

  useEffect(() => {
    const cancel = () => {
      const turn = active.current;
      if (turn && turn.released === undefined && turn.stop) {
        turn.controller.abort();
        turn.stop();
      } else if (turn && turn.released === undefined) {
        // The permission dialog can take focus before the user releases.
        turn.released = performance.now();
      }
    };
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      active.current?.controller.abort();
      active.current?.stop?.();
      void audio.current?.close();
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    function keyDown(event: KeyboardEvent) {
      if (event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("select, button:not(#talk), summary")) return;
      event.preventDefault();
      if (!event.repeat) void begin(event.code);
    }
    function keyUp(event: KeyboardEvent) {
      if (event.code === "Space") release(event.code);
    }
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
    };
  });

  function reset() {
    if (active.current) return;
    setMessages([]);
    setTimings({});
    setError("");
  }

  return { voice, setVoice, status, messages, timings, pending, error, begin, release, reset, visual };
}

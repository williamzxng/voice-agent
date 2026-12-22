import type { RealtimeClientEvent, RealtimeServerEvent } from "openai/resources/realtime/realtime";
import { meter, microphoneError, releaseMic } from "./audio.ts";
import { createLiveTurns, type TurnState } from "./liveTurns.ts";
import type { Line } from "./liveTranscript.ts";
import type { Personality, Voice } from "./voice.ts";
import type { Activity } from "./toolTypes.ts";
import { createStats, emptyStats, type Stats, type Limit } from "./liveStats.ts";

export type Connection = {
  state: "Offline" | "Opening mic" | "Connecting" | TurnState | "Disconnected" | "Failed" | "Time limit reached";
  lines: Line[];
  activity: Activity[];
  elapsed?: number;
  error?: string;
  playbackBlocked?: boolean;
  muted: boolean;
  recovering: boolean;
  stats: Stats;
  limit: Limit;
  startedAt?: number;
  endedAt?: number;
};

export const offline: Connection = {
  state: "Offline", lines: [], activity: [], muted: false, recovering: false, stats: emptyStats, limit: 10,
};
type Options = {
  minutes?: Limit;
  onLevel?: (level: number) => void;
  startMuted?: boolean;
  // A local evaluation can supply a Web Audio source in place of the mic.
  input?: (context: AudioContext) => AudioNode;
};

// One session owns its mic, remote audio, data channel and peer. Return the
// controls immediately so Cancel also works during the permission prompt.
export function connectRealtime(voice: Voice, update: (value: Connection) => void, style: Personality = "Friendly", options: Options = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const speaker = new Audio();
  if (options.input) speaker.volume = 0;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let stopMeter: (() => void) | undefined;
  let stopSpeakerMeter: (() => void) | undefined;
  let turns: ReturnType<typeof createLiveTurns> | undefined;
  let peer: RTCPeerConnection | undefined;
  let events: RTCDataChannel | undefined;
  let sessionCreated = false;
  let audioTailUntil = 0;
  let started = 0;
  let timer: ReturnType<typeof setTimeout>;
  let recoveryTimer: ReturnType<typeof setTimeout>;
  let current: Connection = {
    ...offline, state: "Opening mic", limit: options.minutes ?? 10, muted: !!options.startMuted,
  };
  const metrics = createStats(stats => show({ stats }));

  function show(change: Partial<Connection>) {
    if (signal.aborted) return;
    current = { ...current, ...change };
    update(current);
  }

  function close() {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    clearTimeout(recoveryTimer);
    turns?.close();
    stopMeter?.();
    stopSpeakerMeter?.();
    options.onLevel?.(0);
    void context?.close();
    if (stream) releaseMic(stream);
    speaker.pause();
    speaker.srcObject = null;
    events?.close();
    peer?.close();
  }

  function end(state: "Failed" | "Disconnected" | "Time limit reached" = "Disconnected", error?: string) {
    if (signal.aborted) return;
    close();
    update({
      ...current, state, error, endedAt: Date.now(), recovering: false, playbackBlocked: false,
      activity: current.activity.map(entry => entry.status === "Running" || entry.status === "Confirm"
        ? { ...entry, status: "Cancelled", detail: "Session ended" } : entry),
    });
  }

  function fail(error: string) {
    end("Failed", error);
  }

  function checkDeadline() {
    if (current.startedAt !== undefined && Date.now() - current.startedAt >= current.limit * 60_000) {
      end("Time limit reached");
    }
  }

  function setMuted(muted: boolean) {
    if (!stream || !turns || signal.aborted || current.recovering) return;
    stream.getAudioTracks()[0].enabled = !muted;
    turns.setMuted(muted);
    if (muted) options.onLevel?.(0);
    show({ muted });
  }

  function connectionChanged(pc: RTCPeerConnection) {
    if (signal.aborted) return;
    checkDeadline();
    if (signal.aborted) return;
    if (pc.connectionState === "failed" || pc.connectionState === "closed") {
      return fail("Connection lost. Reconnect to start a new conversation.");
    }
    if (pc.connectionState === "disconnected" && stream && turns && !current.recovering) {
      // Allow ICE to recover the same peer without opening a second paid call.
      stream.getAudioTracks()[0].enabled = false;
      turns.setMuted(true, false);
      options.onLevel?.(0);
      show({ recovering: true });
      recoveryTimer = setTimeout(() => fail("Connection lost. Check your network and reconnect."), 8_000);
    }
    if (pc.connectionState === "connected" && current.recovering && stream && turns) {
      clearTimeout(recoveryTimer);
      turns.setMuted(current.muted);
      stream.getAudioTracks()[0].enabled = !current.muted;
      show({ recovering: false });
    }
    checkReady();
  }

  async function play() {
    try {
      await speaker.play();
      show({ playbackBlocked: false });
    } catch {
      show({ playbackBlocked: true });
    }
  }

  function send(event: RealtimeClientEvent) {
    if (signal.aborted) return false;
    try {
      if (events?.readyState !== "open") throw new Error();
      events.send(JSON.stringify(event));
      return true;
    } catch {
      fail("Lost the event channel. Reconnect to try again.");
      return false;
    }
  }

  function checkReady() {
    if (current.state !== "Connecting" || !sessionCreated || !stream ||
        peer?.connectionState !== "connected" || events?.readyState !== "open") return;
    if (!send({ type: "input_audio_buffer.clear" })) return;
    clearTimeout(timer);
    turns = createLiveTurns({
      send, fail,
      speechEnded: (voice, commit) => {
        metrics.speechEnded(voice, commit);
        // A prior answer must never look like the result of a new question.
        if (current.activity.length) show({ activity: current.activity.map(item => ({ ...item, earlier: true })) });
      },
      resetTurn: metrics.resetTurn,
      muteOutput: muted => { speaker.muted = muted; },
      render: (state, lines, error) => {
        if (state === "Listening" && current.state === "Speaking") {
          audioTailUntil = performance.now() + 750;
        }
        if (state === "Speech detected") audioTailUntil = 0;
        show({ state, lines, error });
      },
      activity: entry => {
        const others = current.activity.filter(item => item.id !== entry.id);
        show({ activity: [...others, entry].slice(-5) });
      },
    });
    turns.setMuted(current.muted, false);
    stream.getAudioTracks()[0].enabled = !current.muted;
    show({ state: "Listening", startedAt: Date.now(), elapsed: performance.now() - started });
    timer = setTimeout(() => end("Time limit reached"), current.limit * 60_000);
    window.addEventListener?.("pageshow", checkDeadline, { signal });
    window.addEventListener?.("focus", checkDeadline, { signal });
  }

  function handle(event: RealtimeServerEvent) {
    // Count even cancelled responses before the conversation ignores late events.
    metrics.usage(event);
    if (event.type === "session.created") {
      sessionCreated = true;
      checkReady();
    } else if (turns) {
      turns.handle(event);
    } else if (event.type === "error") {
      fail("OpenAI couldn’t start this session. Try again.");
    }
  }

  async function negotiate() {
    if (!window.isSecureContext || !window.RTCPeerConnection || !window.AudioContext ||
        (!options.input && !navigator.mediaDevices?.getUserMedia)) {
      return fail("Live audio needs a supported browser on localhost or HTTPS.");
    }
    context = new window.AudioContext();
    await context.resume();
    if (signal.aborted) return;
    let source: AudioNode | undefined;
    try {
      if (options.input) {
        source = options.input(context);
        const destination = context.createMediaStreamDestination();
        source.connect(destination);
        stream = destination.stream;
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      }
    } catch (error) {
      return fail(microphoneError(error));
    }
    if (signal.aborted) return releaseMic(stream);
    const mic = stream.getAudioTracks()[0];
    if (!mic || mic.readyState === "ended") return fail("No microphone found. Connect one and try again.");
    mic.enabled = false;
    mic.onended = () => fail("Microphone disconnected. Reconnect it and try again.");
    stopMeter = meter(context, source ?? context.createMediaStreamSource(stream), (level, rms) => {
      if (signal.aborted || !turns) return;
      checkDeadline();
      if (signal.aborted || current.recovering || current.muted) return;
      turns.sample(rms, performance.now());
      if (current.state !== "Speaking") options.onLevel?.(level);
    });

    started = performance.now();
    show({ state: "Connecting" });
    timer = setTimeout(() => fail("Connection timed out. Check your network and try again."), 30_000);
    const pc = new RTCPeerConnection();
    peer = pc;
    pc.addTrack(mic, stream);
    pc.ontrack = ({ track, streams }) => {
      if (signal.aborted || track.kind !== "audio") return;
      const remote = streams[0] ?? new MediaStream([track]);
      speaker.srcObject = remote;
      stopSpeakerMeter?.();
      if (context) {
        stopSpeakerMeter = meter(context, context.createMediaStreamSource(remote), (level, rms) => {
          if (signal.aborted || speaker.muted || current.playbackBlocked || current.recovering) return;
          if (current.state === "Speaking") options.onLevel?.(level);
          const now = performance.now();
          if (rms > 0.003 && (current.state === "Speaking" || now < audioTailUntil)) metrics.audioReceived(now);
        });
      }
      track.onended = () => fail("The audio stream ended. Reconnect to try again.");
      void play();
    };
    pc.onconnectionstatechange = () => connectionChanged(pc);
    events = pc.createDataChannel("oai-events");
    events.onopen = checkReady;
    events.onclose = () => fail("OpenAI closed the session. Try connecting again.");
    events.onerror = () => fail("Couldn’t open the event channel. Try again.");
    events.onmessage = ({ data }) => {
      if (signal.aborted) return;
      try {
        handle(JSON.parse(data));
      } catch {
        fail("The session returned an unreadable event.");
      }
    };

    const offer = await pc.createOffer();
    if (signal.aborted) return;
    await pc.setLocalDescription(offer);
    if (signal.aborted) return;
    const response = await fetch("/api/realtime?" + new URLSearchParams({ voice, style }), {
      method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp, signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      return fail(body?.error || "Couldn’t start a Realtime session.");
    }
    const sdp = await response.text();
    if (!signal.aborted) await pc.setRemoteDescription({ type: "answer", sdp });
  }

  update(current);
  void negotiate().catch(() => fail("Couldn’t establish WebRTC. Check your connection and try again."));
  function decide(id: string, approved: boolean) {
    turns?.decide(id, approved);
  }
  return { close, end, play, decide, setMuted };
}

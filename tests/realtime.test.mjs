import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/realtime/route.ts";
import { connectRealtime } from "../lib/realtime.ts";

const origin = "http://127.0.0.1:3001";
const offer = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
const answer = "v=0\r\ns=answer\r\n";

function request(body = offer, headers = {}, voice = "marin", style = "Friendly") {
  return new Request(origin + "/api/realtime?" + new URLSearchParams({ voice, style }), {
    method: "POST", body,
    headers: { origin, "content-length": String(body.length), "content-type": "application/sdp", ...headers },
  });
}

test("invalid connection requests never reach OpenAI", async t => {
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response());
  assert.equal((await POST(request(offer, { origin: "https://other.example" }))).status, 403);
  assert.equal((await POST(request(offer, { "content-type": "text/plain" }))).status, 415);
  assert.equal((await POST(request(offer, { "content-length": "65537" }))).status, 413);
  assert.equal((await POST(request("invalid"))).status, 400);
  assert.equal((await POST(request(offer, {}, "unknown"))).status, 400);
  assert.equal((await POST(request(offer, {}, "marin", "Custom prompt"))).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
});

test("server authenticates the offer, leaves turn detection to the browser and returns only SDP", async t => {
  const key = process.env.OPENAI_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    new Response(answer, { headers: { "content-type": "application/sdp", "x-private": "private" } }));
  delete process.env.OPENAI_API_KEY;
  assert.equal((await POST(request())).status, 503);
  process.env.OPENAI_API_KEY = "test-only";
  const result = await POST(request());
  assert.equal(await result.text(), answer);
  assert.equal(result.headers.get("content-type"), "application/sdp");
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(result.headers.has("x-private"), false);
  assert.equal(result.headers.has("authorization"), false);
  const [url, init] = upstream.mock.calls.at(-1).arguments;
  assert.match(String(url), /\/realtime\/calls$/);
  assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-only");
  const session = init.body.get("session");
  const config = JSON.parse(typeof session === "string" ? session : await session.text());
  const converter = config.tools.find(tool => tool.name === "currency_exchange");
  assert.equal(converter.type, "function");
  assert.deepEqual(converter.parameters.required, ["amount", "from", "to"]);
  assert.equal(config.audio.input.turn_detection, null);
  assert.equal(config.audio.input.noise_reduction.type, "far_field");
  assert.equal(config.audio.input.transcription.model, "gpt-live-transcribe");
  assert.deepEqual(config.output_modalities, ["audio"]);
  assert.equal(config.audio.output.voice, "marin");
  assert.match(config.instructions, /warmly/);
  for (const [style, pattern] of [["Coach", /teacher/], ["Concise", /one sentence/]]) {
    const response = await POST(request(offer, {}, "sage", style));
    assert.equal(response.status, 200);
    const payload = upstream.mock.calls.at(-1).arguments[1].body.get("session");
    const chosen = JSON.parse(typeof payload === "string" ? payload : await payload.text());
    assert.equal(chosen.audio.output.voice, "sage");
    assert.match(chosen.instructions, pattern);
  }
});

// Browser media and transport doubles. No physical mic or API calls in this suite.
async function simulate(t, options = {}) {
  const mic = { enabled: true, stop() { this.stopped = true; } };
  const stream = { getAudioTracks: () => [mic], getTracks: () => [mic] };
  const sent = [], packets = [];
  const events = {
    readyState: "connecting",
    send(data) { packets.push(JSON.parse(data)); sent.push(packets.at(-1).type); },
    close() { this.readyState = "closed"; },
  };
  let peer, speaker;
  class Peer {
    constructor() { peer = this; }
    connectionState = "new";
    addTrack(track, source) { assert.equal(track, mic); assert.equal(source, stream); }
    createDataChannel(name) { assert.equal(name, "oai-events"); return events; }
    async createOffer() { return { type: "offer", sdp: offer }; }
    async setLocalDescription() {}
    async setRemoteDescription(value) { this.remote = value; }
    close() { this.connectionState = "closed"; }
  }
  class Audio {
    constructor() { speaker = this; }
    async play() {
      if (options.blockSound) throw new Error("Blocked");
      this.playing = true;
    }
    pause() { this.playing = false; }
  }
  const readers = [];
  let now = 0, level = 0;
  t.mock.method(performance, "now", () => now);
  class AudioContext {
    async resume() {}
    close() { this.closed = true; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { getFloatTimeDomainData(data) { data.fill(level); } }; }
  }
  function frames(rms, count) {
    level = rms;
    for (let i = 0; i < count; i++) { now += 50; readers[0](); }
  }
  const mocks = {
    Audio, RTCPeerConnection: Peer,
    window: { isSecureContext: true, RTCPeerConnection: Peer, AudioContext, setInterval(fn) { readers.push(fn); } },
    navigator: { mediaDevices: { getUserMedia: options.capture ?? (async () => stream) } },
  };
  for (const [name, value] of Object.entries(mocks)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const fetch = t.mock.method(globalThis, "fetch", options.offer ?? (async () => new Response(answer)));
  const updates = [];
  const session = connectRealtime("marin", value => updates.push(value), "Friendly", options);
  t.after(session.close);
  await new Promise(setImmediate);
  const emit = (type, fields) => events.onmessage({ data: JSON.stringify({ type, ...fields }) });
  function ready() {
    peer.connectionState = "connected";
    peer.onconnectionstatechange();
    events.readyState = "open";
    events.onopen();
    assert.equal(updates.at(-1).state, "Connecting");
    assert.equal(mic.enabled, false);
    emit("session.created");
  }
  return { ...session, remoteFrame(rms) { level = rms; now += 50; readers[1](); }, packets, frames, peer, mic, stream, speaker, events, updates, sent, ready, emit, fetch };
}

test("automatic turns keep the mic open on one peer through playback", async t => {
  const { peer, mic, speaker, updates, sent, ready, emit, frames, close } = await simulate(t);
  assert.deepEqual(peer.remote, { type: "answer", sdp: answer });
  const remote = {};
  peer.ontrack({ track: { kind: "audio" }, streams: [remote] });
  assert.equal(speaker.srcObject, remote);
  assert.equal(speaker.playing, true);
  ready();
  assert.ok(updates.at(-1).elapsed >= 0);
  assert.equal(mic.enabled, true);
  assert.deepEqual(sent, ["input_audio_buffer.clear"]);
  frames(0, 25);
  frames(0.004, 60);
  frames(0.15, 1);
  frames(0, 30);
  assert.equal(updates.at(-1).state, "Listening");
  assert.deepEqual(sent, ["input_audio_buffer.clear"]);
  frames(0.04, 6);
  assert.equal(updates.at(-1).state, "Speech detected");
  frames(0.001, 10);
  assert.equal(sent.length, 1);
  frames(0.06, 6);
  frames(0.001, 15);
  emit("conversation.item.input_audio_transcription.delta", { item_id: "u", delta: "What" });
  assert.equal(updates.at(-1).lines[0].content, "What");
  frames(0, 2);
  frames(0, 25);
  assert.equal(mic.enabled, true);
  assert.equal(updates.at(-1).state, "Thinking");
  assert.deepEqual(sent, ["input_audio_buffer.clear", "input_audio_buffer.commit"]);
  emit("input_audio_buffer.committed", { item_id: "u" });
  assert.equal(sent.at(-1), "response.create");
  emit("response.created", { response: { id: "r1" } });
  emit("output_audio_buffer.started", { response_id: "r1" });
  emit("response.output_audio_transcript.delta", { response_id: "r1", item_id: "a", delta: "Sev" });
  emit("response.output_audio_transcript.delta", { response_id: "r1", item_id: "a", delta: "en" });
  assert.equal(updates.at(-1).lines[1].content, "Seven");
  emit("response.output_audio_transcript.done", { response_id: "r1", item_id: "a", transcript: "Seven." });
  frames(0.08, 1);
  frames(0, 25);
  assert.equal(sent.filter(name => name === "input_audio_buffer.commit").length, 1);
  emit("response.done", { response: { id: "r1", status: "completed" } });
  assert.equal(updates.at(-1).state, "Speaking");
  assert.equal(mic.enabled, true);
  emit("output_audio_buffer.stopped", { response_id: "r1" });
  assert.equal(sent.filter(type => type === "input_audio_buffer.clear").length, 1);
  assert.equal(mic.enabled, true);
  assert.equal(updates.at(-1).state, "Listening");
  frames(0, 8);
  frames(0.08, 5);
  frames(0, 18);
  emit("input_audio_buffer.committed", { item_id: "u2" });
  emit("conversation.item.input_audio_transcription.failed", { item_id: "u2" });
  emit("conversation.item.input_audio_transcription.completed", { item_id: "u", transcript: "What is three plus four?" });
  assert.deepEqual(updates.at(-1).lines.map(line => line.content),
    ["What is three plus four?", "Seven.", "Transcript unavailable."]);
  close();
  assert.equal(speaker.playing, false);
  assert.equal(speaker.srcObject, null);
  assert.equal(mic.stopped, true);
  assert.equal(peer.connectionState, "closed");
});

test("connection loss releases the mic and closes the channel", async t => {
  const { peer, mic, events, updates, ready } = await simulate(t);
  ready();
  peer.connectionState = "failed";
  peer.onconnectionstatechange();
  assert.equal(updates.at(-1).state, "Failed");
  assert.equal(mic.stopped, true);
  assert.equal(events.readyState, "closed");
  assert.equal(peer.connectionState, "closed");
});

test("cancelling setup aborts the request and ignores late replies", async t => {
  let resolve, signal;
  const { peer, mic, close, updates } = await simulate(t, { offer: (_, init) => {
    signal = init.signal;
    return new Promise(done => { resolve = done; });
  } });
  close();
  assert.equal(signal.aborted, true);
  resolve(new Response(answer));
  await new Promise(setImmediate);
  assert.equal(peer.remote, undefined);
  assert.equal(peer.connectionState, "closed");
  assert.equal(mic.stopped, true);
  assert.equal(updates.length, 2);
});

test("cancel during permission prompt releases a late mic without connecting", async t => {
  let grant;
  const { close, mic, stream, fetch } = await simulate(t, { capture: () => new Promise(done => { grant = done; }) });
  close();
  grant(stream);
  await new Promise(setImmediate);
  assert.equal(mic.stopped, true);
  assert.equal(fetch.mock.callCount(), 0);
});

test("denied mic access skips the network and explains how to recover", async t => {
  const { updates, fetch } = await simulate(t, { capture: async () => { throw new DOMException("", "NotAllowedError"); } });
  assert.match(updates.at(-1).error, /blocked/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a failed offer explains the error and closes the mic and peer", async t => {
  const { peer, mic, updates } = await simulate(t, { offer: async () => Response.json({ error: "Check key" }, { status: 503 }) });
  assert.equal(updates.at(-1).error, "Check key");
  assert.equal(mic.stopped, true);
  assert.equal(peer.connectionState, "closed");
});

test("blocked sound can be resumed and an empty commit never requests a reply", async t => {
  const options = { blockSound: true };
  const { peer, updates, play, ready, emit, frames, sent, mic } = await simulate(t, options);
  ready();
  peer.ontrack({ track: { kind: "audio" }, streams: [{}] });
  await new Promise(setImmediate);
  assert.ok(updates.at(-1).playbackBlocked);
  options.blockSound = false;
  await play();
  assert.equal(updates.at(-1).playbackBlocked, false);
  frames(0, 8);
  frames(0.08, 5);
  frames(0, 18);
  emit("error", { error: { code: "input_audio_buffer_commit_empty" } });
  assert.equal(updates.at(-1).state, "Listening");
  assert.equal(sent.includes("response.create"), false);
  assert.equal(mic.enabled, true);
  mic.onended();
  assert.equal(updates.at(-1).state, "Failed");
  assert.equal(peer.connectionState, "closed");
});

test("quiet words use caption timing, late captions from an earlier turn cannot restart the detector", async t => {
  const { ready, emit, frames, sent, updates } = await simulate(t);
  ready();
  frames(0.002, 15);
  emit("conversation.item.input_audio_transcription.delta", { item_id: "first", delta: "Hello" });
  frames(0.002, 1);
  assert.equal(updates.at(-1).state, "Speech detected");
  frames(0.002, 17);
  emit("input_audio_buffer.committed", { item_id: "first" });
  assert.equal(sent.at(-1), "response.create");
  emit("response.created", { response: { id: "r1" } });
  emit("output_audio_buffer.started", { response_id: "r1" });
  emit("output_audio_buffer.stopped", { response_id: "r1" });
  emit("conversation.item.input_audio_transcription.delta", { item_id: "first", delta: " there" });
  frames(0.002, 55);
  assert.equal(updates.at(-1).state, "Listening");
  assert.equal(sent.filter(type => type === "input_audio_buffer.commit").length, 1);
});

test("no reply for noise without words, but short words with only a final caption work", async t => {
  const { ready, emit, frames, sent, updates } = await simulate(t);
  ready();
  for (const [item_id, transcript] of [["noise", ""], ["short", "Yes"]]) {
    frames(0.001, 12);
    frames(0.04, 4);
    frames(0, 18);
    assert.equal(sent.at(-1), "input_audio_buffer.commit");
    emit("input_audio_buffer.committed", { item_id });
    assert.equal(sent.includes("response.create"), false);
    emit("conversation.item.input_audio_transcription.completed", { item_id, transcript });
    if (!transcript) assert.equal(updates.at(-1).state, "Listening");
  }
  assert.equal(sent.at(-1), "response.create");
});

test("the adaptive threshold ignores a steady loud background and keeps continuous speech open", async t => {
  const { ready, frames, sent, updates, close } = await simulate(t);
  ready();
  frames(0.015, 100);
  frames(0.02, 60);
  assert.equal(updates.at(-1).state, "Listening");
  frames(0.10, 90);
  assert.equal(updates.at(-1).state, "Speech detected");
  frames(0.015, 16);
  assert.equal(sent.length, 1);
  frames(0.015, 1);
  assert.equal(sent.at(-1), "input_audio_buffer.commit");
  close();
  frames(0.12, 10);
  frames(0, 30);
  assert.equal(sent.length, 2);
});

function ask({ frames, emit }, item_id, delta) {
  frames(0.001, 9);
  frames(0.06, 6);
  emit("conversation.item.input_audio_transcription.delta", { item_id, delta });
  frames(0, 18);
  emit("input_audio_buffer.committed", { item_id });
}

test("barge-in cancels generation, clears queued speech and preserves the new question", async t => {
  const session = await simulate(t);
  const { ready, frames, emit, sent, packets, updates, speaker, mic, fetch } = session;
  ready();
  ask(session, "u1", "Remember purple. Count to thirty.");
  emit("response.created", { response: { id: "count" } });
  emit("output_audio_buffer.started", { response_id: "count" });
  emit("response.output_audio_transcript.delta", { item_id: "a1", response_id: "count", delta: "Sure." });
  emit("response.output_audio_transcript.delta", { item_id: "a2", response_id: "count", delta: "One two three" });
  frames(0.001, 10);
  frames(0.08, 3);
  assert.equal(speaker.muted, true);
  assert.equal(mic.enabled, true);
  assert.deepEqual(packets.slice(-2), [
    { type: "response.cancel", response_id: "count" }, { type: "output_audio_buffer.clear" },
  ]);
  assert.equal(updates.at(-1).state, "Speech detected");
  assert.equal(updates.at(-1).lines.length, 2);
  assert.equal(updates.at(-1).lines[1].interrupted, true);
  emit("conversation.item.input_audio_transcription.delta", { item_id: "u2", delta: "What colour?" });
  emit("output_audio_buffer.cleared", { response_id: "count" });
  emit("response.output_audio_transcript.done", { item_id: "a2", response_id: "count", transcript: "One two three four" });
  emit("response.done", { response: { id: "count", status: "cancelled" } });
  assert.equal(updates.at(-1).state, "Speech detected");
  frames(0, 18);
  emit("input_audio_buffer.committed", { item_id: "u2" });
  emit("response.created", { response: { id: "colour" } });
  assert.equal(speaker.muted, false);
  emit("output_audio_buffer.started", { response_id: "colour" });
  emit("output_audio_buffer.stopped", { response_id: "count" });
  assert.equal(updates.at(-1).state, "Speaking");
  emit("response.output_audio_transcript.done", { item_id: "a3", response_id: "colour", transcript: "Purple." });
  emit("response.done", { response: { id: "colour", status: "completed" } });
  emit("output_audio_buffer.stopped", { response_id: "colour" });
  assert.deepEqual(updates.at(-1).lines.map(line => line.content),
    ["Remember purple. Count to thirty.", "", "What colour?", "Purple."]);
  assert.equal(sent.filter(name => name === "response.create").length, 2);
  assert.equal(sent.filter(name => name === "input_audio_buffer.clear").length, 1);
  assert.equal(fetch.mock.callCount(), 1);
});

test("an interruption after generation ends clears playback without cancelling twice", async t => {
  const session = await simulate(t);
  const { ready, emit, sent, frames, updates } = session;
  ready();
  ask(session, "u1", "Start counting");
  emit("response.created", { response: { id: "r1" } });
  emit("output_audio_buffer.started", { response_id: "r1" });
  emit("response.done", { response: { id: "r1", status: "completed" } });
  frames(0, 10);
  frames(0.07, 5);
  assert.equal(sent.at(-1), "output_audio_buffer.clear");
  assert.equal(sent.includes("response.cancel"), false);
  emit("output_audio_buffer.stopped", { response_id: "r1" });
  assert.equal(updates.at(-1).state, "Speech detected");
});

test("a correction during thinking survives a late creation and cancellation acknowledgement", async t => {
  const session = await simulate(t);
  const { ready, emit, frames, updates, sent, speaker } = session;
  ready();
  ask(session, "first", "Talk about trees.");
  frames(0, 10);
  frames(0.07, 6);
  assert.equal(sent.at(-2), "response.cancel");
  emit("response.created", { response: { id: "old" } });
  emit("error", { error: { code: "response_cancel_not_active" } });
  emit("conversation.item.input_audio_transcription.delta", { item_id: "second", delta: "Actually, talk about fish." });
  frames(0, 18);
  emit("input_audio_buffer.committed", { item_id: "second" });
  emit("response.created", { response: { id: "new" } });
  emit("response.done", { response: { id: "old", status: "cancelled" } });
  emit("output_audio_buffer.started", { response_id: "new" });
  assert.equal(speaker.muted, false);
  assert.equal(updates.at(-1).state, "Speaking");
});

test("mute discards an unfinished question, blocks commits and permits the next turn", async t => {
  const session = await simulate(t);
  const { mic, ready, frames, emit, setMuted, sent, updates } = session;
  ready();
  frames(.001, 9);
  frames(.06, 6);
  emit("conversation.item.input_audio_transcription.delta", { item_id: "draft", delta: "Ignore" });
  assert.equal(updates.at(-1).lines.length, 1);
  setMuted(true);
  assert.equal(mic.enabled, false);
  emit("conversation.item.input_audio_transcription.delta", { item_id: "draft", delta: " me" });
  emit("conversation.item.input_audio_transcription.completed", { item_id: "stale", transcript: "Late" });
  frames(.07, 12);
  frames(0, 25);
  assert.equal(sent.includes("input_audio_buffer.commit"), false);
  assert.equal(updates.at(-1).lines.length, 0);
  setMuted(false);
  assert.equal(mic.enabled, true);
  ask(session, "new", "Hello");
  assert.equal(sent.filter(x => x === "input_audio_buffer.commit").length, 1);
});

test("mute before the next audio frame removes a pending caption immediately", async t => {
  const { ready, emit, setMuted, updates } = await simulate(t);
  ready();
  emit("conversation.item.input_audio_transcription.delta", { item_id: "draft", delta: "Before" });
  setMuted(true);
  assert.equal(updates.at(-1).lines.length, 0);
});

test("remote audio drives the orb and first-sound latency even with the mic muted", async t => {
  const levels = [];
  const session = await simulate(t, { onLevel: value => levels.push(value) });
  const { peer, mic, ready, emit, setMuted, updates, remoteFrame, speaker, end } = session;
  peer.ontrack({ track: { kind: "audio" }, streams: [{}] });
  ready();
  ask(session, "u1", "What is pink?");
  assert.ok(Math.max(...levels) > 0);
  setMuted(true);
  emit("response.created", { response: { id: "r1" } });
  emit("output_audio_buffer.started", { response_id: "r1" });
  remoteFrame(0);
  assert.equal(updates.at(-1).stats.lastMs, undefined);
  remoteFrame(.1);
  assert.ok(levels.at(-1) > 0);
  remoteFrame(.1);
  assert.equal(updates.at(-1).stats.timedTurns, 1);
  assert.equal(updates.at(-1).stats.pauseMs, 850);
  assert.equal(updates.at(-1).stats.lastMs, 1000);
  end();
  assert.equal(updates.at(-1).stats.lastMs, 1000);
  assert.equal(mic.stopped, true);
  assert.equal(speaker.srcObject, null);
  assert.equal(levels.at(-1), 0);
});

test("brief network loss pauses the mic, retains mute preference and uses the original call", async t => {
  const { peer, mic, updates, ready, fetch, setMuted } = await simulate(t);
  ready();
  for (const muted of [false, true]) {
    setMuted(muted);
    peer.connectionState = "disconnected";
    peer.onconnectionstatechange();
    assert.equal(updates.at(-1).recovering, true);
    assert.equal(mic.enabled, false);
    peer.connectionState = "connected";
    peer.onconnectionstatechange();
    assert.equal(updates.at(-1).recovering, false);
    assert.equal(mic.enabled, !muted);
  }
  assert.equal(fetch.mock.callCount(), 1);
});

test("unrecovered sessions release the mic after eight seconds", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const { peer, mic, updates, ready } = await simulate(t);
  ready();
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  t.mock.timers.tick(8000);
  assert.equal(updates.at(-1).state, "Failed");
  assert.match(updates.at(-1).error, /reconnect/i);
  assert.equal(mic.stopped, true);
});

test("the deadline starts on connection and runs even when muted", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const { peer, mic, updates, ready, events } = await simulate(t, { minutes: 1, startMuted: true });
  t.mock.timers.tick(2000);
  ready();
  assert.equal(mic.enabled, false);
  t.mock.timers.tick(59999);
  assert.equal(mic.stopped, undefined);
  t.mock.timers.tick(1);
  assert.equal(updates.at(-1).state, "Time limit reached");
  assert.equal(updates.at(-1).endedAt - updates.at(-1).startedAt, 60000);
  assert.equal(mic.stopped, true);
  assert.equal(peer.connectionState, "closed");
  assert.equal(events.readyState, "closed");
});

test("a one-word response can reach the audio analyser just after the WebRTC stop event", async t => {
  const s = await simulate(t);
  s.peer.ontrack({ track: { kind: "audio" }, streams: [{}] });
  s.ready();
  for (const id of ["quick", "late"]) {
    ask(s, "user-" + id, "Say purple.");
    s.emit("response.created", { response: { id } });
    s.emit("output_audio_buffer.started", { response_id: id });
    s.emit("response.done", { response: { id, status: "completed" } });
    s.emit("output_audio_buffer.stopped", { response_id: id });
    s.frames(0, id === "quick" ? 3 : 18);
    s.remoteFrame(.04);
    s.remoteFrame(.06);
    assert.equal(s.updates.at(-1).stats.timedTurns, 1);
  }
});

test("100 turns on one connection preserve ordering, ignore late events and release the mic", async t => {
  const s = await simulate(t);
  s.peer.ontrack({ track: { kind: "audio" }, streams: [{}] });
  s.ready();
  for (let i = 0; i < 100; i++) {
    const id = "r" + i;
    ask(s, "u" + i, "Question " + i);
    s.emit("response.created", { response: { id } });
    s.emit("output_audio_buffer.started", { response_id: id });
    s.remoteFrame(.05);
    s.emit("response.output_audio_transcript.done", {
      response_id: id, item_id: "answer" + i, transcript: "Reply " + i,
    });
    s.emit("response.done", { response: { id, status: "completed" } });
    s.emit("output_audio_buffer.stopped", { response_id: id });
    s.emit("response.output_audio_transcript.delta", { response_id: id, item_id: "answer" + i, delta: "late" });
    assert.equal(s.updates.at(-1).state, "Listening");
  }
  s.end();
  const final = s.updates.at(-1);
  assert.equal(final.lines.length, 200);
  assert.equal(final.lines[0].content, "Question 0");
  assert.equal(final.lines.at(-1).content, "Reply 99");
  assert.equal(final.stats.timedTurns, 100);
  assert.equal(s.sent.filter(x => x === "response.create").length, 100);
  assert.equal(s.fetch.mock.callCount(), 1);
  assert.equal(s.mic.stopped, true);
});

test("previous calculator results move to history even if the next turn never calls a tool", async t => {
  const s = await simulate(t);
  s.ready();
  s.fetch.mock.mockImplementation(async () => Response.json({ value: 100 }));
  ask(s, "u1", "What is twenty-five times four?");
  s.emit("conversation.item.input_audio_transcription.completed", { item_id: "u1", transcript: "What is twenty-five times four?" });
  s.emit("response.created", { response: { id: "calc" } });
  s.emit("response.done", { response: { id: "calc", status: "completed", output: [
    { type: "function_call", call_id: "c1", name: "calculator", arguments: '{"operation":"multiply","a":25,"b":4}' },
  ] } });
  await new Promise(setImmediate);
  assert.equal(s.updates.at(-1).activity.at(-1).detail, "25 × 4 = 100");
  s.emit("response.created", { response: { id: "answer" } });
  s.emit("output_audio_buffer.started", { response_id: "answer" });
  s.emit("output_audio_buffer.stopped", { response_id: "answer" });
  ask(s, "u2", "Tell me a story.");
  s.emit("conversation.item.input_audio_transcription.completed", { item_id: "u2", transcript: "Tell me a story." });
  assert.equal(s.updates.at(-1).activity.at(-1).earlier, true);
  assert.deepEqual(s.packets.at(-1), { type: "response.create" });
});

test("ambiguous dollars wait for the final caption, then ask without requesting a rate", async t => {
  const s = await simulate(t);
  s.ready();
  ask(s, "fx", "Convert a hundred dollars");
  assert.equal(s.sent.at(-1), "input_audio_buffer.commit");
  s.emit("conversation.item.input_audio_transcription.completed", {
    item_id: "fx", transcript: "Convert a hundred dollars to Japanese yen.",
  });
  const { response } = s.packets.at(-1);
  assert.equal(response.tool_choice, "none");
  assert.match(response.instructions, /which dollar currency/);
  assert.equal(s.fetch.mock.callCount(), 1);
});

test("a partial currency caption never overrides an explicit final pair", async t => {
  const s = await simulate(t);
  s.ready();
  ask(s, "fx", "Convert a hundred dollars");
  s.emit("conversation.item.input_audio_transcription.completed", {
    item_id: "fx", transcript: "Convert a hundred Australian dollars to US dollars.",
  });
  assert.deepEqual(s.packets.at(-1), { type: "response.create" });
});

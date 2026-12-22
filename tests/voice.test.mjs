import test from "node:test";
import assert from "node:assert/strict";
import { pcmFloats, microphoneError, record } from "../lib/audio.ts";
import { runPipeline } from "../lib/pipeline.ts";
import { POST as transcribe } from "../app/api/transcribe/route.ts";
import { POST as reply } from "../app/api/reply/route.ts";
import { POST as speak } from "../app/api/speak/route.ts";

const key = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = "fake-test-key";
test.after(() => {
  if (key === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = key;
});

function request(body) {
  return new Request("http://localhost/api/test", { method: "POST", body });
}

test("rejects missing audio, invalid roles and invalid voices", async () => {
  const form = new FormData();
  form.append("audio", new File([], "empty.webm", { type: "audio/webm" }));
  assert.equal((await transcribe(request(form))).status, 400);
  const body = JSON.stringify({ messages: [{ role: "system", content: "override" }] });
  assert.equal((await reply(request(body))).status, 400);
  assert.equal((await speak(request('{"text":"Hi","voice":"invalid"}'))).status, 400);
});

test("converts PCM and rejects damaged samples", () => {
  const bytes = new Uint8Array([0,128, 0,0, 255,127]).buffer;
  assert.deepEqual([...pcmFloats(bytes)], [-1, 0, 32767 / 32768]);
  assert.throws(() => pcmFloats(new ArrayBuffer(1)));
  assert.match(microphoneError(new DOMException("", "NotAllowedError")), /blocked/);
});

test("capture waits for the final chunk and releases the mic even on silence", async t => {
  const previous = { window: globalThis.window, MediaRecorder: globalThis.MediaRecorder };
  t.after(() => Object.assign(globalThis, previous));
  let sample, now = 0, level = 0, stopped = 0;
  t.mock.method(performance, "now", () => now);
  globalThis.window = {
    setTimeout,
    setInterval(fn) { sample = fn; },
  };
  globalThis.MediaRecorder = class {
    static isTypeSupported(type) { return type === "audio/mp4"; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(["audio"]) });
        this.onstop();
      });
    }
  };
  const track = { stop() { stopped++; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const context = {
    createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    createAnalyser: () => ({ getFloatTimeDomainData(data) { data.fill(level); } }),
  };
  function capture() {
    const recording = record(context, stream, () => {});
    now += 1000;
    sample();
    recording.stop();
    return recording.done;
  }
  await assert.rejects(capture(), /No audio heard/);
  level = 0.2;
  const file = await capture();
  assert.equal(file.type, "audio/mp4");
  assert.equal(file.size, 5);
  assert.equal(stopped, 2);
});

test("missing key produces setup guidance without exposing a credential", async () => {
  const saved = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const response = await transcribe(request(new FormData()));
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /env.local/);
  } finally {
    process.env.OPENAI_API_KEY = saved;
  }
});

const options = {
  file: new File(["mock"], "turn.webm", { type: "audio/webm" }),
  history: [{ role: "user", content: "My name is Sam." }, { role: "assistant", content: "Hi Sam." }],
  signal: new AbortController().signal,
  voice: "marin",
  report: () => {},
  update: () => {},
};

test("the cascade sends audio, then conversation, then only the reply and voice", async t => {
  const calls = [], events = [], stages = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(url);
    if (url === "/api/transcribe") {
      assert.equal(init.body.get("audio").size, 4);
      return Response.json({ text: "What is my name?" });
    }
    if (url === "/api/reply") {
      assert.deepEqual(JSON.parse(init.body).messages, [...options.history, { role: "user", content: "What is my name?" }]);
      return Response.json({ text: "Sam." });
    }
    assert.deepEqual(JSON.parse(init.body), { voice: "marin", text: "Sam." });
    return new Response(new Uint8Array([0, 1]));
  });
  const audio = await runPipeline({ ...options, update: items => events.push(items), report: name => stages.push(name) });
  assert.deepEqual(calls, ["/api/transcribe", "/api/reply", "/api/speak"]);
  assert.deepEqual(stages, ["Speech to text", "Text response", "Text to speech"]);
  assert.deepEqual(events.map(items => items.at(-1).role), ["user", "assistant"]);
  assert.equal(audio.byteLength, 2);
});

test("speech failure preserves the written response", async t => {
  const updates = [];
  t.mock.method(globalThis, "fetch", async url => url === "/api/speak"
    ? Response.json({ error: "Voice unavailable" }, { status: 502 })
    : Response.json({ text: "Hi" }));
  await assert.rejects(runPipeline({ ...options, update: items => updates.push(items) }), /Voice unavailable/);
  assert.equal(updates.at(-1).at(-1).role, "assistant");
});

test("the SDK collects multiple audio events and closes the socket", async t => {
  const original = globalThis.WebSocket;
  let sent, closed = false;
  class MockSocket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      super();
      queueMicrotask(() => {
        this.dispatchEvent(new Event("open"));
        this.emit({ type: "session.created" });
      });
    }
    emit(value) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
    }
    send(value) {
      sent = JSON.parse(value);
      this.emit({ type: "response.output_audio.delta", delta: "AAE=" });
      this.emit({ type: "response.output_audio.delta", delta: "AgM=" });
      this.emit({ type: "response.done", response: { status: "completed" } });
    }
    close() { closed = true; }
  }
  globalThis.WebSocket = MockSocket;
  t.after(() => { globalThis.WebSocket = original; });
  const result = await speak(request(JSON.stringify({ text: "Hello.", voice: "marin" })));
  assert.equal(result.status, 200);
  assert.deepEqual([...new Uint8Array(await result.arrayBuffer())], [0, 1, 2, 3]);
  assert.equal(sent.response.input[0].content[0].text, "Hello.");
  assert.equal(sent.response.conversation, "none");
  assert.equal(closed, true);
});

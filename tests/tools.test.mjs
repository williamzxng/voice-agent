import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/tools/route.ts";
import { createLiveTurns } from "../lib/liveTurns.ts";

const origin = "http://127.0.0.1:3001";
function request(data, headers = {}) {
  const body = JSON.stringify(data);
  return POST(new Request(origin + "/api/tools", {
    method: "POST", body,
    headers: { origin, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...headers },
  }));
}
const weather = { name: "weather", arguments: '{"location":"Sydney, Australia"}' };
const calculator = { name: "calculator", arguments: '{"operation":"multiply","a":17,"b":23}' };

test("server rejects cross-origin requests, unknown actions, malformed input and model approvals", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response());
  assert.equal((await request(weather, { origin: "https://external.example" })).status, 403);
  assert.equal((await request(weather, { "content-type": "text/plain" })).status, 415);
  assert.equal((await request(weather, { "content-length": "9000" })).status, 413);
  for (const item of [
    { name: "send_email", arguments: "{}" }, { ...weather, approved: true },
    { ...weather, arguments: "broken" }, { ...weather, arguments: '{"location":"Sydney","approved":true}' },
    { ...weather, arguments: '{"location":"https://example.com"}' }, { ...weather, arguments: '{"location":"1 Test Street"}' },
  ]) assert.equal((await request(item)).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test("calculator validates operations, finite numbers and edge cases", async () => {
  for (const [operation, value] of [["add", 10], ["subtract", 6], ["multiply", 16], ["divide", 4]]) {
    const args = JSON.stringify({ operation, a: 8, b: 2 });
    assert.deepEqual(await (await request({ ...calculator, arguments: args })).json(), { value });
  }
  for (const args of ['{"operation":"divide","a":1,"b":0}', '{"operation":"multiply","a":1e308,"b":9}',
    '{"operation":"add","a":"1","b":3}', '{"operation":"eval","a":1,"b":2}', 'invalid']) {
    assert.ok((await (await request({ ...calculator, arguments: args })).json()).error);
  }
});

test("approval is single use, bound to the displayed location, and consumed before fetching", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    if (url.hostname === "geocoding-api.open-meteo.com") {
      assert.equal(url.searchParams.get("name"), "Sydney, Australia");
      return Response.json({ results: [{ name: "Sydney", country: "Australia", latitude: -33.87, longitude: 151.21 }] });
    }
    assert.equal(url.hostname, "api.open-meteo.com");
    assert.equal(url.searchParams.get("latitude"), "-33.87");
    return Response.json({ timezone: "Australia/Sydney", current: {
      time: "2026-12-22T10:00", temperature_2m: 24, weather_code: 0, precipitation: 0, wind_speed_10m: 10,
    } });
  });
  const response = await request(weather);
  assert.equal(response.status, 202);
  const { ticket, location } = await response.json();
  assert.equal(location, "Sydney, Australia");
  assert.equal((await request({ ticket, approved: true, location: "Another city" })).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
  const result = await (await request({ ticket, approved: true })).json();
  assert.equal(result.value.temperatureC, 24);
  assert.equal(result.value.conditions, "Clear sky");
  assert.equal((await request({ ticket, approved: true })).status, 409);
  assert.equal(fetch.mock.callCount(), 2);
});

test("declined and expired tickets never call the weather provider", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response());
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const first = await (await request(weather)).json();
  const denied = await request({ ticket: first.ticket, approved: false });
  assert.match((await denied.json()).error, /declined/);
  assert.equal((await request({ ticket: first.ticket, approved: true })).status, 409);
  const next = await (await request(weather)).json();
  now += 61_000;
  assert.equal((await request({ ticket: next.ticket, approved: true })).status, 409);
  assert.equal(fetch.mock.callCount(), 0);
});

const tick = () => new Promise(setImmediate);
function callSession(t, fetch) {
  const events = [], activity = [];
  const network = t.mock.method(globalThis, "fetch", fetch);
  const session = createLiveTurns({
    send: e => events.push(e), muteOutput() {}, render() {}, fail: assert.fail, activity: entry => activity.push(entry),
  });
  t.after(session.close);
  let now = 0;
  function frames(rms, n) {
    for (let i = 0; i < n; i++) session.sample(rms, now += 50);
  }
  frames(0, 10);
  frames(0.1, 5);
  session.handle({ type: "conversation.item.input_audio_transcription.delta", item_id: "u1", delta: "Question" });
  frames(0, 20);
  session.handle({ type: "input_audio_buffer.committed", item_id: "u1" });
  session.handle({ type: "response.created", response: { id: "r1" } });
  function finish(calls, id = "r1") {
    const output = calls.map((call, i) => ({ type: "function_call", status: "completed", call_id: id + "-" + i, ...call }));
    session.handle({ type: "response.done", response: { id, status: "completed", output } });
  }
  return { ...session, events, activity, network, frames, finish };
}

test("waits for the preamble, sends one output per completed call, then requests one spoken reply", async t => {
  const s = callSession(t, async () => Response.json({ value: 391 }));
  s.handle({ type: "output_audio_buffer.started", response_id: "r1" });
  s.finish([calculator, calculator, { ...calculator, status: "incomplete" }]);
  assert.equal(s.network.mock.callCount(), 0);
  s.handle({ type: "output_audio_buffer.stopped", response_id: "r1" });
  s.finish([calculator]);
  await tick();
  assert.equal(s.network.mock.callCount(), 2);
  assert.deepEqual(s.events.filter(e => e.item).map(e => e.item.call_id), ["r1-0", "r1-1"]);
  assert.equal(s.events.at(-2).item.type, "function_call_output");
  assert.deepEqual(JSON.parse(s.events.at(-2).item.output), { value: 391 });
  assert.equal(s.events.at(-1).type, "response.create");
  assert.equal(s.activity.at(-1).detail, "17 × 23 = 391");
});

test("a confirmation requires the matching UI decision and never passes the ticket to the model", async t => {
  const s = callSession(t, async (_, init) => {
    const body = JSON.parse(init.body);
    if (body.name) return Response.json({ ticket: "private-ticket", location: "Sydney" }, { status: 202 });
    assert.deepEqual(body, { approved: false, ticket: "private-ticket" });
    return Response.json({ error: "Declined" });
  });
  s.finish([weather]);
  await tick();
  assert.equal(s.activity.at(-1).status, "Confirm");
  s.decide("wrong", true);
  assert.equal(s.network.mock.callCount(), 1);
  s.decide("r1-0", false);
  s.decide("r1-0", true);
  await tick();
  assert.equal(s.network.mock.callCount(), 2);
  assert.equal(s.activity.at(-1).status, "Declined");
  assert.equal(s.events.at(-1).response.tool_choice, "none");
  assert.doesNotMatch(JSON.stringify(s.events), /private-ticket/);
});

test("barge-in dismisses pending permission and a stale click cannot run it", async t => {
  const s = callSession(t, async () => Response.json({ ticket: "unused", location: "Sydney" }, { status: 202 }));
  s.finish([weather]);
  await tick();
  s.frames(0, 8);
  s.frames(0.1, 4);
  s.decide("r1-0", true);
  await tick();
  assert.equal(s.activity.at(-1).status, "Cancelled");
  assert.equal(s.network.mock.callCount(), 1);
  assert.match(s.events.at(-1).item.output, /Cancelled/);
});

test("barge-in aborts an in-flight tool and discards any late result", async t => {
  let release, signal;
  const s = callSession(t, (_, init) => {
    signal = init.signal;
    return new Promise(resolve => { release = resolve; });
  });
  s.finish([calculator]);
  s.frames(0, 10);
  s.frames(0.1, 4);
  assert.equal(signal.aborted, true);
  release(Response.json({ value: 391 }));
  await tick();
  assert.equal(s.activity.at(-1).status, "Cancelled");
  assert.equal(s.events.filter(e => e.type === "response.create").length, 1);
  assert.doesNotMatch(JSON.stringify(s.events), /391/);
});

test("a partial 25 followed by a final 25,000 reruns the real calculator with a fresh call ID", async t => {
  const s = callSession(t, async (_, init) => request(JSON.parse(init.body)));
  const stale = { name: "calculator", arguments: JSON.stringify({ operation: "multiply", a: 25, b: 4 }) };
  s.finish([stale]);
  await tick();
  assert.equal(s.activity.at(-1).detail, "25 × 4 = 100");
  s.handle({ type: "response.created", response: { id: "answer1" } });
  s.handle({ type: "output_audio_buffer.started", response_id: "answer1" });
  s.handle({ type: "output_audio_buffer.stopped", response_id: "answer1" });
  s.frames(0, 10);
  s.frames(.06, 5);
  s.handle({ type: "conversation.item.input_audio_transcription.delta", item_id: "u2", delta: "25" });
  s.frames(0, 20);
  s.handle({ type: "input_audio_buffer.committed", item_id: "u2" });
  assert.equal(s.events.at(-1).type, "input_audio_buffer.commit");
  s.handle({ type: "conversation.item.input_audio_transcription.completed", item_id: "u2", transcript: "25,000." });
  assert.equal(s.events.at(-1).response.tool_choice.name, "calculator");
  s.handle({ type: "response.created", response: { id: "r2" } });
  s.finish([stale], "r2");
  await tick();
  assert.equal(s.network.mock.callCount(), 2);
  assert.equal(s.activity.at(-1).detail, "25,000 × 4 = 100,000");
  const outputs = s.events.filter(e => e.item).map(e => e.item);
  assert.deepEqual(outputs.map(o => o.call_id), ["r1-0", "r2-0"]);
  assert.deepEqual(JSON.parse(outputs[1].output),
    { value: 100000, calculation: { operation: "multiply", a: 25000, b: 4 } });
  assert.equal(s.events.at(-1).response.tool_choice, "none");
});

test("an interrupted ordering question rechecks the full latest expression, never the prior answer", async t => {
  const s = callSession(t, async (_, init) => request(JSON.parse(init.body)));
  s.finish([{ name: "calculator", arguments: '{"operation":"add","a":25000,"b":10}' }]);
  await tick();
  s.handle({ type: "response.created", response: { id: "first" } });
  s.handle({ type: "output_audio_buffer.started", response_id: "first" });
  s.handle({ type: "output_audio_buffer.stopped", response_id: "first" });
  async function say(item_id, transcript) {
    s.frames(0, 10);
    s.frames(.08, 5);
    s.handle({ type: "conversation.item.input_audio_transcription.delta", item_id, delta: transcript.slice(0, 12) });
    s.frames(0, 18);
    s.handle({ type: "input_audio_buffer.committed", item_id });
    s.handle({ type: "conversation.item.input_audio_transcription.completed", item_id, transcript });
    await tick();
  }
  await say("second", "Forty-five thousand plus ten plus five plus a thousand times by ten.");
  assert.equal(s.activity.at(-1).steps[0], "1,000 × 10 = 10,000");
  s.handle({ type: "response.created", response: { id: "explain" } });
  s.handle({ type: "output_audio_buffer.started", response_id: "explain" });
  await say("third", "Can you tell me about ordering, if that's correct? Was that what I said before?");
  assert.ok(s.events.some(e => e.type === "response.cancel" && e.response_id === "explain"));
  assert.equal(s.network.mock.callCount(), 3);
  const done = s.activity.filter(entry => entry.status === "Done");
  assert.deepEqual(done.map(entry => entry.detail), [
    "25,000 + 10 = 25,010", "45,000 + 10 + 5 + 1,000 × 10 = 55,015", "45,000 + 10 + 5 + 1,000 × 10 = 55,015",
  ]);
  assert.equal(s.events.at(-1).response.tool_choice, "none");
  assert.match(s.events.at(-1).response.instructions, /55015/);
  assert.doesNotMatch(s.events.at(-1).response.instructions, /25,000|35015/);
});

function currency(amount, from, to) {
  return { name: "currency_exchange", arguments: JSON.stringify({ amount, from, to }) };
}

test("currency lookups share only the pair and round to the target currency", async t => {
  const quotes = { USD: .653456, JPY: 101.7389, KWD: .213456 };
  const provider = t.mock.method(globalThis, "fetch", async (url, init) => {
    const to = String(url).split("/").at(-1);
    assert.equal(url, "https://api.frankfurter.dev/v2/rate/AUD/" + to);
    assert.equal(init.body, undefined);
    assert.equal(init.cache, "no-store");
    return Response.json({ base: "AUD", quote: to, rate: quotes[to], date: "2026-12-21" });
  });
  for (const [to, expected] of [["USD", 65.35], ["JPY", 10174], ["KWD", 21.346]]) {
    const res = await request(currency(100, "aud", to.toLowerCase()));
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { value: {
      from: "AUD", to, amount: 100, convertedAmount: expected, rateDate: "2026-12-21",
      source: "Frankfurter", rate: quotes[to],
    } });
  }
  assert.equal(provider.mock.callCount(), 3);
});

test("invalid input and same-currency requests require no provider calls", async t => {
  const provider = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const call of [currency("100", "AUD", "EUR"), currency(2, "A$", "USD"),
    currency(7, "USD", "AUD/JPY"), currency(4, "ZZZ", "ZZZ")]) {
    assert.ok((await (await request(call)).json()).error);
  }
  const { value } = await (await request(currency(25000, "AUD", "aud"))).json();
  assert.equal(value.convertedAmount, 25000);
  assert.equal(value.rate, 1);
  assert.equal(value.rateDate, null);
  assert.equal(provider.mock.callCount(), 0);
});

test("currency errors never turn into invented or reversed rates", async t => {
  const quote = { base: "AUD", quote: "USD", rate: .65, date: "2026-12-21" };
  const provider = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const call = currency(5, "AUD", "USD");
  assert.match((await (await request(call)).json()).error, /no reference rate/i);
  for (const replacement of [{ rate: 0 }, { base: "USD", quote: "AUD" }, { date: "invalid" }, { rate: 1e308 }]) {
    provider.mock.mockImplementation(async () => Response.json({ ...quote, ...replacement }));
    assert.ok((await (await request(call)).json()).error);
  }
});

test("a voice conversion shows grouped amounts and returns the dated result to the original call", async t => {
  const value = { amount: 25000, from: "AUD", to: "USD", rate: .65432, rateDate: "2026-12-21",
    convertedAmount: 16358, source: "Frankfurter" };
  const s = callSession(t, async () => Response.json({ value }));
  s.finish([currency(25000, "AUD", "USD")]);
  await tick();
  const row = s.activity.at(-1);
  assert.equal(row.detail, "AUD 25,000.00 = USD 16,358.00");
  assert.deepEqual(row.conversion, value);
  assert.deepEqual(s.activity.map(a => a.status), ["Running", "Done"]);
  assert.equal(s.events.at(-2).item.call_id, "r1-0");
  assert.deepEqual(JSON.parse(s.events.at(-2).item.output), { value });
});

test("dollar clarification distinguishes ordinary questions and qualified currency names", async () => {
  const { needsDollarClarification } = await import("../lib/currencySpeech.ts");
  for (const phrase of ["Convert $100 to USD", "A hundred bucks in yen", "What is 300 euros in dollars?",
    "Convert a hundred dollars to Japanese yen.", "Convert dollars to Aussie dollars"]) {
    assert.equal(needsDollarClarification(phrase), true, phrase);
  }
  for (const phrase of ["Convert twenty-five thousand Australian dollars to U.S. dollars.",
    "Convert US$50 into Australian dollars", "What's 25K AUD in euros?", "Aussie dollars to Japanese yen",
    "I meant Australian dollars.", "What is a dollar coin?", "What is ten dollars plus five dollars?"]) {
    assert.equal(needsDollarClarification(phrase), false, phrase);
  }
});

import type { RealtimeClientEvent, RealtimeServerEvent } from "openai/resources/realtime/realtime";
import { liveTranscript, markInterrupted, type Line } from "./liveTranscript.ts";
import { createDetector } from "./vad.ts";
import { createToolRunner, type Call } from "./liveTools.ts";
import { needsCurrencyCaption, needsDollarClarification } from "./currencySpeech.ts";
import { readCalculation, scaleCorrection, type Calculation } from "./numberCorrection.ts";
import { asksAboutOrder, parseExpression, type Token } from "./expression.ts";
import type { Activity, ToolResult } from "./toolTypes.ts";

export type TurnState = "Listening" | "Speech detected" | "Thinking" | "Speaking";

type Controls = {
  send: (event: RealtimeClientEvent) => void;
  muteOutput: (muted: boolean) => void;
  render: (state: TurnState, lines: Line[], error?: string) => void;
  activity: (entry: Activity) => void;
  fail: (error: string) => void;
  speechEnded?: (lastVoice: number, committed: number) => void;
  resetTurn?: () => void;
};

// A response can finish generating before the last audio reaches the browser.
// Keep its ID until playback ends so late events cannot change the next turn.
type Reply = { id?: string; generating: boolean; calls?: Call[] };
const maxCalls = 5;

export function createLiveTurns({ send, muteOutput, render, activity, fail, speechEnded, resetTurn }: Controls) {
  const tools = createToolRunner(activity);
  const seenCalls = new Set<string>();
  let running: AbortController | undefined;
  const unfinished = new Set<Call>();
  let callCount = 0;
  let state: TurnState = "Listening";
  let lines: Line[] = [];
  let detect = createDetector();
  let newWords = false;
  const committed = new Set<string>();
  const discarded = new Set<string>();
  let muted = false;
  let outstandingCommits = 0;
  let outstandingReplies = 0;
  let waitingForText: string | undefined;
  let previous: Calculation | undefined;
  let lastExpression: Token[] | undefined;
  let expressionId = 0;
  let correction: Calculation | undefined;
  let captionTimer: ReturnType<typeof setTimeout>;
  const finalCaptions = new Set<string>();
  let reply: Reply | undefined;
  let timer: ReturnType<typeof setTimeout>;

  function change(next: TurnState, error?: string) {
    state = next;
    render(state, lines, error);
  }

  function listen(error?: string) {
    clearTimeout(timer);
    clearTimeout(captionTimer);
    // WebRTC audio and control events can arrive in either order. A short
    // successful reply may still be buffered locally after the stop event.
    if (error) resetTurn?.();
    reply = undefined;
    waitingForText = undefined;
    change("Listening", error);
  }

  function beginReply(text: string) {
    clearTimeout(captionTimer);
    waitingForText = undefined;
    if (needsDollarClarification(text)) {
      previous = correction = lastExpression = undefined;
      speak("Ask only which dollar currency the user means, for example Australian or US dollars. Wait for clarification. Do not give a conversion yet.");
      return;
    }
    const expression = parseExpression(text);
    const checking = !expression && !!lastExpression && asksAboutOrder(text);
    if (!checking) lastExpression = expression;
    if (lastExpression) {
      previous = correction = undefined;
      void calculateExpression(lastExpression, checking);
      return;
    }
    const edit = previous && scaleCorrection(previous, text);
    previous = undefined;
    correction = edit === "ambiguous" ? undefined : edit;
    respond(false, edit);
  }

  // Keep the user's expression across barge-in, never a partially evaluated
  // total. An order-of-operations question runs the whole calculation again.
  async function calculateExpression(expression: Token[], checking: boolean) {
    running = new AbortController();
    const { signal } = running;
    const result = await tools.run({
      name: "calculator", call_id: "expression-" + ++expressionId,
      arguments: JSON.stringify({ expression }),
    }, signal);
    if (signal.aborted) return;
    running = undefined;
    const instructions = "error" in result
      ? "The calculator could not complete this expression. State the error briefly and ask for clarification. " + result.error
      : (checking
        ? "Answer in at most two short sentences. Say which operation comes first and its result, then the exact final total. No other commentary."
        : "Read the expression and the exact final answer in one sentence. Do not add a preamble.") +
        " Use only these verified calculator results for this question. " + JSON.stringify(result);
    speak(instructions);
  }

  function speak(instructions: string) {
    reply = { generating: true };
    outstandingReplies++;
    send({ type: "response.create", response: { tool_choice: "none", instructions } });
  }

  function respond(final = false, edit?: Calculation | "ambiguous") {
    waitingForText = undefined;
    reply = { generating: true };
    outstandingReplies++;
    if (edit) {
      // Only validated numbers and operation names go into instructions.
      const response = edit === "ambiguous" ? {
        tool_choice: "none" as const,
        instructions: "Ask which number in the previous calculation to replace. Do not guess or calculate yet.",
      } : {
        tool_choice: { type: "function" as const, name: "calculator" },
        instructions: "The user corrected the scale of one operand. Call calculator once with these corrected arguments and wait for the result. " + JSON.stringify(edit),
      };
      send({ type: "response.create", response });
      return;
    }
    // The default conversation holds context across turns on this peer.
    send(final ? { type: "response.create", response: { tool_choice: "none" } } : { type: "response.create" });
  }

  function output(call: Call, result: ToolResult & { calculation?: Calculation }) {
    send({ type: "conversation.item.create", item: {
      type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result),
    } });
  }

  // Return every result to its original call, then request one spoken answer.
  // Run sequentially so the user only sees one confirmation at a time.
  async function runTools(calls: Call[]) {
    clearTimeout(timer);
    reply = undefined;
    change("Thinking");
    running = new AbortController();
    const { signal } = running;
    let failed = false;
    for (const call of calls) {
      if (signal.aborted) return;
      callCount++;
      // Execute the resolved correction even if the model echoes its old arguments.
      const effective = correction && call.name === "calculator"
        ? { ...call, arguments: JSON.stringify(correction) } : call;
      const result = callCount <= maxCalls
        ? await tools.run(effective, signal)
        : { error: "Tool limit reached for this turn." };
      if (signal.aborted) return;
      unfinished.delete(call);
      const calculation = call.name === "calculator" && "value" in result
        ? readCalculation(effective.arguments) : undefined;
      previous = callCount === 1 ? calculation : undefined;
      output(call, correction && calculation ? { ...result, calculation } : result);
      if ("error" in result) failed = true;
    }
    if (signal.aborted) return;
    running = undefined;
    timer = setTimeout(() => fail("The reply timed out. Reconnect to try again."), 60_000);
    respond(failed || !!correction || callCount >= maxCalls);
  }

  function interrupt() {
    clearTimeout(timer);
    clearTimeout(captionTimer);
    waitingForText = undefined;
    running?.abort();
    running = undefined;
    // Close pending calls in the conversation without asking for a stale reply.
    for (const call of unfinished) output(call, { error: "Cancelled by interruption." });
    unfinished.clear();
    if (!reply) return;
    const { id, generating } = reply;
    reply = undefined;
    muteOutput(true);
    if (generating) send({ type: "response.cancel", response_id: id });
    // For WebRTC this also truncates unplayed audio in the server conversation.
    // Never clear the INPUT here: it already contains the user's first words.
    send({ type: "output_audio_buffer.clear" });
    if (id) lines = markInterrupted(lines, id);
  }

  function setMuted(value: boolean, clearBuffer = true) {
    if (value === muted) return;
    muted = value;
    detect = createDetector();
    newWords = false;
    if (value && !outstandingCommits) {
      // Discard only an unfinished question. Already submitted turns, tool
      // approvals and the assistant's audio continue independently.
      for (const line of lines) {
        if (line.role === "user" && !committed.has(line.id)) discarded.add(line.id);
      }
      const previousCount = lines.length;
      lines = lines.filter(line => !discarded.has(line.id));
      if (state === "Speech detected") listen();
      else if (previousCount !== lines.length) render(state, lines);
    }
    if (clearBuffer) send({ type: "input_audio_buffer.clear" });
  }

  function sample(rms: number, now: number) {
    if (muted) return;
    const activity = detect(rms, now, newWords);
    newWords = false;
    if (activity === "start") {
      resetTurn?.();
      if (state === "Thinking" || state === "Speaking") interrupt();
      callCount = 0;
      change("Speech detected");
    }
    if (typeof activity === "object") {
      speechEnded?.(activity.lastVoice, now);
      detect = createDetector();
      change("Thinking");
      outstandingCommits++;
      timer = setTimeout(() => fail("The reply timed out. Reconnect to try again."), 60_000);
      send({ type: "input_audio_buffer.commit" });
    }
  }

  function handle(event: RealtimeServerEvent) {
    // Ignore playback, generation and caption events from an interrupted reply.
    if ("response_id" in event && (!reply || event.response_id !== reply.id)) return;
    if ("item_id" in event && event.item_id && discarded.has(event.item_id)) return;
    if (muted && (event.type === "conversation.item.input_audio_transcription.delta" ||
        event.type === "conversation.item.input_audio_transcription.completed" ||
        event.type === "conversation.item.input_audio_transcription.failed") &&
        !outstandingCommits && !committed.has(event.item_id)) {
      discarded.add(event.item_id);
      return;
    }
    const updated = liveTranscript(lines, event);
    if (updated !== lines) {
      lines = updated;
      render(state, lines);
    }

    switch (event.type) {
      case "conversation.item.input_audio_transcription.delta":
        if (!outstandingCommits && !committed.has(event.item_id) && event.delta?.trim()) newWords = true;
        break;
      case "input_audio_buffer.committed":
        if (committed.has(event.item_id)) break;
        committed.add(event.item_id);
        // A second turn can start before an earlier acknowledgement arrives.
        if (!outstandingCommits) break;
        outstandingCommits--;
        if (outstandingCommits > 0) break;
        newWords = false;
        if (state !== "Thinking" || reply || running || waitingForText) break;
        {
          const text = lines.find(line => line.id === event.item_id)?.content.trim();
          if (!text) waitingForText = event.item_id;
          else if (!finalCaptions.has(event.item_id) &&
              (previous || lastExpression || needsCurrencyCaption(text) || /\b(plus|minus|times|multiplied|divided)\b|[+×÷−]/i.test(text))) {
            // A partial "twenty-five" can still become "twenty-five thousand".
            waitingForText = event.item_id;
            captionTimer = setTimeout(() => {
              const partial = lines.find(line => line.id === event.item_id)?.content ?? "";
              if (needsDollarClarification(partial)) beginReply(partial);
              else if (parseExpression(partial)) listen("Couldn’t confirm the full calculation. Please repeat it.");
              else beginReply("");
            }, 1500);
          } else beginReply(text);
        }
        break;
      case "conversation.item.input_audio_transcription.completed":
        finalCaptions.add(event.item_id);
        if (waitingForText === event.item_id) {
          if (event.transcript.trim()) beginReply(event.transcript);
          else listen("No speech heard. Try speaking closer to the mic.");
        }
        break;
      case "conversation.item.input_audio_transcription.failed":
        if (waitingForText === event.item_id) listen("Couldn’t hear that clearly. Please try again.");
        break;
      case "response.created":
        if (!outstandingReplies) break;
        outstandingReplies--;
        if (outstandingReplies > 0) break;
        if (reply && !reply.id) {
          reply.id = event.response.id;
          muteOutput(false);
        }
        break;
      case "output_audio_buffer.started":
        change("Speaking");
        break;
      case "response.done":
        if (!reply?.generating || event.response.id !== reply.id) break;
        reply.generating = false;
        if (event.response.status === "completed") {
          const calls: Call[] = [];
          for (const item of event.response.output ?? []) {
            if (item.type !== "function_call" || !item.call_id || seenCalls.has(item.call_id)) continue;
            if (item.status && item.status !== "completed") continue;
            seenCalls.add(item.call_id);
            calls.push({ name: item.name, arguments: item.arguments, call_id: item.call_id });
          }
          if (calls.length) {
            for (const call of calls) unfinished.add(call);
            // Some responses include a spoken preamble before a function call.
            if (state === "Speaking") reply.calls = calls;
            else void runTools(calls);
          }
        }
        if (event.response.status !== "completed" && state !== "Speaking") {
          listen("Couldn’t finish the reply. Please try again.");
        }
        break;
      case "output_audio_buffer.stopped":
        if (reply?.calls) void runTools(reply.calls);
        else listen();
        break;
      case "error":
        // A response can finish on the server just before cancellation arrives.
        if (event.error.code === "response_cancel_not_active") break;
        if (event.error.code === "input_audio_buffer_commit_empty") {
          if (outstandingCommits) outstandingCommits--;
          if (state === "Thinking" && !reply) listen("No audio received. Please speak again.");
        } else {
          fail("OpenAI couldn’t continue this session. Reconnect to try again.");
        }
    }
  }

  function close() {
    clearTimeout(timer);
    clearTimeout(captionTimer);
    running?.abort();
  }
  return { handle, sample, setMuted, decide: tools.decide, close };
}

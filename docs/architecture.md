# How the voice agent works

Both modes share the voice selector, transcript and audio level display in `app/page.tsx`. They use different paths for speech and keep independent conversation history in memory. The app identifies the voice as AI-generated. Only server code reads the OpenAI key.

## Push to talk

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js
  participant O as OpenAI
  B->>B: Hold, record, release
  B->>N: POST /api/transcribe with audio file
  N->>O: Transcribe recording
  O-->>N: User text
  N-->>B: Show user text
  B->>N: POST /api/reply with recent messages
  N->>O: Generate a text reply
  O-->>N: Assistant text
  N-->>B: Show assistant text
  B->>N: POST /api/speak with reply and voice
  N->>O: Narrate reply over WebSocket
  O-->>N: Audio chunks
  N-->>B: Mono PCM at 24 kHz
  B->>B: Play with Web Audio
```

- `lib/useVoice.ts` owns the gesture, permission request, recording and playback. `lib/audio.ts` uses MediaRecorder, waits for the final chunk and stops the microphone. An analyser rejects near-silence.
- `lib/pipeline.ts` times three sequential requests. The browser sends up to 20 recent messages to the text model. If narration fails, the written answer remains available.
- `app/api/speak/synthesize.ts` opens a separate Realtime WebSocket for narration. The server collects the full reply before returning it. Each request adds transfer and model time. The reply model sees text, so this mode loses vocal tone.

## Live

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js
  participant O as OpenAI
  participant W as Open-Meteo
  B->>N: WebRTC offer, voice and style
  N->>O: Authenticated session request
  O-->>N: WebRTC answer
  N-->>B: WebRTC answer
  loop Connected conversation
    B->>O: Mic audio track
    O-->>B: Input captions
    B->>O: Commit after pause, request reply
    opt Tool requested
      O-->>B: Function call
      B->>N: Validate name and arguments
      opt Weather
        N-->>B: Location and one-time ticket
        B->>N: Ticket and user decision
        opt Approved
          N->>W: City search and forecast
          W-->>N: Current conditions
        end
      end
      N-->>B: Result or error
      B->>O: Function output and follow-up
    end
    O-->>B: Audio track, captions and usage
  end
```

- `lib/realtime.ts` waits for the peer connection, event channel and session to be ready. Audio then travels directly between the browser and OpenAI. Input captions help detect quiet speech and display the transcript. The model responds to audio itself.
- `lib/vad.ts` samples every 50 ms, adapts to steady noise and ends a turn after about 850 ms of quiet. `lib/liveTurns.ts` commits the turn, coordinates tool calls and handles interruption. It mutes the old output, cancels generation when needed and clears queued playback. Response IDs keep late captions out of the next answer.
- `lib/liveTools.ts` runs calls sequentially. The calculator runs on the server. Weather needs an on-screen decision before sending a place to Open-Meteo. A one-use ticket is tied to that location. Tickets live in the local server process and expire after 60 seconds.
- `lib/liveStats.ts` counts reported usage once per response or caption item. Costs are estimates. Time to first audio includes the pause and any spoken preamble counts as the start of a reply. Audio and control packets travel separately, so the meter allows a brief window after the stop event to catch short replies.
- Muting disables the outgoing audio track and clears unsubmitted input. Ending stops all tracks and closes the session. Brief disconnections pause the mic for up to eight seconds. A new connection starts a new conversation.

## Local scope

The browser duration limit, same-origin checks and one-process approval tickets are suitable for local testing. Public access would require authentication, server-side usage limits and a shared store for approval decisions. The local evaluation page is generated separately and omitted from source control.

## Arithmetic in Live mode

For a recognised multi-operator expression, the browser converts the caption into numbers, operators and brackets in spoken order. The backend validates these tokens, resolves brackets, then evaluates multiplication and division before addition and subtraction. Operations at the same precedence run left to right. The calculator returns an ordered list of steps and a final value. The browser displays these and uses the verified result to guide the spoken response.

An immediate question about ordering reuses the latest expression and runs the calculator again, even after an interruption. Single-operation questions continue through the model's calculator function. Brief scale corrections such as “twenty-five thousand” can update one matching operand from the previous calculation.

## Currency conversion in Live mode

The Realtime session exposes `currency_exchange` alongside the calculator and weather tools. A conversion takes an amount, a source currency and a target currency. The agent asks which dollar currency the speaker means when it hears an ambiguous request.

The Next.js handler in `app/api/tools/currency.ts` reuses the agentic chatbot's converter. It validates the inputs and sends the two currency codes to [Frankfurter](https://frankfurter.dev/). The amount stays out of that provider request. The handler verifies the pair, multiplies the amount by the latest published reference rate, then rounds using the target currency's usual precision. The activity card displays both amounts, the rate, publication date and source. Same-currency requests skip the provider.

This tool estimates a conversion. It cannot transfer funds, obtain a bank quote or look up a historical rate. If the provider fails, the app returns an error instead of falling back to a remembered rate.

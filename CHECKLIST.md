# Voice Agent

**48/48 steps complete** · [Interactive demo](https://williamzxng.github.io/voice-agent/) · [Project overview](README.md)

The full app runs locally. GitHub Pages hosts the interactive demo with scripted audio and no API key.

## Phase 1 — Basic voice pipeline (9/9)

### Part A — Capture audio

- [x] Initialise the project and dependencies
- [x] Create the soft pink interface
- [x] Request microphone permission
- [x] Record audio with MediaRecorder

### Part B — Generate a spoken reply

- [x] Transcribe the recording
- [x] Send the transcript to the language model
- [x] Convert the text reply into speech
- [x] Play the reply through the browser
- [x] Display both sides of the conversation

[Follow the three requests](lib/pipeline.ts)

## Phase 2 — Real-time voice communication (7/7)

### Part A — Connect

- [x] Integrate the OpenAI Realtime API
- [x] Authenticate the session on the server
- [x] Establish a WebRTC connection

### Part B — Stream

- [x] Stream microphone audio while connected
- [x] Receive and play streamed audio
- [x] Display live transcripts
- [x] Manage connection and disconnection

[Session setup](app/api/realtime/route.ts) · [Browser connection](lib/realtime.ts)

## Phase 3 — Natural conversation (8/8)

### Part A — Detect turns

- [x] Detect voice activity
- [x] End a turn automatically after a pause
- [x] Adapt to background noise and silence
- [x] Configure voice and speaking personality

### Part B — Interrupt and follow up

- [x] Let the speaker interrupt an answer
- [x] Cancel interrupted responses
- [x] Synchronise conversation state after interruptions
- [x] Maintain context across turns

[Voice detector](lib/vad.ts) · [Turn handling](lib/liveTurns.ts)

## Phase 4 — Agentic voice capabilities (7/7)

### Part A — Call tools in Live mode

- [x] Integrate function calling
- [x] Reuse the agentic chatbot calculator
- [x] Integrate current weather lookup
- [x] Return results to the voice model

### Part B — Validate and approve

- [x] Validate arguments and execute tools on the server
- [x] Display tool activity
- [x] Require confirmation before sharing a city with an external weather service

The approval example uses a one-use location ticket. No tool sends messages, spends money or moves funds. [Currency conversion](app/api/tools/currency.ts) was added beyond the original scope.

## Phase 5 — Audio experience and reliability (8/8)

### Part A — Give the speaker control

- [x] Animate the orb in response to audio
- [x] Show listening, thinking and speaking states
- [x] Add mute and end-session controls
- [x] Handle microphone permission errors

### Part B — Recover and measure

- [x] Handle connection failures and reconnection
- [x] Measure speech-to-response latency
- [x] Track API usage and estimated Live session costs
- [x] Limit Live session duration

[Controls](components/LiveSession.tsx) · [Usage and timing](lib/liveStats.ts)

## Phase 6 — Evaluations and portfolio (9/9)

### Part A — Measure behaviour

- [x] Evaluate transcription accuracy
- [x] Measure response latency
- [x] Check interruption handling
- [x] Score spoken tool calls
- [x] Test synthetic speech with different accent prompts and levels of noise
- [x] Test longer conversations with 12 Live turns and 100 simulated turns

### Part B — Present the project

- [x] Polish desktop and mobile layouts
- [x] Write the [architecture guide](docs/architecture.md) and [README](README.md)
- [x] Publish the [interactive voice demo](https://williamzxng.github.io/voice-agent/) on GitHub Pages

[Results, limitations and reproduction steps](docs/evaluation.md) · [Static demo source](docs/index.html)

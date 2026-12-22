# Voice Agent

**[Try the interactive demo](https://williamzxng.github.io/voice-agent/)** · [Architecture](docs/architecture.md) · [Learning notes](LEARNING.md) · [Evaluation results](docs/evaluation.md) · [Project checklist](CHECKLIST.md)

What happens when you interrupt a voice assistant halfway through a calculation? This is my fifth AI engineering project. I built two ways to talk to the same app so I could compare how they handle speech, latency and follow-up questions.

**Push to talk** records one message at a time and shows how long each stage takes. **Live** streams speech both ways, lets you interrupt and shows the tools the assistant uses.

The GitHub Pages demo plays three scripted conversations with AI-generated voices and fixed tool results. It needs no microphone, account or API key. [Run the full app locally](#run-locally) to speak to the agent yourself.

## Try it

Start with **Calculator**. An earlier version carried 25,000 into a new question that started with 45,000. Checking the final answer alone also missed a case where the tool skipped the multiplication step. The regression test now checks both the first operation and the total.

| Example | What to watch for |
| --- | --- |
| Calculator | The agent multiplies 1,000 by 10 before adding 45,000, 10 and 5 to get **55,015**. |
| Weather | Choose **Decline**, then replay and choose **Allow once**. In the full app, approval lets the server send the city to Open-Meteo for one lookup. |
| Currency | Follow AUD 25,000 through a sample conversion. In Live mode, try “Convert a hundred dollars to yen” and listen for a question about which dollars you mean. |

## How it works

| | Push to talk | Live |
| --- | --- | --- |
| Input | Hold the button or Space, then release | Speak naturally and pause to finish a turn |
| Audio | MediaRecorder uploads a clip to Next.js | WebRTC streams audio directly between the browser and OpenAI |
| Reply | Transcription, text response, then narrated audio | A Realtime model listens and speaks directly |
| Controls | Inspect stage timings and start a new chat | Interrupt, mute, set a duration limit or end the session |
| Tools | Conversation only | Calculator, weather and currency conversion |

I used Next.js, React, TypeScript, Tailwind CSS and the OpenAI SDK. Web Audio measures microphone levels and plays the push-to-talk reply. The server authenticates Live sessions and validates tool arguments with Zod. [Trace both pipelines](docs/architecture.md) or [follow one interruption through the code](LEARNING.md#interrupt-a-reply).

## Run locally

Use Node.js 22.18 or newer and an OpenAI API project with billing and access to the [configured models](LEARNING.md#model-access).

```sh
git clone https://github.com/williamzxng/voice-agent.git
cd voice-agent
npm ci
cp -n .env.example .env.local
```

Set `OPENAI_API_KEY` in `.env.local` to your [OpenAI API key](https://platform.openai.com/api-keys). Keep it server-side. Git ignores this file. Run `npm run dev` and open the address printed in Terminal, usually [127.0.0.1:3000](http://127.0.0.1:3000/). On macOS you can also double-click `Start-Voice-Agent.command` after setup.

1. Allow microphone access. In **Push to talk**, hold Space and say “Remember the word mango.” Release and check the transcript and latency breakdown.
2. Switch to **Live**, choose a voice and style, then select **Connect**. Ask the agent to count slowly to thirty. Interrupt it with “Stop. What’s seventeen times twenty-three?” Check for the interrupted line and a calculator result of **391**.
3. Select **End session** to release the microphone. A new session starts with fresh context.

The full app sends audio and text to OpenAI and uses paid API credits. Assistant speech is AI-generated. Conversation history stays in memory in the app. Keep the server local. Public hosting would need user authentication, server-enforced budgets and shared approval state.

## Test and evaluate

```sh
npm run typecheck
npm test
npm run build
```

The 61 offline tests cover recording errors, interrupted responses, tool validation, number corrections, arithmetic precedence and more. The [evaluation guide](docs/evaluation.md#reproduce-locally) explains how to run separate, paid tests with synthetic speech.

| Check | Observed result |
| --- | --- |
| Live, second 12-turn run | Median 2.16 s to first audio, including the pause. All six first tool outcomes matched. |
| Interruption | Speech detected after 154 ms in both runs. Physical speaker cutoff was not measured. |
| Push to talk | 4.26 s and 5.09 s from capture completion to playback across two turns. |
| Transcription | 0 errors in 54 clean words and 4 in the same 54 words with heavy noise. |

These small samples used generated voices. Real speakers, echo and overlapping conversation still need testing.

## What I learnt

My earlier projects covered [conversation history](https://github.com/williamzxng/plain-chatbot), [retrieval](https://github.com/williamzxng/rag-chatbot), [tools](https://github.com/williamzxng/agentic-chatbot) and [research](https://github.com/williamzxng/deep-research-chatbot). Voice added a timing problem. The server can finish generating a sentence while the listener has heard only half of it. When they interrupt, the app needs to clear queued audio, ignore late captions and preserve the start of their next question.

[See all 48 roadmap steps](CHECKLIST.md) · [Read the evaluation notes](docs/evaluation.md)

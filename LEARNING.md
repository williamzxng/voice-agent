# Voice Agent learning notes

[Project overview](README.md) · [Sequence diagrams](docs/architecture.md) · [Test results](docs/evaluation.md)

## Trace one question

Ask “What is seventeen times twenty-three?” in each mode. In Push to talk, watch the three network requests. In Live, look for the calculator card. The same spoken question takes different paths.

### Push to talk

1. [useVoice.ts](lib/useVoice.ts) handles the button and Space key. [audio.ts](lib/audio.ts) requests a microphone stream, records chunks with MediaRecorder and measures signal strength with Web Audio. Releasing the button finishes the recording. The browser waits for the last chunk and stops the mic tracks.
2. [pipeline.ts](lib/pipeline.ts) uploads a single audio file as multipart form data. The [transcription route](app/api/transcribe/route.ts) checks file size and format, then sends it to the OpenAI transcription API. The browser displays the returned text.
3. The [reply route](app/api/reply/route.ts) receives JSON with up to 20 recent messages. The text model generates a short answer. You can still read it if audio generation fails.
4. The browser sends the reply and voice to the [speech route](app/api/speak/route.ts). A [short-lived WebSocket](app/api/speak/synthesize.ts) asks the Realtime model to narrate the answer. The server collects the audio chunks and returns a binary response. Narration can vary slightly from the text.
5. The browser converts signed 16-bit mono PCM samples to floating-point values for Web Audio. At 24,000 samples per second and two bytes per sample, one second of speech takes 48,000 bytes before transport overhead.

Open **Latency**. The three request times include transfer and server work. **Release to audio** also covers finishing the recording and preparing playback. Adding all four numbers together would count most of the wait twice.

### Live

The [browser](lib/realtime.ts) creates a WebRTC offer describing its media connection. The [session route](app/api/realtime/route.ts) authenticates the offer with the server key and returns an answer. Once connected, a media track carries speech in each direction. A data channel carries events including captions, tool calls and usage.

The model hears the audio directly. Captions help with the transcript, quiet speech and checks on numbers. A [voice activity detector](lib/vad.ts) samples the signal every 50 ms and adapts to the noise floor. About 850 ms of quiet ends a turn. A shorter pause can make replies feel faster, but can cut off someone thinking mid-sentence.

## Interrupt a reply

Ask the agent to count to thirty, then ask a new question after five. Three things can be true at once. The model has generated the word “eight”, the browser has buffered “six” and the listener has heard only “five”.

[Live turn handling](lib/liveTurns.ts) cancels generation if it is still running, clears queued output and marks the transcript as interrupted. It ignores late events for that response. Clearing the input buffer here would erase the first words of the new question.

## Check the tool call as well as the answer

- **Calculator.** Try “Twenty-five times four”, then “Twenty-five thousand”. A [short correction](lib/numberCorrection.ts) can replace one unambiguous operand. For a longer [expression](lib/expression.ts), the [server](app/api/tools/expression.ts) evaluates brackets and precedence and returns the ordered steps. Inspect which number changed and which operation ran first.
- **Weather.** The [tool route](app/api/tools/route.ts) issues a one-use ticket tied to a place. It expires after 60 seconds. Only approval sends the location to Open-Meteo. The original speech has already gone to OpenAI.
- **Currency.** The [converter](app/api/tools/currency.ts) sends currency codes to Frankfurter, then applies the published reference rate on the server. Ask about the same amount in euros to check context. No money changes hands.

## Model access

| Job | Configured model |
| --- | --- |
| Recorded speech transcription | `gpt-transcribe` |
| Text reply | `gpt-6-luna` |
| Narration and Live speech | `gpt-realtime-2.1-mini` |
| Live input captions | `gpt-live-transcribe` |

Access depends on the OpenAI project. When changing a model, check [usage estimates](lib/liveStats.ts) too. Live totals use reported usage and configured prices. Separate speech generation and push-to-talk calls are outside that meter.

## Things to test yourself

- Tap briefly, record silence or deny microphone access. Check the retry guidance. If the browser remembers a denial, change microphone access for the local site and reload.
- Block playback, then use **Enable sound** in Live. Mute and check that the agent stops receiving your speech. End the session and check the microphone indicator.
- Disconnect briefly during a session. Live pauses capture during recovery for up to eight seconds. Reconnecting after failure starts a new conversation.
- Compare the first audible response with the time the tool returns. A spoken introduction can make the first number look fast even when the answer takes longer.
- Try the [evaluation scripts](docs/evaluation.md#reproduce-locally) with headphones and then test your own microphone in a noisy room. Synthetic inputs cannot reproduce speaker feedback.

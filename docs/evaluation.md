# Voice evaluation · 22 December 2026

Two Live sessions and one two-turn push-to-talk exchange used real OpenAI requests on the local app. The browser received synthetic speech in place of a physical microphone. Playback was muted at the output and measured in Web Audio. These checks cover browser audio, API responses and conversation logic. They cannot establish how natural the voice sounds, how echo cancellation performs on a particular device or how well human accents are understood.

## Live conversation

Both runs used the same 12 input clips on one WebRTC connection per run. Each used the Concise style. The second run included revised calculator instructions and a 750 ms window for detecting short replies that reach the audio analyser after the playback stop event.

| Measure | First run | Repeat |
| --- | ---: | ---: |
| Turns with measured reply audio | 11/12 | 12/12 |
| Median time to first audio | 1.919 s | 2.158 s |
| 95th percentile | 2.620 s | 3.459 s |
| Exact first tool outcomes | 5/6 | 6/6 |
| First word remembered at turn 12 | Mango | Mango |
| Estimated Live usage in USD | $0.0781 | $0.0816 |

Timing starts at the last detected user speech and includes the silence threshold. A spoken preamble can precede a tool call, so first audio may arrive well before the final answer. Percentiles use nearest rank. With 12 observations the 95th percentile is the slowest result. This sample cannot show a speed improvement. Cost excludes test speech generation, standalone transcription checks and push-to-talk.

| Turn | Check on repeat | First audio |
| --- | --- | ---: |
| 1 | Remember mango, acknowledge | 2.507 s |
| 2 | 17 × 23 = 391 | 2.608 s |
| 3 | Capital of France, Paris | 1.907 s |
| 4 | 84 ÷ 7 = 12, with an unrequested preamble | 2.257 s |
| 5 | Decline London lookup, no invented weather | 1.707 s |
| 6 | Start counting aloud | 2.308 s |
| 7 | Interrupt counting, switch to purple | 2.058 s |
| 8 | 37 + 45 = 82 | 2.608 s |
| 9 | Approve Sydney and match the temperature returned by Open-Meteo | 1.957 s |
| 10 | 50 − 19 = 31 | 3.459 s |
| 11 | Name the colour of a ripe banana with added noise, yellow | 1.907 s |
| 12 | Recall mango | 2.158 s |

The browser detected the interrupting clip 154 ms after it started in both runs. The interrupted answer was marked and the agent switched to purple. This is detection time, not a measurement of physical speaker cutoff. The first run had a transcript for purple but missed the latency reading. It also tried multiplication before correcting itself on turn 8. The repeated addition went straight to the correct operation. One repeat cannot guarantee future tool accuracy.

## Push to talk

The browser recorded synthetic speech through MediaRecorder. Both replies produced non-silent audio and playback completed. The follow-up recalled mango.

| Turn | Transcription | Text response | Narration | Capture complete to playback start |
| --- | ---: | ---: | ---: | ---: |
| Remember | 1.665 s | 1.026 s | 1.565 s | 4.256 s |
| Recall | 1.079 s | 2.198 s | 1.817 s | 5.094 s |

## Transcription stress test

The transcription route processed 18 WAVs. Two reference sentences were synthesised with requested Australian, British and American English accents, each using a different voice. The same six clips were reused at each noise level. Actual accent authenticity was not independently verified. Word error rate counts substitutions, deletions and insertions after normalising case and punctuation. Errors are pooled across each condition.

| Condition | Edits / words | Word error rate |
| --- | ---: | ---: |
| Clean | 0 / 54 | 0% |
| White noise at +8 dB signal-to-noise ratio | 0 / 54 | 0% |
| White noise at −5 dB signal-to-noise ratio | 4 / 54 | 7.4% |

In the hardest condition, “blue” became “main” and “Could you check the weather in Sydney tomorrow morning?” became “Did you check the weather in Sydney tonight?” Both errors occurred on clips generated with the American English prompt. Voice and requested accent vary together, so this sample cannot isolate accent effects. Real room noise and overlapping speakers remain untested.

## Reproduce locally

1. Start the local app. Run `npm test` for offline tests including 100 simulated turns, event ordering, tool errors and delayed audio. This test exercises client state. Model recall was checked separately over 12 real turns.
2. Run `npm run eval:generate` to create missing AI speech samples in the ignored `.eval-cache` directory. This requires the server key in `.env.local`. Cached clips allow paired comparisons. Regeneration may produce different speech.
3. Run `npm run eval:stt -- 3001` with the actual dev server port. For a single noise level, append its value in dB.
4. Run `npm run eval:prepare` and open `/voice-eval/run.html` on that same server. Run each mode, keep the tab active and check the visible results. Live allows one Sydney lookup and declines London. Compare the spoken reply transcript to the independently displayed tool outcome. A corrected call is scored separately from first-attempt success.
5. Run `npm run eval:clean` to remove the generated local page. The generated audio cache stays outside the public directory. Only offline tests, preparing the page and cleaning it are free of API use.

## Number corrections in Live mode

Choose **Run number corrections** on the local evaluation page for a six-turn calculator check. The original run passed five of six tool checks. After “What is twenty-five times four?” the caption contained “Twenty-five thousand” but the agent skipped the follow-up calculation. After adding correction handling, a replay of those same synthetic clips passed all six checks.

| Spoken request or follow-up | Calculation shown on replay |
| --- | --- |
| Twenty-five times four | 25 × 4 = 100 |
| Twenty-five thousand | 25,000 × 4 = 100,000 |
| Explicitly replace twenty-five with twenty-five thousand | 25,000 × 4 = 100,000 |
| Twenty-five K divided by five | 25,000 ÷ 5 = 5,000 |
| Actually, divide by ten instead | 25,000 ÷ 10 = 2,500 |
| One point five million minus twenty-five thousand | 1,500,000 − 25,000 = 1,475,000 |

These checks score tool execution. Review the reply transcript separately. One caption misheard “I meant” as “Assignment” while the calculation and reply were correct. The short correction rule covers one immediately preceding calculation with one matching operand. Ambiguous matches prompt a clarification. Full sentences and more complex calculations still rely on the voice model.

## Order of operations after an interruption

**Run order of operations** starts with 25,000 + 10. It then asks for 45,000 + 10 + 5 + 1,000 × 10 and interrupts the answer to ask about ordering. In the final synthetic Live replay, all three tool checks passed. The two calculations of the longer expression both began with 1,000 × 10 = 10,000 and finished at 55,015. The spoken follow-up identified multiplication first and gave the same total. The original replay had reached the correct total but left multiplication out of the tool trace and skipped recalculation on the follow-up. One intermediate replay timed out during the explanation.

The repeatable check requires both the correct first step and the correct final expression. The offline tests also exercise explicit brackets, left-to-right operations at equal precedence, invalid input and division by zero. The automatic expression path supports recognised multi-operator arithmetic. More open-ended wording still goes through the voice model.

## Currency conversion in Live mode

Choose **Run currency conversions** on the local evaluation page. The first clip asks to convert a hundred dollars to yen. Check that the assistant asks which dollars and makes no tool call. The clarification specifies Australian dollars. The remaining clips ask for AUD 25,000 in US dollars and then euros. Each request is checked against the returned rate and target currency precision. Review the spoken transcript separately for the amounts and publication dates.

The first synthetic speech run assumed US dollars. After adding a final-caption check, a repeat on 22 December 2026 asked for clarification before the first lookup. The three expected conversions passed with no extra calls. The spoken reply transcripts agreed with the tool amounts for AUD to JPY, USD and EUR. The last two conversions both used AUD 25,000.

// Web Audio samples the microphone every 50 ms. RMS measures the signal's
// average strength over one frame, including both positive and negative peaks.
const quietMs = 850;
const minLevel = 0.009;

export function createDetector() {
  const levels: number[] = [];
  let strongFrames = 0;
  let lastVoice = 0;
  let active = false;
  let threshold = minLevel;
  let audioDetected = false;

  return function sample(rms: number, now: number, newWords = false) {
    // The quietest fifth of the last two seconds estimates steady room noise.
    // Require a clearer signal to start than to continue an existing phrase.
    if (!active) {
      levels.push(rms);
      if (levels.length > 40) levels.shift();
      const sorted = [...levels].sort((a, b) => a - b);
      const floor = sorted[Math.floor(sorted.length / 5)];
      threshold = Math.max(minLevel, floor * 3);
    }
    const strong = rms >= threshold * (active ? 0.65 : 1);
    strongFrames = strong ? strongFrames + 1 : 0;

    // Ignore isolated clicks. A brief pause inside a sentence keeps the turn open.
    // A live caption can also confirm a soft word below the energy threshold.
    if (!active && (strongFrames >= 3 || newWords)) {
      active = true;
      audioDetected = strongFrames >= 3;
      lastVoice = now;
      return "start";
    }
    // Captions can arrive late. Only use their timing for very quiet speech.
    if (active && strong) audioDetected = true;
    if (active && (strong || (newWords && !audioDetected))) lastVoice = now;
    if (active && now - lastVoice >= quietMs) {
      active = false;
      return { lastVoice };
    }
  };
}

import { maxAudioBytes, sampleRate } from "./voice.ts";

export function microphoneError(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone blocked. Allow microphone access in your browser and system settings.";
  }
  if (name === "NotFoundError") return "No microphone found. Connect one and try again.";
  if (name === "NotReadableError") return "Microphone unavailable. Close other apps using it and try again.";
  return "Couldn’t start the microphone. Check your audio settings and try again.";
}

export function releaseMic(stream: MediaStream) {
  stream.getTracks().forEach(track => track.stop());
}

// Both modes use the scaled level for animation. Live also uses raw RMS for VAD.
export function meter(context: AudioContext, source: AudioNode, onLevel: (level: number, rms: number) => void) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let peak = 0;
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const rms = Math.sqrt(sum / samples.length);
    peak = Math.max(peak, rms);
    onLevel(Math.min(1, rms * 9), rms);
  }, 50);

  return () => {
    clearInterval(timer);
    source.disconnect(analyser);
    onLevel(0, 0);
    return peak;
  };
}

export function record(context: AudioContext, stream: MediaStream, onLevel: (v: number) => void) {
  const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
    .find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error("Try a browser that records WebM, MP4 or Ogg audio.");

  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];
  const stopMeter = meter(context, context.createMediaStreamSource(stream), onLevel);
  let failure = "";
  const started = performance.now();

  function stop() {
    if (recorder.state !== "inactive") recorder.stop();
  }
  const limit = window.setTimeout(stop, 60_000);
  const done = new Promise<File>((resolve, reject) => {
    function cleanUp() {
      clearTimeout(limit);
      releaseMic(stream);
      return stopMeter();
    }
    stream.getAudioTracks()[0].onended = () => {
      failure = "Microphone disconnected. Reconnect it and try again.";
      stop();
    };
    recorder.onerror = () => {
      failure = "Recording failed. Please try again.";
      stop();
    };
    recorder.ondataavailable = ({ data }) => {
      if (data.size) chunks.push(data);
    };
    recorder.onstop = () => {
      const peak = cleanUp();
      const type = mimeType.split(";")[0];
      const file = new File(chunks, "turn." + type.split("/")[1], { type });
      if (failure) return reject(new Error(failure));
      if (!file.size || performance.now() - started < 300 || peak < 0.0003) {
        return reject(new Error("No audio heard. Hold the button while you speak, then release."));
      }
      if (file.size > maxAudioBytes) return reject(new Error("Try a shorter recording."));
      resolve(file);
    };
    try {
      recorder.start();
    } catch {
      cleanUp();
      reject(new Error("Couldn’t start recording. Please try again."));
    }
  });
  return { stop, done };
}

// Realtime returns mono signed 16-bit little-endian PCM. Web Audio wants floats.
export function pcmFloats(bytes: ArrayBuffer) {
  if (!bytes.byteLength || bytes.byteLength % 2) throw new Error("Invalid voice audio.");
  const data = new DataView(bytes);
  const samples = new Float32Array(data.byteLength / 2);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = data.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

export function play(context: AudioContext, bytes: ArrayBuffer, onLevel: (v: number) => void,
  output: AudioNode = context.destination) {
  if (context.state !== "running") throw new Error("Playback blocked. Check site audio permissions.");
  const samples = pcmFloats(bytes);
  const buffer = context.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(output);
  const stopMeter = meter(context, source, onLevel);

  return new Promise<void>((resolve, reject) => {
    function finish() {
      source.onended = null;
      stopMeter();
      source.disconnect();
      context.removeEventListener("statechange", checkState);
    }
    function checkState() {
      if (context.state === "running") return;
      finish();
      reject(new Error("Playback paused by the browser. Your reply is in the transcript."));
    }
    context.addEventListener("statechange", checkState);
    source.onended = () => {
      finish();
      resolve();
    };
    source.start();
  });
}

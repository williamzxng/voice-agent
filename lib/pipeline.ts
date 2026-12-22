import { contextLength, type Message, type Voice } from "./voice.ts";

export const stages = ["Recording", "Speech to text", "Text response", "Text to speech", "Playback"] as const;
export type Stage = typeof stages[number];
export type Timings = Partial<Record<Stage | "Release to audio", number>>;

async function post(endpoint: string, data: FormData | object, signal: AbortSignal) {
  const form = data instanceof FormData;
  const response = await fetch("/api/" + endpoint, {
    method: "POST",
    headers: form ? undefined : { "Content-Type": "application/json" },
    body: form ? data : JSON.stringify(data),
    signal: AbortSignal.any([signal, AbortSignal.timeout(55_000)]),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Server unavailable. Please try again.");
  }
  return response;
}

type Options = {
  file: File;
  history: Message[];
  voice: Voice;
  signal: AbortSignal;
  update: (messages: Message[]) => void;
  report: (stage: Stage, ms: number) => void;
};

// Each stage is a separate round trip. Text stays visible if a later stage fails.
export async function runPipeline({ file, history, voice, signal, update, report }: Options) {
  async function measure<T>(stage: Stage, task: () => Promise<T>) {
    const start = performance.now();
    try {
      return await task();
    } finally {
      report(stage, performance.now() - start);
    }
  }

  const form = new FormData();
  form.set("audio", file);
  const user = await measure("Speech to text", async () => {
    const response = await post("transcribe", form, signal);
    return (await response.json()).text as string;
  });
  const messages: Message[] = [...history, { role: "user", content: user }];
  update(messages);

  const reply = await measure("Text response", async () => {
    const response = await post("reply", { messages: messages.slice(-contextLength) }, signal);
    return (await response.json()).text as string;
  });
  update([...messages, { role: "assistant", content: reply }]);

  return measure("Text to speech", async () => {
    const response = await post("speak", { text: reply, voice }, signal);
    return response.arrayBuffer();
  });
}

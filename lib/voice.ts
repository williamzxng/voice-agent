export type Message = { role: "user" | "assistant"; content: string };
export const voices = ["marin", "cedar", "coral", "sage"] as const;
export type Voice = typeof voices[number];
export const personalities = ["Friendly", "Concise", "Coach"] as const;
export type Personality = typeof personalities[number];
export const sampleRate = 24_000;
export const maxAudioBytes = 8 * 1024 * 1024;
export const contextLength = 20; // Most recent messages sent with each request.

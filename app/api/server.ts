import OpenAI from "openai";

export function problem(error: string, status = 400) {
  return Response.json({ error }, { status });
}

// Only route handlers import this module. Do not return provider errors or secrets.
export async function runStage(
  request: Request,
  stage: string,
  run: (client: OpenAI) => Promise<Response>,
) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const site = url.protocol + "//" + request.headers.get("host");
  if (origin && origin !== url.origin && origin !== site) {
    return problem("Please use the app from the same site.", 403);
  }
  if (!process.env.OPENAI_API_KEY?.trim()) {
    return problem("Add OPENAI_API_KEY to .env.local and restart the server.", 503);
  }

  try {
    const result = await run(new OpenAI({ timeout: 30_000, maxRetries: 0 }));
    result.headers.set("Cache-Control", "no-store");
    return result;
  } catch (error) {
    if (error instanceof OpenAI.APIError) {
      if (error.status === 401 || error.status === 403) {
        return problem("Check the server API key and its model access.", 502);
      }
      if (error.status === 429) {
        return problem("OpenAI usage limit reached. Try again later or check your API quota.", 429);
      }
      if (error.status === 400 && stage === "Transcription") {
        return problem("Couldn’t read this recording. Try recording again.", 422);
      }
    }
    return problem(stage + " failed. Check your connection and try again.", 502);
  }
}

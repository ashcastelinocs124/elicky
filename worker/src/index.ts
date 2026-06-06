/**
 * Clicky Proxy Worker
 *
 * Proxies requests to Claude and ElevenLabs APIs so the app never
 * ships with raw API keys. Keys are stored as Cloudflare secrets.
 *
 * Routes:
 *   POST /chat  → Anthropic Messages API (streaming)
 *   POST /tts   → ElevenLabs TTS API
 */

interface Env {
  ANTHROPIC_API_KEY: string;
  OPENAI_API_KEY: string;
  OPENAI_CHAT_MODEL?: string;
  OPENAI_TRANSCRIPTION_MODEL?: string;
  OPENAI_TTS_MODEL?: string;
  OPENAI_TTS_VOICE?: string;
  ELEVENLABS_API_KEY: string;
  ELEVENLABS_VOICE_ID: string;
  ASSEMBLYAI_API_KEY: string;
}

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return withCors(new Response("Method not allowed", { status: 405 }));
    }

    try {
      if (url.pathname === "/chat") {
        return withCors(await handleChat(request, env));
      }

      if (url.pathname === "/tts") {
        return withCors(await handleTTS(request, env));
      }

      if (url.pathname === "/transcribe-token") {
        return withCors(await handleTranscribeToken(env));
      }

      if (url.pathname === "/electron/transcribe") {
        return withCors(await handleElectronTranscribe(request, env));
      }

      if (url.pathname === "/electron/chat") {
        return withCors(await handleElectronChat(request, env));
      }

      if (url.pathname === "/electron/tts") {
        return withCors(await handleElectronTTS(request, env));
      }
    } catch (error) {
      console.error(`[${url.pathname}] Unhandled error:`, error);
      return withCors(
        jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 500)
      );
    }

    return withCors(new Response("Not found", { status: 404 }));
  },
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requireSecret(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing Worker secret: ${name}`);
  }
  return value;
}

const clickyEnglishOnlyInstruction = [
  "You are Clicky, a concise screen-aware desktop helper.",
  "Always respond in English only, even if the user speaks or writes in another language.",
  "Keep every response short: 30 words or fewer.",
  "Use the screenshot when relevant."
].join(" ");

async function handleChat(request: Request, env: Env): Promise<Response> {
  const body = await request.text();

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body,
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`[/chat] Anthropic API error ${response.status}: ${errorBody}`);
    return new Response(errorBody, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") || "text/event-stream",
      "cache-control": "no-cache",
    },
  });
}

async function handleTranscribeToken(env: Env): Promise<Response> {
  const response = await fetch(
    "https://streaming.assemblyai.com/v3/token?expires_in_seconds=480",
    {
      method: "GET",
      headers: {
        authorization: env.ASSEMBLYAI_API_KEY,
      },
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`[/transcribe-token] AssemblyAI token error ${response.status}: ${errorBody}`);
    return new Response(errorBody, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  const data = await response.text();
  return new Response(data, {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function handleTTS(request: Request, env: Env): Promise<Response> {
  const body = await request.text();
  const voiceId = env.ELEVENLABS_VOICE_ID;

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": env.ELEVENLABS_API_KEY,
        "content-type": "application/json",
        accept: "audio/mpeg",
      },
      body,
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`[/tts] ElevenLabs API error ${response.status}: ${errorBody}`);
    return new Response(errorBody, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") || "audio/mpeg",
    },
  });
}

async function handleElectronTranscribe(request: Request, env: Env): Promise<Response> {
  const formData = await request.formData();
  const provider = String(formData.get("provider") || "openai");
  const audio = formData.get("audio");

  if (!(audio instanceof File)) {
    return jsonResponse({ error: "Missing audio file." }, 400);
  }

  if (provider === "openai") {
    return await handleOpenAITranscribe(audio, env);
  }

  if (provider === "assemblyai") {
    return jsonResponse(
      { error: "AssemblyAI streaming transcription is not implemented in the Electron MVP. Use OpenAI transcription for now." },
      400
    );
  }

  return jsonResponse({ error: `Unsupported transcription provider: ${provider}` }, 400);
}

async function handleOpenAITranscribe(audio: File, env: Env): Promise<Response> {
  const openAIKey = requireSecret(env.OPENAI_API_KEY, "OPENAI_API_KEY");
  const upstreamForm = new FormData();
  upstreamForm.set("file", audio, audio.name || "speech.webm");
  upstreamForm.set("model", env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-transcribe");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${openAIKey}`,
    },
    body: upstreamForm,
  });

  const responseText = await response.text();
  if (!response.ok) {
    console.error(`[/electron/transcribe] OpenAI error ${response.status}: ${responseText}`);
    return jsonResponse({ error: responseText }, response.status);
  }

  try {
    const data = JSON.parse(responseText) as { text?: string };
    return jsonResponse({ text: data.text || "" });
  } catch {
    return jsonResponse({ text: responseText });
  }
}

async function handleElectronChat(request: Request, env: Env): Promise<Response> {
  const body = await request.json() as {
    provider?: string;
    transcript?: string;
    images?: Array<{ label?: string; mediaType?: string; data?: string }>;
    model?: string;
  };

  const provider = body.provider || "openai";
  if (!body.transcript) {
    return jsonResponse({ error: "Missing transcript." }, 400);
  }

  if (provider === "openai") {
    return await handleOpenAIChat(body, env);
  }

  if (provider === "anthropic") {
    return await handleAnthropicElectronChat(body, env);
  }

  return jsonResponse({ error: `Unsupported chat provider: ${provider}` }, 400);
}

async function handleOpenAIChat(
  body: { transcript?: string; images?: Array<{ label?: string; mediaType?: string; data?: string }>; model?: string },
  env: Env
): Promise<Response> {
  const openAIKey = requireSecret(env.OPENAI_API_KEY, "OPENAI_API_KEY");
  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: `${clickyEnglishOnlyInstruction} User: ${body.transcript}`,
    },
  ];

  for (const image of body.images || []) {
    if (!image.data) {
      continue;
    }
    content.push({
      type: "input_image",
      image_url: `data:${image.mediaType || "image/png"};base64,${image.data}`,
      detail: "auto",
    });
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      authorization: `Bearer ${openAIKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: body.model || env.OPENAI_CHAT_MODEL || "gpt-4o",
      input: [{
        role: "user",
        content,
      }],
    }),
  });

  const responseText = await response.text();
  if (!response.ok) {
    console.error(`[/electron/chat] OpenAI error ${response.status}: ${responseText}`);
    return jsonResponse({ error: responseText }, response.status);
  }

  const data = JSON.parse(responseText) as {
    output_text?: string;
    output?: Array<{ content?: Array<{ text?: string; type?: string }> }>;
  };

  const text = data.output_text || data.output
    ?.flatMap((item) => item.content || [])
    .map((contentItem) => contentItem.text || "")
    .join("")
    .trim();

  return jsonResponse({ text: text || "" });
}

async function handleAnthropicElectronChat(
  body: { transcript?: string; images?: Array<{ label?: string; mediaType?: string; data?: string }>; model?: string },
  env: Env
): Promise<Response> {
  const anthropicKey = requireSecret(env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY");
  const contentBlocks: Array<Record<string, unknown>> = [];

  for (const image of body.images || []) {
    if (!image.data) {
      continue;
    }
    contentBlocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mediaType || "image/png",
        data: image.data,
      },
    });
    if (image.label) {
      contentBlocks.push({ type: "text", text: image.label });
    }
  }

  contentBlocks.push({
    type: "text",
    text: body.transcript,
  });

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": anthropicKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: body.model || "claude-sonnet-4-6",
      max_tokens: 1024,
      system: clickyEnglishOnlyInstruction,
      messages: [{
        role: "user",
        content: contentBlocks,
      }],
    }),
  });

  const responseText = await response.text();
  if (!response.ok) {
    console.error(`[/electron/chat] Anthropic error ${response.status}: ${responseText}`);
    return jsonResponse({ error: responseText }, response.status);
  }

  const data = JSON.parse(responseText) as { content?: Array<{ text?: string }> };
  return jsonResponse({
    text: data.content?.map((item) => item.text || "").join("").trim() || "",
  });
}

async function handleElectronTTS(request: Request, env: Env): Promise<Response> {
  const body = await request.json() as { provider?: string; text?: string };
  const provider = body.provider || "openai";
  if (!body.text) {
    return jsonResponse({ error: "Missing text." }, 400);
  }

  if (provider === "openai") {
    return await handleOpenAITTS(body.text, env);
  }

  if (provider !== "elevenlabs") {
    return jsonResponse({ error: `Unsupported TTS provider: ${provider}` }, 400);
  }

  return await handleTTS(
    new Request(request.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: body.text,
        model_id: "eleven_flash_v2_5",
      }),
    }),
    env
  );
}

async function handleOpenAITTS(text: string, env: Env): Promise<Response> {
  const openAIKey = requireSecret(env.OPENAI_API_KEY, "OPENAI_API_KEY");
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      authorization: `Bearer ${openAIKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
      voice: env.OPENAI_TTS_VOICE || "coral",
      input: text,
      response_format: "mp3",
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`[/electron/tts] OpenAI TTS error ${response.status}: ${errorBody}`);
    return jsonResponse({ error: errorBody }, response.status);
  }

  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") || "audio/mpeg",
    },
  });
}

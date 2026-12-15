import { sniffMime } from "./storage";

const BASE = process.env.OPENROUTER_BASE || "https://openrouter.ai/api/v1";

export class ProviderError extends Error {}

async function call(key: string, pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : BASE + pathOrUrl;
  if (!url.startsWith(new URL(BASE).origin) && !/^https:\/\/(eu|us)\.openrouter\.ai\//.test(url))
    throw new ProviderError("Unexpected provider address.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  headers.set("X-Title", "Short Drama Factory");
  if (init.body) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e) {
    throw new ProviderError(`Could not reach the model provider: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 400);
    try {
      const j = JSON.parse(text);
      msg = j.error?.metadata?.raw || j.error?.message || msg;
    } catch {}
    if (res.status === 401) msg = "The OpenRouter key was rejected. Check it in Settings.";
    if (res.status === 402) msg = "The OpenRouter account is out of credit.";
    throw new ProviderError(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res;
}

const usd2cents = (usd: unknown) => (typeof usd === "number" ? usd * 100 : 0);

export type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export async function chatJson<T>(key: string, model: string, system: string, user: string | Part[]): Promise<{ data: T; cents: number }> {
  const res = await call(key, "/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      model,
      usage: { include: true },
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  const j = await res.json();
  const text: string = j.choices?.[0]?.message?.content ?? "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < 0) throw new ProviderError("The writing model did not return a usable plan. Try again.");
  try {
    return { data: JSON.parse(text.slice(start, end + 1)) as T, cents: usd2cents(j.usage?.cost) };
  } catch {
    throw new ProviderError("The writing model returned a plan that could not be read. Try again.");
  }
}

export async function generateImage(
  key: string,
  model: string,
  prompt: string,
  refs: string[],
  aspect: string,
): Promise<{ buf: Buffer; mime: string; cents: number }> {
  const content: Part[] = [{ type: "text", text: prompt }, ...refs.map((url) => ({ type: "image_url" as const, image_url: { url } }))];
  const res = await call(key, "/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      model,
      modalities: ["image", "text"],
      image_config: { aspect_ratio: aspect },
      usage: { include: true },
      messages: [{ role: "user", content }],
    }),
  });
  const j = await res.json();
  const msg = j.choices?.[0]?.message;
  const url: string | undefined = msg?.images?.[0]?.image_url?.url;
  if (!url) {
    const why = (typeof msg?.content === "string" && msg.content.trim()) || msg?.refusal || "no picture came back";
    throw new ProviderError(`The picture model did not return a picture: ${String(why).slice(0, 240)}`);
  }
  let buf: Buffer;
  if (url.startsWith("data:")) buf = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  else buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  return { buf, mime: sniffMime(buf, "image/png"), cents: usd2cents(j.usage?.cost) };
}

/** Returns audio in whatever format the model offers (wav or mp3). */
export async function speak(key: string, model: string, voice: string, input: string, instructions: string): Promise<Buffer> {
  let lastErr: unknown;
  for (const response_format of ["wav", "mp3"]) {
    try {
      const res = await call(key, "/audio/speech", {
        method: "POST",
        body: JSON.stringify({ model, voice, input, response_format, ...(instructions ? { instructions } : {}) }),
      });
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (!/response_format|not supported/i.test((e as Error).message)) throw e;
    }
  }
  throw lastErr;
}

export async function generateMusic(key: string, model: string, prompt: string): Promise<{ buf: Buffer; cents: number }> {
  const res = await call(key, "/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      model,
      stream: true,
      modalities: ["audio", "text"],
      usage: { include: true },
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const chunks: Buffer[] = [];
  let cents = 0;
  let buffer = "";
  const dec = new TextDecoder();
  for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += dec.decode(piece, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      try {
        const j = JSON.parse(data);
        if (j.error) throw new ProviderError(j.error.message || "The music model failed.");
        const b64 = j.choices?.[0]?.delta?.audio?.data;
        if (b64) chunks.push(Buffer.from(b64, "base64"));
        if (j.usage?.cost) cents = usd2cents(j.usage.cost);
      } catch (e) {
        if (e instanceof ProviderError) throw e;
      }
    }
  }
  if (!chunks.length) throw new ProviderError("The music model returned no audio.");
  return { buf: Buffer.concat(chunks), cents };
}

// ---------- video ----------

export type VideoModel = {
  id: string;
  name: string;
  supported_durations: number[] | null;
  supported_resolutions: string[] | null;
  supported_aspect_ratios: string[] | null;
  supported_frame_images: string[] | null;
  generate_audio: boolean | null;
  pricing_skus: Record<string, string> | null;
  input_modalities?: { type: string }[];
};

let modelCache: { at: number; list: VideoModel[] } | null = null;
export async function videoModels(): Promise<VideoModel[]> {
  if (modelCache && Date.now() - modelCache.at < 3600_000) return modelCache.list;
  try {
    const res = await fetch(BASE + "/videos/models");
    const list = ((await res.json()).data ?? []) as VideoModel[];
    modelCache = { at: Date.now(), list };
    return list;
  } catch {
    return modelCache?.list ?? [];
  }
}

const RES_ORDER = ["720p", "768p", "480p", "1080p", "2K"];
const DIMS: Record<string, [number, number]> = { "480p": [480, 854], "720p": [720, 1280], "768p": [768, 1366], "1080p": [1080, 1920], "2K": [1440, 2560] };

export function pickResolution(m: VideoModel): string | undefined {
  const r = m.supported_resolutions;
  if (!r?.length) return undefined;
  return RES_ORDER.find((x) => r.includes(x)) ?? r[0];
}
export function pickDuration(m: VideoModel, want: number): number {
  const d = (m.supported_durations ?? []).filter((x) => x > 0).sort((a, b) => a - b);
  if (!d.length) return want;
  return d.find((x) => x >= want) ?? d[d.length - 1];
}

/** Approximate price of one second of silent video, in cents. Null when the price list has no rate we understand. */
export function videoCentsPerSecond(m: VideoModel): number | null {
  const p = m.pricing_skus ?? {};
  const res = pickResolution(m);
  const r = res?.toLowerCase();
  const usdKeys = [`duration_seconds_without_audio_${r}`, `duration_seconds_${r}`, "duration_seconds_without_audio", "duration_seconds"];
  for (const k of usdKeys) if (p[k] != null) return Number(p[k]) * 100;
  const centKeys = [`cents_per_video_output_second_${r}`, `cents_per_second_output_low_${r}`, `cents_per_second_output_${r}`, "cents_per_second_output"];
  for (const k of centKeys) if (p[k] != null) return Number(p[k]);
  const tok = p["video_tokens_without_audio"] ?? p["video_tokens"];
  if (tok != null && res && DIMS[res]) return ((DIMS[res][0] * DIMS[res][1] * 24) / 1024) * Number(tok) * 100;
  return null;
}

export type VideoRequest = {
  model: string;
  prompt: string;
  seconds?: number;
  firstFrameUrl?: string;
  references?: ({ type: "image_url"; image_url: { url: string } } | { type: "audio_url"; audio_url: { url: string } })[];
  aspect: string;
};

export async function submitVideo(key: string, req: VideoRequest): Promise<string> {
  const models = await videoModels();
  const m = models.find((x) => x.id === req.model);
  const body: Record<string, unknown> = { model: req.model, prompt: req.prompt, aspect_ratio: req.aspect };
  if (m) {
    const res = pickResolution(m);
    if (res) body.resolution = res;
    if (req.seconds && m.supported_durations?.length) body.duration = pickDuration(m, req.seconds);
    if (m.generate_audio) body.generate_audio = false;
  }
  if (req.firstFrameUrl) body.frame_images = [{ type: "image_url", image_url: { url: req.firstFrameUrl }, frame_type: "first_frame" }];
  if (req.references?.length) body.input_references = req.references;
  const res = await call(key, "/videos", { method: "POST", body: JSON.stringify(body) });
  const j = await res.json();
  if (!j.polling_url) throw new ProviderError("The video model did not accept the job.");
  return j.polling_url as string;
}

export type VideoStatus = { status: string; detail?: string; progress?: number; error?: string; url?: string; cents: number };

export async function pollVideo(key: string, pollingUrl: string): Promise<VideoStatus> {
  const j = await (await call(key, pollingUrl)).json();
  return {
    status: j.status,
    detail: j.status_detail,
    progress: j.progress,
    error: j.error,
    url: j.unsigned_urls?.[0],
    cents: usd2cents(j.usage?.cost),
  };
}

export async function downloadVideo(key: string, url: string): Promise<Buffer> {
  return Buffer.from(await (await call(key, url)).arrayBuffer());
}

export async function ttsVoices(model: string): Promise<string[]> {
  try {
    const res = await fetch(BASE + "/models?output_modalities=speech");
    const list = ((await res.json()).data ?? []) as { id: string; supported_voices?: string[] }[];
    return list.find((m) => m.id === model)?.supported_voices ?? [];
  } catch {
    return [];
  }
}

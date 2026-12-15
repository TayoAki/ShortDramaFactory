import { ProviderError, type VideoStatus } from "./openrouter";

/**
 * Video models served by fal. Ids carry a "fal:" prefix so the rest of the app can tell the provider apart.
 * fal does not report the price of a finished job, so the rate here is used both for the estimate and for the recorded cost.
 * The MAGI-2 rate comes from the "about $15 for three minutes" figure; check fal's price page and adjust it.
 */
export const FAL_MODELS = [
  { id: "fal:sand-ai/magi-2/image-to-video", name: "Sand AI: MAGI-2 (fal)", cents: 8.5, res: "1080p", minSeconds: 4, maxSeconds: 30, nativeAudio: true },
];

export const isFal = (model: string) => model.startsWith("fal:");
export const falModel = (model: string) => FAL_MODELS.find((m) => m.id === model);
export const hasNativeDialogue = (model: string) => !!falModel(model)?.nativeAudio;

async function call(key: string, url: string, init: RequestInit = {}) {
  if (!/^https:\/\/queue\.fal\.run\//.test(url)) throw new ProviderError("Unexpected provider address.");
  const res = await fetch(url, { ...init, headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" } });
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 400);
    try {
      const j = JSON.parse(text);
      msg = typeof j.detail === "string" ? j.detail : j.detail?.[0]?.msg || j.message || msg;
    } catch {}
    if (res.status === 401 || res.status === 403) msg = "The fal key was rejected. Check it in Settings.";
    throw new ProviderError(msg);
  }
  return res.json();
}

export function falSeconds(model: string, want: number): number {
  const m = falModel(model);
  return m ? Math.min(m.maxSeconds, Math.max(m.minSeconds, Math.round(want))) : want;
}

export async function submitFal(key: string, model: string, input: { prompt: string; imageUrl: string; seconds: number; aspect: string; audio: boolean }): Promise<string> {
  const j = await call(key, `https://queue.fal.run/${model.slice(4)}`, {
    method: "POST",
    body: JSON.stringify({ prompt: input.prompt, image_url: input.imageUrl, duration: falSeconds(model, input.seconds), aspect_ratio: input.aspect, generate_audio: input.audio }),
  });
  if (!j.status_url || !j.response_url) throw new ProviderError("fal did not accept the job.");
  return `fal|${j.status_url}|${j.response_url}`;
}

export async function pollFal(key: string, ref: string): Promise<VideoStatus> {
  const [, statusUrl, responseUrl] = ref.split("|");
  const s = await call(key, statusUrl);
  if (s.status === "COMPLETED") {
    const out = await call(key, responseUrl);
    const url = out.video?.url;
    if (!url) return { status: "failed", error: out.detail?.[0]?.msg || "fal finished the job without a video.", cents: 0 };
    return { status: "completed", url, cents: 0 };
  }
  if (s.status === "IN_QUEUE") return { status: "pending", detail: "queued_at_provider", cents: 0 };
  if (s.status === "IN_PROGRESS") return { status: "in_progress", detail: "generating", cents: 0 };
  return { status: "failed", error: s.error || `fal reported ${s.status}.`, cents: 0 };
}

export async function downloadFal(url: string): Promise<Buffer> {
  if (!/^https:\/\//.test(url)) throw new ProviderError("Unexpected file address.");
  const res = await fetch(url);
  if (!res.ok) throw new ProviderError("The finished video could not be downloaded from fal.");
  return Buffer.from(await res.arrayBuffer());
}

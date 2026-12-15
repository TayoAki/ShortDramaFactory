import { sql } from "./db";
import { decrypt, HttpError } from "./auth";

export type Settings = {
  script_model: string;
  image_model: string;
  video_model: string;
  voice_model: string;
  lipsync_model: string;
  music_model: string;
};

export const DEFAULTS: Settings = {
  script_model: "anthropic/claude-sonnet-5.5",
  image_model: "google/gemini-3.1-flash-image",
  video_model: "google/veo-3.1-lite",
  voice_model: "google/gemini-3.8-flash-tts",
  lipsync_model: "heygen/avatar-iv",
  music_model: "google/lyria-3-clip-preview",
};

/** Rough prices in cents used for the estimate shown before a run. The real cost is recorded afterwards. */
export const FLAT_CENTS = { image: 7, voice: 0.5, music: 4, script: 5, lipsyncPerSecond: 5 };

export type Workspace = { id: string; name: string; settings: Settings; hasKey: boolean; hasFalKey: boolean; monthly_budget_cents: number };

export async function getWorkspace(id: string): Promise<Workspace> {
  const [w] = await sql`select id, name, settings, openrouter_key_enc, fal_key_enc, monthly_budget_cents from workspaces where id = ${id}`;
  if (!w) throw new HttpError(404, "Studio not found.");
  return {
    id: w.id,
    name: w.name,
    settings: { ...DEFAULTS, ...(w.settings as Partial<Settings>) },
    hasKey: !!w.openrouter_key_enc,
    hasFalKey: !!w.fal_key_enc || !!process.env.FAL_KEY,
    monthly_budget_cents: w.monthly_budget_cents,
  };
}

export async function apiKeyFor(workspaceId: string): Promise<string> {
  const [w] = await sql`select openrouter_key_enc from workspaces where id = ${workspaceId}`;
  if (w?.openrouter_key_enc) return decrypt(w.openrouter_key_enc);
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  throw new Error("No OpenRouter key yet. Add one in Settings to start making things.");
}

export async function falKeyFor(workspaceId: string): Promise<string> {
  const [w] = await sql`select fal_key_enc from workspaces where id = ${workspaceId}`;
  if (w?.fal_key_enc) return decrypt(w.fal_key_enc);
  if (process.env.FAL_KEY) return process.env.FAL_KEY;
  throw new Error("This episode uses a fal model, but no fal key is saved. Add one in Settings.");
}

export async function monthSpendCents(workspaceId: string): Promise<{ spent: number; pending: number }> {
  const [r] = await sql`
    select coalesce(sum(cost_cents) filter (where status in ('done','failed','canceled')), 0)::float as spent,
           coalesce(sum(est_cents) filter (where status in ('queued','running')), 0)::float as pending
    from jobs where workspace_id = ${workspaceId} and created_at >= date_trunc('month', now())`;
  return { spent: r.spent, pending: r.pending };
}

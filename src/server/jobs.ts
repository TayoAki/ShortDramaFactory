import { sql } from "./db";
import { HttpError } from "./auth";
import { apiKeyFor, falKeyFor, FLAT_CENTS, getWorkspace, monthSpendCents, type Settings } from "./settings";
import * as fal from "./fal";
import * as or from "./openrouter";
import { assetPath, assetDataUrl, getAsset, providerUrl, saveAsset, signedAssetUrl, sniffMime } from "./storage";
import { assemble, smallJpegDataUrl, toMp3, type Segment } from "./ffmpeg";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Job = Row & { id: string; workspace_id: string; type: string; payload: Row };

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY || 4);
const ASPECT = "9:16";

// ---------- estimates ----------

export async function estimateVideoCents(model: string, seconds: number): Promise<number> {
  const f = fal.falModel(model);
  if (f) return f.cents * fal.falSeconds(model, seconds);
  const m = (await or.videoModels()).find((x) => x.id === model);
  if (!m) return seconds * 15;
  const rate = or.videoCentsPerSecond(m) ?? 15;
  return rate * or.pickDuration(m, seconds);
}

// ---------- queue ----------

export type NewJob = { type: string; label: string; payload: Row; est: number; dramaId?: string; episodeId?: string; shotId?: string };

export async function checkBudget(workspaceId: string, addCents: number) {
  const ws = await getWorkspace(workspaceId);
  const { spent, pending } = await monthSpendCents(workspaceId);
  if (spent + pending + addCents > ws.monthly_budget_cents)
    throw new HttpError(
      402,
      `This would take the month to about $${((spent + pending + addCents) / 100).toFixed(2)}, over your $${(ws.monthly_budget_cents / 100).toFixed(2)} budget. Raise the budget in Settings to run it.`,
    );
}

export async function enqueue(workspaceId: string, j: NewJob): Promise<string> {
  const [r] = await sql`
    insert into jobs (workspace_id, type, label, payload, est_cents, drama_id, episode_id, shot_id)
    values (${workspaceId}, ${j.type}, ${j.label}, ${sql.json(j.payload)}, ${j.est}, ${j.dramaId ?? null}, ${j.episodeId ?? null}, ${j.shotId ?? null})
    returning id`;
  return r.id;
}

const g = globalThis as unknown as { __sdfWorker?: boolean; __sdfActive?: number };

export function startWorker() {
  if (g.__sdfWorker) return;
  g.__sdfWorker = true;
  g.__sdfActive = 0;
  // Jobs that were mid-run when the server stopped go back in line; video jobs pick up their provider job again.
  sql`update jobs set status = 'queued' where status = 'running'`.catch(() => {});
  setInterval(() => void tick(), 1500);
}

async function tick() {
  try {
    while ((g.__sdfActive ?? 0) < CONCURRENCY) {
      const [job] = await sql<Job[]>`
        update jobs set status = 'running', started_at = coalesce(started_at, now()), attempts = attempts + 1, error = null
        where id = (select id from jobs where status = 'queued' order by created_at for update skip locked limit 1)
        returning *`;
      if (!job) break;
      g.__sdfActive = (g.__sdfActive ?? 0) + 1;
      void runJob(job).finally(() => (g.__sdfActive = (g.__sdfActive ?? 1) - 1));
    }
  } catch (e) {
    console.error("worker tick failed", e);
  }
}

class Canceled extends Error {}

async function runJob(job: Job) {
  const takeId: string | undefined = job.payload.takeId;
  try {
    if (takeId) await sql`update takes set status = 'running' where id = ${takeId}`;
    const handler = HANDLERS[job.type];
    if (!handler) throw new Error(`Unknown job type ${job.type}`);
    const cents = await handler(job);
    await sql`update jobs set status = 'done', progress = 1, detail = '', cost_cents = ${cents}, finished_at = now() where id = ${job.id} and status = 'running'`;
    if (takeId) await sql`update takes set cost_cents = ${cents} where id = ${takeId}`;
  } catch (e) {
    if (e instanceof Canceled) {
      if (takeId) await sql`delete from takes where id = ${takeId} and asset_id is null`;
      return;
    }
    const msg = (e as Error).message || "Something went wrong.";
    if (!(e instanceof or.ProviderError) && !(e instanceof UserError)) console.error(`job ${job.type} ${job.id} failed`, e);
    await sql`update jobs set status = 'failed', error = ${msg}, finished_at = now() where id = ${job.id}`;
    if (takeId) await sql`update takes set status = 'failed', error = ${msg} where id = ${takeId}`;
  }
}

async function progress(job: Job, p: number, detail: string) {
  const [r] = await sql`update jobs set progress = ${p}, detail = ${detail} where id = ${job.id} returning status`;
  if (r?.status === "canceled") throw new Canceled();
}

/** An error whose message is meant to be read by the person using the app. */
class UserError extends Error {}

// ---------- context ----------

async function shotContext(takeId: string) {
  const [take] = await sql`select * from takes where id = ${takeId}`;
  if (!take) throw new Canceled();
  const [shot] = await sql`select * from shots where id = ${take.shot_id}`;
  const [episode] = await sql`select * from episodes where id = ${shot.episode_id}`;
  const [drama] = await sql`select * from dramas where id = ${episode.drama_id}`;
  const characters = await sql`select * from characters where drama_id = ${drama.id}`;
  const memory = await sql`select * from memory_items where drama_id = ${drama.id}`;
  const ws = await getWorkspace(take.workspace_id);
  return { take, shot, episode, drama, characters, memory, settings: ws.settings as Settings, key: await apiKeyFor(take.workspace_id) };
}

/** The take a later step should build on: the picked one, otherwise the newest finished one. */
async function bestTake(shotId: string, kind: string): Promise<Row | null> {
  const [t] = await sql`
    select * from takes where shot_id = ${shotId} and kind = ${kind} and status = 'done' and asset_id is not null
    order by picked desc, created_at desc limit 1`;
  return t ?? null;
}

async function finishTake(takeId: string, workspaceId: string, kind: string, buf: Buffer, mime: string, model: string, prompt: string) {
  const assetId = await saveAsset(workspaceId, kind, buf, mime);
  await sql`update takes set status = 'done', asset_id = ${assetId}, model = ${model}, prompt = ${prompt}, error = null where id = ${takeId}`;
  // The first finished take of its kind becomes the pick, so later steps always have something to use.
  await sql`update takes t set picked = true where t.id = ${takeId}
            and not exists (select 1 from takes o where o.shot_id = t.shot_id and o.kind = t.kind and o.picked)`;
}

function rulesText(memory: Row[]): string {
  const rules = memory.filter((m) => m.kind === "rule").map((m) => `- ${m.name}${m.description ? `: ${m.description}` : ""}`);
  return rules.length ? `\nRules for this show:\n${rules.join("\n")}` : "";
}

// ---------- handlers ----------

const HANDLERS: Record<string, (job: Job) => Promise<number>> = {
  async shot_image(job) {
    const c = await shotContext(job.payload.takeId);
    const cast = c.characters.filter((ch) => (c.shot.character_ids as string[]).includes(ch.id));
    const place = c.memory.find((m) => m.id === c.shot.place_id);
    const props = c.memory.filter((m) => m.kind === "prop" && new RegExp(`\\b${escapeRe(m.name)}\\b`, "i").test(`${c.shot.picture} ${c.shot.motion}`));
    const refs: string[] = [];
    const refNotes: string[] = [];
    for (const ch of cast) {
      const id = ch.sheet_asset_id || ch.photo_asset_id;
      if (id) {
        refs.push(await assetDataUrl(id));
        refNotes.push(`Reference image ${refs.length} is ${ch.name}. Keep the face, hair and outfit the same.`);
      }
    }
    const [own] = await sql`select asset_id from takes where shot_id = ${c.shot.id} and kind = 'image' and model = 'upload' and status = 'done' order by picked desc, created_at desc limit 1`;
    if (own) {
      refs.push(await assetDataUrl(own.asset_id));
      refNotes.push(`Reference image ${refs.length} is the director's own reference for this shot. Follow its composition, framing and mood.`);
    }
    if (place?.asset_id) {
      refs.push(await assetDataUrl(place.asset_id));
      refNotes.push(`Reference image ${refs.length} is the location, ${place.name}. Keep the room the same.`);
    }
    for (const p of props) {
      if (p.asset_id && refs.length < 6) {
        refs.push(await assetDataUrl(p.asset_id));
        refNotes.push(`Reference image ${refs.length} is the prop "${p.name}".`);
      }
    }
    const prompt = [
      `A single film still for a vertical ${ASPECT} short drama. ${c.drama.look}`.trim(),
      c.shot.framing && `Framing: ${c.shot.framing}.`,
      c.shot.picture,
      place && `Location: ${place.name}. ${place.description}`,
      ...cast.map((ch) => `${ch.name}: ${ch.description}`),
      ...props.map((p) => `Prop, ${p.name}: ${p.description}`),
      ...refNotes,
      c.take.direction && `Director's note: ${c.take.direction}`,
      rulesText(c.memory),
      "One continuous photographic frame. No text, captions, split panels, borders or watermarks.",
    ].filter(Boolean).join("\n");
    const img = await or.generateImage(c.key, c.settings.image_model, prompt, refs, ASPECT);
    await finishTake(c.take.id, c.take.workspace_id, "image", img.buf, img.mime, c.settings.image_model, prompt);
    return img.cents || FLAT_CENTS.image;
  },

  async shot_video(job) {
    const c = await shotContext(job.payload.takeId);
    const still = await bestTake(c.shot.id, "image");
    if (!still) throw new UserError("This shot has no picture yet. Make a picture first, then animate it.");
    const model = c.episode.video_model || c.settings.video_model;
    const base = [c.shot.motion || c.shot.picture, c.drama.look, c.take.direction && `Director's note: ${c.take.direction}`].filter(Boolean).join(" ");
    if (fal.isFal(model)) {
      // MAGI-2 makes the picture and the sound in one pass, so a spoken line goes into the prompt and the model lip-syncs it.
      const speaker = c.characters.find((ch) => ch.id === c.shot.speaker_id);
      const talk = c.shot.line && fal.hasNativeDialogue(model);
      const prompt = talk
        ? `${base} ${speaker?.name ?? "The character"} says${c.shot.delivery ? `, ${c.shot.delivery}` : ""}: "${c.shot.line}" Sound: natural room tone, no music. No on-screen text.`
        : `${base} No on-screen text.`;
      const falKey = await falKeyFor(c.take.workspace_id).catch((e) => { throw new UserError(e.message); });
      const flat = (fal.falModel(model)?.cents ?? 0) * fal.falSeconds(model, c.shot.seconds);
      return runVideo(job, c.take, "video", model, prompt, {
        submit: async () => fal.submitFal(falKey, model, { prompt, imageUrl: await providerUrl(still.asset_id), seconds: c.shot.seconds, aspect: ASPECT, audio: !!talk }),
        poll: (ref) => fal.pollFal(falKey, ref),
        download: (url) => fal.downloadFal(url),
        flatCents: flat,
      });
    }
    const prompt = `${base} No on-screen text.`;
    return runVideo(job, c.take, "video", model, prompt, openrouterVideo(c.key, async () => ({
      model, prompt, aspect: ASPECT, seconds: c.shot.seconds, firstFrameUrl: await providerUrl(still.asset_id),
    })));
  },

  async shot_lipsync(job) {
    const c = await shotContext(job.payload.takeId);
    const still = await bestTake(c.shot.id, "image");
    const voice = await bestTake(c.shot.id, "voice");
    if (!still) throw new UserError("This shot has no picture yet. Lip-sync needs a picture of the face.");
    if (!voice) throw new UserError("This shot has no voice take yet. Record the line first.");
    const model = c.settings.lipsync_model;
    if (!signedAssetUrl(voice.asset_id)) throw new UserError("Lip-sync needs this app to be on a public web address, because the model fetches the voice file by link. Set PUBLIC_URL on the server.");
    const prompt = [c.shot.delivery, c.take.direction].filter(Boolean).join(". ") || "Natural, restrained acting.";
    return runVideo(job, c.take, "lipsync", model, prompt, openrouterVideo(c.key, async () => ({
      model, prompt, aspect: ASPECT,
      references: [
        { type: "image_url", image_url: { url: await providerUrl(still.asset_id) } },
        { type: "audio_url", audio_url: { url: await providerUrl(voice.asset_id) } },
      ],
    })));
  },

  async shot_voice(job) {
    const c = await shotContext(job.payload.takeId);
    const speaker = c.characters.find((ch) => ch.id === c.shot.speaker_id);
    if (!c.shot.line) throw new UserError("This shot has no line to read.");
    if (!speaker) throw new UserError("Choose who says this line in the shot plan.");
    if (!speaker.voice) throw new UserError(`${speaker.name} has no voice yet. Pick one in the Cast tab.`);
    const mood = c.take.direction || c.shot.delivery;
    const instructions = [speaker.voice_notes, mood && `Delivery: ${mood}`].filter(Boolean).join(". ");
    const raw = await or.speak(c.key, c.settings.voice_model, speaker.voice, c.shot.line, instructions);
    await finishTake(c.take.id, c.take.workspace_id, "voice", await toMp3(raw), "audio/mpeg", c.settings.voice_model, mood || "");
    return FLAT_CENTS.voice;
  },

  async character_sheet(job) {
    const [ch] = await sql`select c.*, d.look from characters c join dramas d on d.id = c.drama_id where c.id = ${job.payload.characterId}`;
    if (!ch) throw new Canceled();
    const ws = await getWorkspace(ch.workspace_id);
    const refs = ch.photo_asset_id ? [await assetDataUrl(ch.photo_asset_id)] : [];
    const prompt = [
      `Character reference sheet for an actor in a live-action short drama. ${ch.look}`,
      `${ch.name}${ch.role ? `, ${ch.role}` : ""}. ${ch.description}`,
      refs.length ? "Match the person in the reference photo exactly: same face, age, hair and build." : "",
      "Four views of the same person side by side on a plain light grey studio background: full body front, full body three-quarter, profile head and shoulders, and a front close-up of the face. Same outfit and lighting in every view. No text or labels.",
    ].filter(Boolean).join("\n");
    const img = await or.generateImage(await apiKeyFor(ch.workspace_id), ws.settings.image_model, prompt, refs, "16:9");
    const assetId = await saveAsset(ch.workspace_id, "sheet", img.buf, img.mime);
    await sql`update characters set sheet_asset_id = ${assetId} where id = ${ch.id}`;
    return img.cents || FLAT_CENTS.image;
  },

  async memory_image(job) {
    const [m] = await sql`select m.*, d.look from memory_items m join dramas d on d.id = m.drama_id where m.id = ${job.payload.memoryId}`;
    if (!m) throw new Canceled();
    const ws = await getWorkspace(m.workspace_id);
    const prompt =
      m.kind === "place"
        ? `Establishing reference picture of a location for a live-action short drama. ${m.look}\n${m.name}. ${m.description}\nEmpty of people. Wide view that shows the whole space. No text.`
        : `Reference picture of a single prop for a live-action short drama. ${m.look}\n${m.name}. ${m.description}\nThe object alone, close up, on a plain surface. No hands, no text.`;
    const img = await or.generateImage(await apiKeyFor(m.workspace_id), ws.settings.image_model, prompt, [], m.kind === "place" ? ASPECT : "1:1");
    const assetId = await saveAsset(m.workspace_id, "memory", img.buf, img.mime);
    await sql`update memory_items set asset_id = ${assetId} where id = ${m.id}`;
    return img.cents || FLAT_CENTS.image;
  },

  async write_episode(job) {
    const [ep] = await sql`select * from episodes where id = ${job.payload.episodeId}`;
    if (!ep) throw new Canceled();
    const [drama] = await sql`select * from dramas where id = ${ep.drama_id}`;
    const characters = await sql`select * from characters where drama_id = ${drama.id} order by created_at`;
    const memory = await sql`select * from memory_items where drama_id = ${drama.id} order by created_at`;
    const earlier = await sql`select number, title, synopsis from episodes where drama_id = ${drama.id} and number < ${ep.number} order by number`;
    const ws = await getWorkspace(ep.workspace_id);
    const system = `You are the head writer and shot planner for a vertical short drama series (9:16, phone screens).
Write one episode as a shot list. Every shot is one continuous camera setup of 4 to 8 seconds.
Use only the listed characters, places and props, with their exact names. Keep each spoken line short enough to say within the shot.
Open with a hook in the first three seconds and end on a turn that makes people want the next episode.
Reply with JSON only, in this shape:
{"title": string, "synopsis": string (two sentences), "music": string (one sentence describing the underscore),
 "shots": [{"framing": "wide" | "medium" | "close-up" | "insert",
            "place": string, "characters": string[],
            "picture": string (what the still frame shows: who, where in frame, pose, expression, light),
            "motion": string (what moves during the shot, including the camera),
            "speaker": string or null, "line": string (spoken words only, or empty),
            "delivery": string (how the line is said, or empty), "seconds": number}]}`;
    const user = [
      `Series: ${drama.title}. ${drama.logline}`,
      `Look: ${drama.look}`,
      `Characters:\n${characters.map((c) => `- ${c.name}${c.role ? ` (${c.role})` : ""}: ${c.description}`).join("\n") || "- none yet; invent at most two and name them"}`,
      `Places:\n${memory.filter((m) => m.kind === "place").map((m) => `- ${m.name}: ${m.description}`).join("\n") || "- none saved; keep it to one room"}`,
      `Props:\n${memory.filter((m) => m.kind === "prop").map((m) => `- ${m.name}: ${m.description}`).join("\n") || "- none saved"}`,
      rulesText(memory),
      earlier.length ? `Earlier episodes:\n${earlier.map((e) => `- Episode ${e.number}, ${e.title}: ${e.synopsis}`).join("\n")}` : "",
      `Now write episode ${ep.number}. Target length: about ${ep.target_seconds} seconds in total.`,
      `Brief from the showrunner: ${ep.brief || "Surprise me, but keep it small: few people, one location."}`,
    ].filter(Boolean).join("\n\n");
    await progress(job, 0.2, "Writing");
    type Plan = { title?: string; synopsis?: string; music?: string; shots?: Row[] };
    const { data, cents } = await or.chatJson<Plan>(await apiKeyFor(ep.workspace_id), ws.settings.script_model, system, user);
    if (!Array.isArray(data.shots) || !data.shots.length) throw new or.ProviderError("The writing model returned no shots. Try again.");
    const byName = (list: Row[], name: unknown) => list.find((x) => String(x.name).toLowerCase() === String(name ?? "").toLowerCase());
    await sql.begin(async (tx) => {
      await tx`delete from shots where episode_id = ${ep.id}`;
      await tx`update episodes set title = ${String(data.title || ep.title)}, synopsis = ${String(data.synopsis || "")}, music_prompt = ${String(data.music || "")} where id = ${ep.id}`;
      let idx = 1;
      for (const s of data.shots!) {
        const ids = (Array.isArray(s.characters) ? s.characters : []).map((n: unknown) => byName(characters, n)?.id).filter(Boolean) as string[];
        const speaker = byName(characters, s.speaker)?.id ?? null;
        if (speaker && !ids.includes(speaker)) ids.push(speaker);
        await tx`insert into shots (workspace_id, episode_id, idx, framing, place_id, character_ids, picture, motion, line, speaker_id, delivery, seconds)
          values (${ep.workspace_id}, ${ep.id}, ${idx++}, ${String(s.framing || "")}, ${byName(memory.filter((m) => m.kind === "place"), s.place)?.id ?? null},
                  ${ids}, ${String(s.picture || "")}, ${String(s.motion || "")}, ${String(s.line || "")}, ${speaker},
                  ${String(s.delivery || "")}, ${Math.min(15, Math.max(3, Math.round(Number(s.seconds) || 5)))})`;
      }
    });
    return cents || FLAT_CENTS.script;
  },

  /** Looks at each shot's picture, in order, and writes the script beside it. It only fills fields that are still empty. */
  async write_from_pictures(job) {
    const [ep] = await sql`select * from episodes where id = ${job.payload.episodeId}`;
    if (!ep) throw new Canceled();
    const [drama] = await sql`select * from dramas where id = ${ep.drama_id}`;
    const characters = await sql`select * from characters where drama_id = ${drama.id} order by created_at`;
    const memory = await sql`select * from memory_items where drama_id = ${drama.id} order by created_at`;
    const shots = await sql`select * from shots where episode_id = ${ep.id} order by idx`;
    const ws = await getWorkspace(ep.workspace_id);
    const parts: or.Part[] = [{ type: "text", text: [
      `Series: ${drama.title}. ${drama.logline}`,
      `Characters:\n${characters.map((c) => `- ${c.name}${c.role ? ` (${c.role})` : ""}: ${c.description}`).join("\n") || "- none saved; leave speaker empty unless a line clearly needs one"}`,
      `Places and props:\n${memory.filter((m) => m.kind !== "rule").map((m) => `- ${m.name}: ${m.description}`).join("\n") || "- none saved"}`,
      rulesText(memory),
      `Brief from the showrunner: ${ep.brief || "none"}`,
      `The storyboard for episode ${ep.number} follows, one picture per shot, in order.`,
    ].filter(Boolean).join("\n\n") }];
    let seen = 0;
    for (const s of shots) {
      const still = await bestTake(s.id, "image");
      const written = [s.picture && `what happens: ${s.picture}`, s.line && `line: ${s.line}`].filter(Boolean).join("; ");
      parts.push({ type: "text", text: `Shot ${s.idx}${written ? ` (already written, keep it consistent with this: ${written})` : ""}${still ? ":" : ": no picture yet, write it from the story around it."}` });
      if (still && seen < 24) {
        const a = await getAsset(still.asset_id);
        if (a) { parts.push({ type: "image_url", image_url: { url: await smallJpegDataUrl(assetPath(a)) } }); seen++; }
      }
    }
    if (!seen) throw new UserError("No shot has a picture yet. Add pictures to the storyboard first.");
    const system = `You are the head writer for a vertical short drama series (9:16, phone screens).
You are given a storyboard: one picture per shot, in order. Write the script that goes with these pictures so they tell one short story with a hook at the start and a turn at the end.
Describe what each picture shows; do not invent things that contradict it. Use the listed character names when a person in a picture plausibly is that character. Keep each spoken line short enough to say within the shot. Not every shot needs a line.
Reply with JSON only, in this shape:
{"title": string, "synopsis": string (two sentences), "music": string (one sentence describing the underscore),
 "shots": [{"number": number (the shot number given), "framing": "wide" | "medium" | "close-up" | "insert",
            "picture": string (what the frame shows: who, where, pose, expression, light),
            "motion": string (what moves during the shot, including the camera),
            "characters": string[], "speaker": string or null, "line": string (spoken words only, or empty),
            "delivery": string (how the line is said, or empty), "seconds": number (3 to 8)}]}`;
    await progress(job, 0.2, "Reading the pictures");
    type Plan = { title?: string; synopsis?: string; music?: string; shots?: Row[] };
    const { data, cents } = await or.chatJson<Plan>(await apiKeyFor(ep.workspace_id), ws.settings.script_model, system, parts);
    if (!Array.isArray(data.shots) || !data.shots.length) throw new or.ProviderError("The writing model returned no script. Try again.");
    const byName = (name: unknown) => characters.find((x) => String(x.name).toLowerCase() === String(name ?? "").toLowerCase());
    const keep = (old: string, fresh: unknown) => (old ? old : String(fresh || ""));
    await sql.begin(async (tx) => {
      for (const s of shots) {
        const w = data.shots!.find((x) => Number(x.number) === s.idx);
        if (!w) continue;
        const speaker = s.speaker_id ?? (s.line ? null : byName(w.speaker)?.id ?? null);
        const ids = new Set<string>(s.character_ids as string[]);
        for (const n of Array.isArray(w.characters) ? w.characters : []) { const c = byName(n); if (c) ids.add(c.id); }
        if (speaker) ids.add(speaker);
        const untouched = !s.picture && !s.motion && !s.line;
        await tx`update shots set framing = ${keep(s.framing, w.framing)}, picture = ${keep(s.picture, w.picture)}, motion = ${keep(s.motion, w.motion)},
          line = ${keep(s.line, w.line)}, delivery = ${keep(s.delivery, s.line ? "" : w.delivery)}, speaker_id = ${speaker}, character_ids = ${[...ids]},
          seconds = ${untouched ? Math.min(15, Math.max(3, Math.round(Number(w.seconds) || s.seconds))) : s.seconds} where id = ${s.id}`;
      }
      const named = ep.title && ep.title !== `Episode ${ep.number}`;
      await tx`update episodes set title = ${named ? ep.title : String(data.title || ep.title)}, synopsis = ${keep(ep.synopsis, data.synopsis)}, music_prompt = ${keep(ep.music_prompt, data.music)} where id = ${ep.id}`;
    });
    return cents || FLAT_CENTS.script;
  },

  async episode_music(job) {
    const [ep] = await sql`select * from episodes where id = ${job.payload.episodeId}`;
    if (!ep) throw new Canceled();
    const ws = await getWorkspace(ep.workspace_id);
    const prompt = `${ep.music_prompt || "Quiet, tense underscore for a short drama scene."} Instrumental only, no vocals, no lyrics. It sits under dialogue, so keep it sparse.`;
    const m = await or.generateMusic(await apiKeyFor(ep.workspace_id), ws.settings.music_model, prompt);
    const assetId = await saveAsset(ep.workspace_id, "music", await toMp3(m.buf), "audio/mpeg");
    await sql`update episodes set music_asset_id = ${assetId} where id = ${ep.id}`;
    return m.cents || FLAT_CENTS.music;
  },

  async episode_export(job) {
    const [ep] = await sql`select * from episodes where id = ${job.payload.episodeId}`;
    if (!ep) throw new Canceled();
    const shots = await sql`select * from shots where episode_id = ${ep.id} order by idx`;
    const segments: Segment[] = [];
    const file = async (assetId: string) => assetPath((await getAsset(assetId))!);
    for (const s of shots) {
      const lip = s.line ? await bestTake(s.id, "lipsync") : null;
      const vid = await bestTake(s.id, "video");
      const img = await bestTake(s.id, "image");
      const voice = s.line ? await bestTake(s.id, "voice") : null;
      // A picked lip-sync take wins for a spoken shot; otherwise the moving take with the voice laid over it.
      if (lip && (lip.picked || !vid)) segments.push({ video: await file(lip.asset_id), seconds: s.seconds, line: s.line });
      else if (vid) {
        const ownVoice = fal.hasNativeDialogue(vid.model);
        segments.push({ video: await file(vid.asset_id), audio: voice && !ownVoice ? await file(voice.asset_id) : undefined, seconds: s.seconds, line: s.line || undefined });
      }
      else if (img) segments.push({ image: await file(img.asset_id), audio: voice ? await file(voice.asset_id) : undefined, seconds: s.seconds, line: s.line || undefined });
    }
    if (!segments.length) throw new UserError("Nothing to export yet. Make at least one picture.");
    const music = ep.music_asset_id ? await file(ep.music_asset_id) : null;
    const buf = await assemble(segments, music, (done, total) => progress(job, done / total, `Cutting shot ${Math.min(done + 1, total - 1)} of ${total - 1}`));
    const assetId = await saveAsset(ep.workspace_id, "export", buf, "video/mp4");
    await sql`update episodes set final_asset_id = ${assetId} where id = ${ep.id}`;
    return 0;
  },
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type VideoDriver = { submit: () => Promise<string>; poll: (ref: string) => Promise<or.VideoStatus>; download: (url: string) => Promise<Buffer>; flatCents?: number };

const openrouterVideo = (key: string, build: () => Promise<or.VideoRequest>): VideoDriver => ({
  submit: async () => or.submitVideo(key, await build()),
  poll: (ref) => or.pollVideo(key, ref),
  download: (url) => or.downloadVideo(key, url),
});

async function runVideo(job: Job, take: Row, kind: string, model: string, prompt: string, d: VideoDriver): Promise<number> {
  let ref: string | null = job.provider_ref;
  if (!ref) {
    ref = await d.submit();
    await sql`update jobs set provider_ref = ${ref} where id = ${job.id}`;
  }
  const deadline = Date.now() + 30 * 60_000;
  for (;;) {
    const s = await d.poll(ref);
    if (s.status === "completed") {
      if (!s.url) throw new or.ProviderError("The video finished but no file came back.");
      const buf = await d.download(s.url);
      await finishTake(take.id, take.workspace_id, kind, buf, sniffMime(buf, "video/mp4"), model, prompt);
      return s.cents || d.flatCents || 0;
    }
    if (["failed", "cancelled", "expired"].includes(s.status)) throw new or.ProviderError(s.error || `The video job ${s.status}.`);
    if (Date.now() > deadline) throw new or.ProviderError("The video took longer than 30 minutes and was given up on.");
    const label: Record<string, string> = { submitting: "Sending", queued_at_provider: "Waiting in the provider's queue", generating: "Rendering", finalizing: "Finishing" };
    await progress(job, s.progress ? s.progress / 100 : s.status === "in_progress" ? 0.5 : 0.1, label[s.detail ?? ""] ?? "Rendering");
    await new Promise((r) => setTimeout(r, 5000));
  }
}

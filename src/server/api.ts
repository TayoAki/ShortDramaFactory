import fs from "node:fs";
import { Readable } from "node:stream";
import { sql, migrate } from "./db";
import { currentUser, encrypt, forgotPassword, HttpError, login, logout, resetPassword, signup, verifySignup, type Me } from "./auth";
import { mailConfigured, sendMail } from "./mail";
import crypto from "node:crypto";
import { handleMcp } from "./mcp";
import { DEFAULTS, FLAT_CENTS, apiKeyFor, getWorkspace, monthSpendCents, type Settings } from "./settings";
import { checkBudget, enqueue, estimateVideoCents, startWorker, type NewJob } from "./jobs";
import { assetPath, checkAssetSig, getAsset, publicBase, saveAsset, sniffMime } from "./storage";
import { toMp3 } from "./ffmpeg";
import * as or from "./openrouter";
import { FAL_MODELS, isFal } from "./fal";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ctx = { req: Request; url: URL; me: Me; ws: string; p: string[]; body: Row };
type Handler = (c: Ctx) => Promise<unknown>;

const str = (v: unknown, max = 4000) => String(v ?? "").slice(0, max);
const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v : null);

function pick(body: Row, fields: Record<string, (v: unknown) => unknown>): Row {
  const out: Row = {};
  for (const [k, f] of Object.entries(fields)) if (k in body) out[k] = f(body[k]);
  return out;
}
async function patch(table: string, id: string, ws: string, changes: Row) {
  if (!Object.keys(changes).length) return;
  const r = await sql`update ${sql(table)} set ${sql(changes)} where id = ${id} and workspace_id = ${ws} returning id`;
  if (!r.length) throw new HttpError(404, "Not found.");
}
async function own(table: string, id: string, ws: string): Promise<Row> {
  const [r] = await sql`select * from ${sql(table)} where id = ${id} and workspace_id = ${ws}`;
  if (!r) throw new HttpError(404, "Not found.");
  return r;
}

async function addUploadedPicture(ws: string, shotId: string, file: File) {
  if (file.size > 12 * 1024 * 1024) throw new HttpError(400, `"${file.name}" is over 12 MB. Use a smaller picture.`);
  await addPicture(ws, shotId, Buffer.from(await file.arrayBuffer()), `"${file.name}"`, "upload");
}
/** Saves a picture or a clip as a finished, picked take, so later steps use it as the shot's frame or its moving shot. */
async function addPicture(ws: string, shotId: string, buf: Buffer, name: string, source: string, kind: "image" | "video" = "image") {
  const mime = sniffMime(buf, "");
  if (kind === "image" && !mime.startsWith("image/")) throw new HttpError(400, `${name} is not a PNG, JPEG or WebP picture.`);
  if (kind === "video" && mime !== "video/mp4") throw new HttpError(400, `${name} is not an MP4 or MOV video.`);
  const assetId = await saveAsset(ws, "upload", buf, mime);
  await sql`update takes set picked = false where shot_id = ${shotId} and kind = ${kind}`;
  await sql`insert into takes (workspace_id, shot_id, kind, status, asset_id, picked, model) values (${ws}, ${shotId}, ${kind}, 'done', ${assetId}, true, ${source})`;
}

/** The stock picture library (Pexels). It is on only when the server has a key. */
const PEXELS = () => process.env.PEXELS_API_KEY || "";
async function pexels(path: string): Promise<Row> {
  if (!PEXELS()) throw new HttpError(400, "The picture library is not switched on for this studio.");
  const res = await fetch(`https://api.pexels.com/v1/${path}`, { headers: { Authorization: PEXELS() }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!res?.ok) throw new HttpError(502, "The picture library did not answer. Try again in a moment.");
  return res.json();
}
const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.min(20000, Math.max(0, Math.round(Number(v)))));

/** Starting structures for a storyboard: each panel gets a prompt for what it should show, a framing and a length. */
export const TEMPLATES: { key: string; name: string; about: string; panels: [string, string, number][] }[] = [
  { key: "surprise", name: "One room, one surprise", about: "Six panels for a single scene that ends on a turn.", panels: [
    ["Hook: open on the problem, mid-action", "medium", 4], ["Who wants what", "close-up", 5], ["The obstacle arrives", "wide", 5],
    ["The push: someone raises the stakes", "close-up", 5], ["The surprise", "insert", 4], ["Cliffhanger: the look that asks what next", "close-up", 4] ] },
  { key: "reveal", name: "The reveal", about: "Five panels that build to one discovery.", panels: [
    ["The calm before", "wide", 5], ["The clue, seen up close", "insert", 4], ["Realisation on their face", "close-up", 4],
    ["The confrontation", "medium", 6], ["Last image before the cut", "close-up", 3] ] },
  { key: "twohander", name: "Two people talking", about: "Eight panels for a back-and-forth between two characters.", panels: [
    ["Establish the room and both people", "wide", 4], ["A makes the opening move", "close-up", 5], ["B reacts", "close-up", 4], ["The object they both want", "insert", 3],
    ["A pushes harder", "medium", 5], ["B breaks or bluffs", "close-up", 5], ["The turn: power changes hands", "medium", 5], ["Last look", "close-up", 3] ] },
];

// ---------- running things ----------

type Plan = { jobs: (NewJob & { take?: { shotId: string; kind: string; note: string } })[]; skipped: string[] };

async function planRun(ws: string, episodeId: string, body: Row): Promise<Plan> {
  const ep = await own("episodes", episodeId, ws);
  const settings = (await getWorkspace(ws)).settings;
  const action = str(body.action, 20);
  const n = Math.min(4, Math.max(1, Number(body.takes) || 1));
  const only: string[] | null = Array.isArray(body.shotIds) ? body.shotIds.filter(uuid) : null;
  const all = await sql`select * from shots where episode_id = ${ep.id} order by idx`;
  const shots = only ? all.filter((s) => only.includes(s.id)) : all.filter((s) => s.approved);
  const takes = await sql`select t.* from takes t join shots s on s.id = t.shot_id where s.episode_id = ${ep.id}`;
  const has = (shotId: string, kind: string, statuses: string[]) => takes.some((t) => t.shot_id === shotId && t.kind === kind && statuses.includes(t.status));
  const live = ["queued", "running", "done"];
  const plan: Plan = { jobs: [], skipped: [] };
  const ref = { dramaId: ep.drama_id, episodeId: ep.id };
  const videoModel = ep.video_model || settings.video_model;
  if (!only && !shots.length && !["music", "export", "redo", "write", "script"].includes(action)) plan.skipped.push("No shots are approved yet. Approve the shots you want to make.");

  const add = async (s: Row, kind: string, note: string) => {
    const type = `shot_${kind}`;
    const est =
      kind === "image" ? FLAT_CENTS.image
      : kind === "voice" ? FLAT_CENTS.voice
      : kind === "lipsync" ? FLAT_CENTS.lipsyncPerSecond * s.seconds
      : await estimateVideoCents(videoModel, s.seconds);
    const names: Record<string, string> = { image: "Picture", video: "Video", voice: "Voice", lipsync: "Lip-sync" };
    plan.jobs.push({ type, label: `${names[kind]} · shot ${s.idx}`, payload: kind === "video" && isFal(videoModel) ? { fal: true } : {}, est, shotId: s.id, ...ref, take: { shotId: s.id, kind, note } });
  };

  if (action === "images") {
    for (const s of shots) {
      if (!only && has(s.id, "image", live)) continue;
      for (let i = 0; i < n; i++) await add(s, "image", str(body.note, 500));
    }
  } else if (action === "videos") {
    for (const s of shots) {
      if (!only && has(s.id, "video", live)) continue;
      if (!has(s.id, "image", ["done"])) { plan.skipped.push(`Shot ${s.idx} has no picture yet.`); continue; }
      for (let i = 0; i < n; i++) await add(s, "video", str(body.note, 500));
    }
  } else if (action === "voices") {
    const moods: string[] = Array.isArray(body.moods) && body.moods.length ? body.moods.map((m: unknown) => str(m, 200)).slice(0, 4) : [""];
    const cast = await sql`select id, name, voice from characters where drama_id = ${ep.drama_id}`;
    for (const s of shots) {
      if (!s.line) continue;
      if (!only && has(s.id, "voice", live)) continue;
      const sp = cast.find((c) => c.id === s.speaker_id);
      if (!sp) { plan.skipped.push(`Shot ${s.idx} has a line but no speaker.`); continue; }
      if (!sp.voice) { plan.skipped.push(`${sp.name} has no voice yet (shot ${s.idx}).`); continue; }
      for (const m of moods) await add(s, "voice", m);
    }
  } else if (action === "lipsync") {
    for (const s of shots) {
      if (!s.line) continue;
      if (!only && (has(s.id, "lipsync", live) || !/close/i.test(s.framing))) continue;
      if (!has(s.id, "image", ["done"])) { plan.skipped.push(`Shot ${s.idx} has no picture yet.`); continue; }
      if (!has(s.id, "voice", ["done"])) { plan.skipped.push(`Shot ${s.idx} has no voice take yet.`); continue; }
      await add(s, "lipsync", "");
    }
  } else if (action === "redo") {
    for (const t of takes.filter((t) => t.note && t.status === "done")) {
      const s = all.find((x) => x.id === t.shot_id)!;
      await add(s, t.kind, t.note);
      plan.jobs[plan.jobs.length - 1].payload.redoOf = t.id;
    }
    if (!plan.jobs.length) plan.skipped.push("No finished take has a note. Write a note on a take first.");
  } else if (action === "music") {
    plan.jobs.push({ type: "episode_music", label: `Music · episode ${ep.number}`, payload: { episodeId: ep.id }, est: FLAT_CENTS.music, ...ref });
  } else if (action === "export") {
    plan.jobs.push({ type: "episode_export", label: `Export · episode ${ep.number}`, payload: { episodeId: ep.id }, est: 0, ...ref });
  } else if (action === "script") {
    const withPicture = all.filter((s) => has(s.id, "image", ["done"])).length;
    if (!withPicture) plan.skipped.push("No shot has a picture yet. Add pictures to the storyboard first.");
    else plan.jobs.push({ type: "write_from_pictures", label: `Script from pictures · episode ${ep.number}`, payload: { episodeId: ep.id }, est: FLAT_CENTS.script + withPicture, ...ref });
  } else if (action === "write") {
    plan.jobs.push({ type: "write_episode", label: `Write · episode ${ep.number}`, payload: { episodeId: ep.id }, est: FLAT_CENTS.script, ...ref });
  } else throw new HttpError(400, "Unknown action.");
  return plan;
}

async function commit(ws: string, plan: Plan): Promise<number> {
  const total = plan.jobs.reduce((a, j) => a + j.est, 0);
  if (total > 0) {
    const w = await getWorkspace(ws);
    const usesFal = plan.jobs.some((j) => j.payload.fal);
    if (usesFal && !w.hasFalKey) throw new HttpError(400, "This episode's moving shots run on fal, but no fal key is saved. Add one in Settings.");
    if (plan.jobs.some((j) => !j.payload.fal)) await apiKeyFor(ws).catch((e) => { throw new HttpError(400, e.message); });
    await checkBudget(ws, total);
  }
  for (const j of plan.jobs) {
    if (j.take) {
      const [t] = await sql`insert into takes (workspace_id, shot_id, kind, direction) values (${ws}, ${j.take.shotId}, ${j.take.kind}, ${j.take.note}) returning id`;
      j.payload.takeId = t.id;
      // A redone take carries the note forward; the old take's note is cleared so it is not redone twice.
      if (j.payload.redoOf) await sql`update takes set note = '' where id = ${j.payload.redoOf}`;
    }
    const id = await enqueue(ws, j);
    if (j.payload.takeId) await sql`update takes set job_id = ${id} where id = ${j.payload.takeId}`;
  }
  return total;
}

const single = async (ws: string, j: NewJob) => commit(ws, { jobs: [j], skipped: [] });

// ---------- routes ----------

const routes: [string, RegExp, Handler][] = [
  ["GET", /^me$/, async (c) => {
    const w = await getWorkspace(c.ws);
    return { user: c.me, studio: { name: w.name, hasKey: w.hasKey || !!process.env.OPENROUTER_API_KEY, budget: w.monthly_budget_cents, ...(await monthSpendCents(c.ws)) } };
  }],

  ["GET", /^monitor$/, async (c) => {
    const active = await sql`select j.id, j.type, j.label, j.status, j.progress, j.detail, j.est_cents::float, j.created_at, j.started_at, j.episode_id, j.drama_id, e.number, d.title as drama
      from jobs j left join episodes e on e.id = j.episode_id left join dramas d on d.id = j.drama_id
      where j.workspace_id = ${c.ws} and j.status in ('queued','running') order by j.status desc, j.created_at limit 200`;
    const recent = await sql`select j.id, j.type, j.label, j.status, j.error, j.cost_cents::float, j.finished_at, j.episode_id, j.drama_id, e.number, d.title as drama
      from jobs j left join episodes e on e.id = j.episode_id left join dramas d on d.id = j.drama_id
      where j.workspace_id = ${c.ws} and (j.status in ('done','canceled') or (j.status = 'failed' and j.dismissed)) order by j.finished_at desc nulls last limit 60`;
    // Failures stay at the top of the Monitor until the person dismisses them.
    const failed = await sql`select j.id, j.label, j.error, j.finished_at, j.episode_id, j.drama_id, e.number, e.title, d.title as drama
      from jobs j left join episodes e on e.id = j.episode_id left join dramas d on d.id = j.drama_id
      where j.workspace_id = ${c.ws} and j.status = 'failed' and not j.dismissed order by j.finished_at desc nulls last limit 20`;
    const [counts] = await sql`select
        count(*) filter (where status = 'done' and finished_at > now() - interval '24 hours')::int as done_24h,
        count(*) filter (where status = 'failed' and finished_at > now() - interval '24 hours')::int as failed_24h
      from jobs where workspace_id = ${c.ws}`;
    const toPick = await sql`
      select e.id as episode_id, e.drama_id, e.number, e.title, d.title as drama, count(distinct s.id)::int as shots
      from shots s join episodes e on e.id = s.episode_id join dramas d on d.id = e.drama_id
      where s.workspace_id = ${c.ws} and exists (
        select 1 from takes t where t.shot_id = s.id and t.status = 'done' and t.kind in ('image','video','voice')
        group by t.kind having count(*) > 1 and bool_and(t.created_at > now() - interval '7 days'))
      group by e.id, d.title order by e.created_at desc limit 6`;
    // Comments from people with a share link that the maker has not opened yet, one row per episode.
    const comments = await sql`
      select e.id as episode_id, e.drama_id, e.number, e.title, d.title as drama, count(*)::int as count, max(c.created_at) as at,
        (array_agg(c.author order by c.created_at desc))[1] as author, (array_agg(c.body order by c.created_at desc))[1] as body
      from board_comments c join episodes e on e.id = c.episode_id join dramas d on d.id = e.drama_id
      where c.workspace_id = ${c.ws} and not c.seen and not c.from_maker
      group by e.id, d.title order by max(c.created_at) desc limit 10`;
    const w = await getWorkspace(c.ws);
    const [first] = await sql`select id from dramas where workspace_id = ${c.ws} order by created_at limit 1`;
    const [cast] = await sql`select count(*)::int as n from characters where workspace_id = ${c.ws}`;
    const [written] = await sql`select e.id, e.drama_id from episodes e where e.workspace_id = ${c.ws}
      and exists (select 1 from shots s where s.episode_id = e.id) order by e.created_at limit 1`;
    const [exported] = await sql`select count(*)::int as n from episodes where workspace_id = ${c.ws} and final_asset_id is not null`;
    const setup = {
      hasKey: w.hasKey || !!process.env.OPENROUTER_API_KEY,
      dramaId: first?.id ?? null,
      hasCast: cast.n > 0,
      episode: written ? { id: written.id, dramaId: written.drama_id } : null,
      exported: exported.n > 0,
    };
    return { active, recent, counts, toPick, failed, comments, setup, budget: w.monthly_budget_cents, ...(await monthSpendCents(c.ws)) };
  }],

  ["GET", /^dramas$/, async (c) => {
    const dramas = await sql`select d.*, (select count(*)::int from episodes e where e.drama_id = d.id) as episodes,
        (select count(*)::int from episodes e where e.drama_id = d.id and e.final_asset_id is not null) as exported,
        (select count(*)::int from characters ch where ch.drama_id = d.id) as characters,
        (select ch.sheet_asset_id from characters ch where ch.drama_id = d.id and ch.sheet_asset_id is not null order by ch.created_at limit 1) as cover,
        greatest(d.created_at,
          (select max(coalesce(j.finished_at, j.created_at)) from jobs j where j.drama_id = d.id),
          (select max(e.created_at) from episodes e where e.drama_id = d.id),
          (select max(ch.created_at) from characters ch where ch.drama_id = d.id)) as edited_at
      from dramas d where workspace_id = ${c.ws} order by created_at desc`;
    // The episode to pick up: the earliest one not exported yet, otherwise the latest one.
    const next = await sql`select distinct on (drama_id) drama_id, id, number, title from episodes
      where workspace_id = ${c.ws} order by drama_id, (final_asset_id is not null), case when final_asset_id is null then number else -number end`;
    return { dramas: dramas.map((d) => ({ ...d, next: next.find((n) => n.drama_id === d.id) ?? null })) };
  }],
  ["POST", /^dramas$/, async (c) => {
    if (!str(c.body.title).trim()) throw new HttpError(400, "Give the drama a title.");
    const [d] = await sql`insert into dramas (workspace_id, title, logline, look) values (${c.ws}, ${str(c.body.title, 200)}, ${str(c.body.logline)}, ${str(c.body.look)}) returning id`;
    return { id: d.id };
  }],
  ["GET", /^dramas\/([^/]+)$/, async (c) => {
    const drama = await own("dramas", c.p[0], c.ws);
    return {
      drama,
      characters: await sql`select * from characters where drama_id = ${drama.id} order by created_at`,
      memory: await sql`select * from memory_items where drama_id = ${drama.id} order by created_at`,
      episodes: await sql`select e.*, (select count(*)::int from shots s where s.episode_id = e.id) as shots,
          (select count(*)::int from shots s where s.episode_id = e.id and s.approved) as approved
        from episodes e where drama_id = ${drama.id} order by number`,
      jobs: await sql`select id, type, label, status, payload from jobs where drama_id = ${drama.id} and status in ('queued','running') and episode_id is null`,
    };
  }],
  ["PATCH", /^dramas\/([^/]+)$/, async (c) => patch("dramas", c.p[0], c.ws, pick(c.body, { title: (v) => str(v, 200), logline: str, look: str }))],
  ["DELETE", /^dramas\/([^/]+)$/, async (c) => sql`delete from dramas where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],

  ["POST", /^dramas\/([^/]+)\/characters$/, async (c) => {
    const d = await own("dramas", c.p[0], c.ws);
    const [r] = await sql`insert into characters (workspace_id, drama_id, name, role, description, voice_notes)
      values (${c.ws}, ${d.id}, ${str(c.body.name, 100) || "New character"}, ${str(c.body.role, 200)}, ${str(c.body.description)}, ${str(c.body.voice_notes)}) returning id`;
    return { id: r.id };
  }],
  ["PATCH", /^characters\/([^/]+)$/, async (c) =>
    patch("characters", c.p[0], c.ws, pick(c.body, { name: (v) => str(v, 100), role: (v) => str(v, 200), description: str, voice_notes: str, voice: (v) => (v ? str(v, 100) : null) }))],
  ["DELETE", /^characters\/([^/]+)$/, async (c) => sql`delete from characters where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  ["POST", /^characters\/([^/]+)\/photo$/, async (c) => {
    const ch = await own("characters", c.p[0], c.ws);
    const file = (await c.req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a photo to upload.");
    if (file.size > 12 * 1024 * 1024) throw new HttpError(400, "That photo is over 12 MB. Use a smaller one.");
    const buf = Buffer.from(await file.arrayBuffer());
    const mime = sniffMime(buf, "");
    if (!mime.startsWith("image/")) throw new HttpError(400, "Upload a PNG, JPEG or WebP picture.");
    const id = await saveAsset(c.ws, "photo", buf, mime);
    await sql`update characters set photo_asset_id = ${id} where id = ${ch.id}`;
    return { id };
  }],
  ["POST", /^characters\/([^/]+)\/sheet$/, async (c) => {
    const ch = await own("characters", c.p[0], c.ws);
    if (!ch.description && !ch.photo_asset_id) throw new HttpError(400, "Describe the character or upload a photo first.");
    return { cents: await single(c.ws, { type: "character_sheet", label: `Character sheet · ${ch.name}`, payload: { characterId: ch.id }, est: FLAT_CENTS.image, dramaId: ch.drama_id }) };
  }],
  ["POST", /^characters\/([^/]+)\/voice-demo$/, async (c) => {
    const ch = await own("characters", c.p[0], c.ws);
    const voice = str(c.body.voice, 100);
    if (!voice) throw new HttpError(400, "Pick a voice first.");
    await checkBudget(c.ws, FLAT_CENTS.voice);
    const key = await apiKeyFor(c.ws).catch((e) => { throw new HttpError(400, e.message); });
    const settings = (await getWorkspace(c.ws)).settings;
    const line = str(c.body.line, 300) || `My name is ${ch.name}. You'll want to remember it.`;
    try {
      const raw = await or.speak(key, settings.voice_model, voice, line, ch.voice_notes);
      const id = await saveAsset(c.ws, "voice-demo", await toMp3(raw), "audio/mpeg");
      await sql`insert into jobs (workspace_id, type, label, status, progress, cost_cents, est_cents, drama_id, finished_at)
        values (${c.ws}, 'voice_demo', ${`Voice demo · ${ch.name}`}, 'done', 1, ${FLAT_CENTS.voice}, ${FLAT_CENTS.voice}, ${ch.drama_id}, now())`;
      await sql`update characters set voice = ${voice}, voice_demo_asset_id = ${id} where id = ${ch.id}`;
      return { id };
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  }],

  ["POST", /^dramas\/([^/]+)\/memory$/, async (c) => {
    const d = await own("dramas", c.p[0], c.ws);
    const kind = ["place", "prop", "rule"].includes(c.body.kind) ? c.body.kind : "rule";
    const [r] = await sql`insert into memory_items (workspace_id, drama_id, kind, name, description)
      values (${c.ws}, ${d.id}, ${kind}, ${str(c.body.name, 200) || "Untitled"}, ${str(c.body.description)}) returning id`;
    return { id: r.id };
  }],
  ["PATCH", /^memory\/([^/]+)$/, async (c) => patch("memory_items", c.p[0], c.ws, pick(c.body, { name: (v) => str(v, 200), description: str }))],
  ["DELETE", /^memory\/([^/]+)$/, async (c) => sql`delete from memory_items where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  ["POST", /^memory\/([^/]+)\/image$/, async (c) => {
    const m = await own("memory_items", c.p[0], c.ws);
    if (m.kind === "rule") throw new HttpError(400, "Rules have no picture.");
    return { cents: await single(c.ws, { type: "memory_image", label: `Reference picture · ${m.name}`, payload: { memoryId: m.id }, est: FLAT_CENTS.image, dramaId: m.drama_id }) };
  }],

  ["POST", /^dramas\/([^/]+)\/episodes$/, async (c) => {
    const d = await own("dramas", c.p[0], c.ws);
    const [n] = await sql`select coalesce(max(number), 0) + 1 as next from episodes where drama_id = ${d.id}`;
    const [r] = await sql`insert into episodes (workspace_id, drama_id, number, title, brief, target_seconds)
      values (${c.ws}, ${d.id}, ${n.next}, ${str(c.body.title, 200) || `Episode ${n.next}`}, ${str(c.body.brief)}, ${Math.min(180, Math.max(15, Number(c.body.target_seconds) || 75))}) returning id`;
    return { id: r.id };
  }],
  ["GET", /^episodes\/([^/]+)$/, async (c) => {
    const episode = await own("episodes", c.p[0], c.ws);
    const settings = (await getWorkspace(c.ws)).settings;
    return {
      episode,
      drama: await own("dramas", episode.drama_id, c.ws),
      characters: await sql`select id, name, voice, sheet_asset_id from characters where drama_id = ${episode.drama_id} order by created_at`,
      places: await sql`select id, name from memory_items where drama_id = ${episode.drama_id} and kind = 'place' order by created_at`,
      shots: await sql`select * from shots where episode_id = ${episode.id} order by idx`,
      templates: TEMPLATES.map(({ key, name, about, panels }) => ({ key, name, about, panels: panels.length })),
      notes: await sql`select id, after_shot_id, body, pos_x, pos_y from board_notes where episode_id = ${episode.id} order by created_at`,
      comments: await sql`select id, shot_id, parent_id, from_maker, done, seen, author, body, created_at from board_comments where episode_id = ${episode.id} order by created_at`,
      library: !!PEXELS(),
      takes: await sql`select t.id, t.shot_id, t.kind, t.status, t.asset_id, t.picked, t.note, t.direction, t.error, t.model, t.cost_cents::float, t.created_at
        from takes t join shots s on s.id = t.shot_id where s.episode_id = ${episode.id} order by t.created_at`,
      jobs: await sql`select id, type, label, status, progress, detail, shot_id from jobs where episode_id = ${episode.id} and status in ('queued','running') order by created_at`,
      lastError: (await sql`select label, error from jobs where episode_id = ${episode.id} and status = 'failed' and shot_id is null and finished_at > now() - interval '10 minutes' order by finished_at desc limit 1`)[0] ?? null,
      videoModel: episode.video_model || settings.video_model,
    };
  }],
  ["PATCH", /^episodes\/([^/]+)$/, async (c) =>
    patch("episodes", c.p[0], c.ws, pick(c.body, {
      title: (v) => str(v, 200), brief: str, synopsis: str, music_prompt: str, export_note: str,
      target_seconds: (v) => Math.min(180, Math.max(15, Number(v) || 75)), video_model: (v) => (v ? str(v, 100) : null),
    }))],
  ["DELETE", /^episodes\/([^/]+)$/, async (c) => sql`delete from episodes where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  ["POST", /^episodes\/([^/]+)\/run$/, async (c) => {
    const plan = await planRun(c.ws, c.p[0], c.body);
    const cents = plan.jobs.reduce((a, j) => a + j.est, 0);
    if (c.body.dryRun) return { count: plan.jobs.length, cents, skipped: plan.skipped };
    await commit(c.ws, plan);
    return { count: plan.jobs.length, cents, skipped: plan.skipped };
  }],
  ["GET", /^episodes\/([^/]+)\/run$/, async (c) => {
    let body: Row = {};
    try { body = JSON.parse(c.url.searchParams.get("dry") || "{}"); } catch {}
    const plan = await planRun(c.ws, c.p[0], body);
    return { count: plan.jobs.length, cents: plan.jobs.reduce((a, j) => a + j.est, 0), skipped: plan.skipped };
  }],
  ["POST", /^episodes\/([^/]+)\/shots$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const [n] = await sql`select coalesce(max(idx), 0) + 1 as next from shots where episode_id = ${ep.id}`;
    const [r] = await sql`insert into shots (workspace_id, episode_id, idx) values (${c.ws}, ${ep.id}, ${n.next}) returning id`;
    return { id: r.id };
  }],
  // The person's own pictures. Each becomes a finished picture take, picked, so later steps use it as the shot's frame.
  ["POST", /^shots\/([^/]+)\/image$/, async (c) => {
    const shot = await own("shots", c.p[0], c.ws);
    const file = (await c.req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a picture to upload.");
    await addUploadedPicture(c.ws, shot.id, file);
    return {};
  }],
  // A clip of the person's own becomes the shot's moving shot, so no video needs to be made for it.
  ["POST", /^shots\/([^/]+)\/video$/, async (c) => {
    const shot = await own("shots", c.p[0], c.ws);
    const file = (await c.req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a video to upload.");
    if (file.size > 80 * 1024 * 1024) throw new HttpError(400, `"${file.name}" is over 80 MB. Use a shorter clip.`);
    await addPicture(c.ws, shot.id, Buffer.from(await file.arrayBuffer()), `"${file.name}"`, "upload", "video");
    return {};
  }],
  ["GET", /^library$/, async (c) => {
    const q = str(c.url.searchParams.get("q"), 100).trim();
    const data = await pexels(q ? `search?query=${encodeURIComponent(q)}&orientation=portrait&per_page=30` : "curated?per_page=30");
    return { photos: (data.photos ?? []).map((p: Row) => ({ id: p.id, thumb: p.src?.medium, by: p.photographer, link: p.url, alt: p.alt || "" })) };
  }],
  // The picture is looked up by its number at the library, so the server only ever downloads from the library itself.
  ["POST", /^shots\/([^/]+)\/library$/, async (c) => {
    const shot = await own("shots", c.p[0], c.ws);
    const photo = await pexels(`photos/${Math.floor(Number(c.body.photo)) || 0}`);
    const src = String(photo.src?.portrait || photo.src?.large || "");
    if (!src.startsWith("https://images.pexels.com/")) throw new HttpError(502, "The picture library did not answer. Try again in a moment.");
    const res = await fetch(src, { signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!res?.ok) throw new HttpError(502, "The picture could not be downloaded. Try again.");
    await addPicture(c.ws, shot.id, Buffer.from(await res.arrayBuffer()), "That picture", "library");
    if (!shot.picture && photo.alt) await sql`update shots set picture = ${str(photo.alt, 400)} where id = ${shot.id}`;
    return {};
  }],
  ["POST", /^episodes\/([^/]+)\/notes$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const after = uuid(c.body.after_shot_id);
    const [last] = after ? [{ id: after }] : await sql`select id from shots where episode_id = ${ep.id} order by idx desc limit 1`;
    const [r] = await sql`insert into board_notes (workspace_id, episode_id, after_shot_id, body, pos_x, pos_y)
      values (${c.ws}, ${ep.id}, ${last?.id ?? null}, ${str(c.body.body, 1000)}, ${num(c.body.pos_x)}, ${num(c.body.pos_y)}) returning id`;
    return { id: r.id };
  }],
  ["PATCH", /^notes\/([^/]+)$/, async (c) =>
    patch("board_notes", c.p[0], c.ws, pick(c.body, { body: (v) => str(v, 1000), after_shot_id: uuid, pos_x: num, pos_y: num }))],
  ["DELETE", /^notes\/([^/]+)$/, async (c) => sql`delete from board_notes where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  // The maker's answer to a comment. It shows on the shared page under that comment, marked as the maker's.
  ["POST", /^comments\/([^/]+)\/reply$/, async (c) => {
    const parent = await own("board_comments", c.p[0], c.ws);
    const text = str(c.body.body, 1000).trim();
    if (!text) throw new HttpError(400, "Write a reply first.");
    await sql`insert into board_comments (workspace_id, episode_id, shot_id, parent_id, from_maker, seen, author, body)
      values (${c.ws}, ${parent.episode_id}, ${parent.shot_id}, ${parent.parent_id ?? parent.id}, true, true, ${str(c.me.name, 60).trim() || "The maker"}, ${text})`;
    return {};
  }],
  // Done is a mark on the whole thread. A done thread stays readable, out of the way.
  ["PATCH", /^comments\/([^/]+)$/, async (c) => {
    const t = await own("board_comments", c.p[0], c.ws);
    await sql`update board_comments set done = ${!!c.body.done} where id = ${t.parent_id ?? t.id}`;
    return {};
  }],
  ["POST", /^episodes\/([^/]+)\/comments\/seen$/, async (c) => {
    await sql`update board_comments set seen = true where episode_id = ${c.p[0]} and workspace_id = ${c.ws} and not seen`;
    return {};
  }],
  ["DELETE", /^comments\/([^/]+)$/, async (c) => sql`delete from board_comments where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  // Puts every panel and note back on the automatic layout.
  ["POST", /^episodes\/([^/]+)\/tidy$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    await sql`update shots set pos_x = null, pos_y = null where episode_id = ${ep.id}`;
    await sql`update board_notes set pos_x = null, pos_y = null where episode_id = ${ep.id}`;
    return {};
  }],
  ["POST", /^episodes\/([^/]+)\/storyboard$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const files = (await c.req.formData()).getAll("files").filter((f): f is File => f instanceof File);
    if (!files.length) throw new HttpError(400, "Choose one or more pictures to upload.");
    if (files.length > 24) throw new HttpError(400, "Upload at most 24 pictures at a time.");
    const [n] = await sql`select coalesce(max(idx), 0) as last from shots where episode_id = ${ep.id}`;
    let idx = n.last;
    for (const file of files) {
      const [s] = await sql`insert into shots (workspace_id, episode_id, idx) values (${c.ws}, ${ep.id}, ${++idx}) returning id`;
      await addUploadedPicture(c.ws, s.id, file);
    }
    return { count: files.length };
  }],
  ["POST", /^episodes\/([^/]+)\/template$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const tpl = TEMPLATES.find((x) => x.key === c.body.template);
    if (!tpl) throw new HttpError(400, "Unknown template.");
    const [n] = await sql`select coalesce(max(idx), 0) as last from shots where episode_id = ${ep.id}`;
    let idx = n.last;
    for (const [guide, framing, seconds] of tpl.panels)
      await sql`insert into shots (workspace_id, episode_id, idx, guide, framing, seconds) values (${c.ws}, ${ep.id}, ${++idx}, ${guide}, ${framing}, ${seconds})`;
    return { count: tpl.panels.length };
  }],
  ["POST", /^episodes\/([^/]+)\/share$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const token = ep.share_token || crypto.randomBytes(18).toString("base64url");
    if (!ep.share_token) await sql`update episodes set share_token = ${token} where id = ${ep.id}`;
    return { url: `${publicBase() || c.url.origin}/share/${token}` };
  }],
  ["DELETE", /^episodes\/([^/]+)\/share$/, async (c) => sql`update episodes set share_token = null where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],
  ["POST", /^episodes\/([^/]+)\/reorder$/, async (c) => {
    const ep = await own("episodes", c.p[0], c.ws);
    const current = await sql`select id from shots where episode_id = ${ep.id} order by idx`;
    const order: string[] = Array.isArray(c.body.order) ? c.body.order.filter(uuid) : [];
    const known = new Set(current.map((s) => s.id));
    if (order.length !== current.length || new Set(order).size !== order.length || order.some((x) => !known.has(x)))
      throw new HttpError(400, "The shot list changed. Reload and try again.");
    await sql.begin(async (tx) => { for (let i = 0; i < order.length; i++) await tx`update shots set idx = ${i + 1} where id = ${order[i]}`; });
    return {};
  }],
  ["POST", /^episodes\/([^/]+)\/approve-all$/, async (c) => {
    await sql`update shots set approved = true where episode_id = ${c.p[0]} and workspace_id = ${c.ws}`;
    return {};
  }],

  ["PATCH", /^shots\/([^/]+)$/, async (c) =>
    patch("shots", c.p[0], c.ws, pick(c.body, {
      framing: (v) => str(v, 100), picture: str, motion: str, line: (v) => str(v, 600), delivery: (v) => str(v, 300),
      seconds: (v) => Math.min(15, Math.max(2, Math.round(Number(v) || 5))), approved: Boolean,
      place_id: uuid, speaker_id: uuid, character_ids: (v) => (Array.isArray(v) ? v.filter(uuid) : []), pos_x: num, pos_y: num,
    }))],
  ["DELETE", /^shots\/([^/]+)$/, async (c) => {
    const [s] = await sql`delete from shots where id = ${c.p[0]} and workspace_id = ${c.ws} returning episode_id, idx`;
    if (s) await sql`update shots set idx = idx - 1 where episode_id = ${s.episode_id} and idx > ${s.idx}`;
    return {};
  }],

  ["PATCH", /^takes\/([^/]+)$/, async (c) => {
    const t = await own("takes", c.p[0], c.ws);
    if ("note" in c.body) await sql`update takes set note = ${str(c.body.note, 500)} where id = ${t.id}`;
    if (c.body.picked === true) {
      await sql`update takes set picked = (id = ${t.id}) where shot_id = ${t.shot_id} and kind = ${t.kind}`;
    }
    return {};
  }],
  ["DELETE", /^takes\/([^/]+)$/, async (c) => {
    const t = await own("takes", c.p[0], c.ws);
    if (t.job_id) await sql`update jobs set status = 'canceled', finished_at = now() where id = ${t.job_id} and status in ('queued','running')`;
    await sql`delete from takes where id = ${t.id}`;
    return {};
  }],

  ["POST", /^jobs\/([^/]+)\/cancel$/, async (c) => {
    const [j] = await sql`update jobs set status = 'canceled', finished_at = now() where id = ${c.p[0]} and workspace_id = ${c.ws} and status in ('queued','running') returning payload`;
    if (j?.payload?.takeId) await sql`delete from takes where id = ${j.payload.takeId} and asset_id is null`;
    return {};
  }],
  ["POST", /^jobs\/([^/]+)\/dismiss$/, async (c) => {
    await sql`update jobs set dismissed = true where id = ${c.p[0]} and workspace_id = ${c.ws} and status = 'failed'`;
    return {};
  }],
  ["POST", /^jobs\/cancel-all$/, async (c) => {
    const rows = await sql`update jobs set status = 'canceled', finished_at = now() where workspace_id = ${c.ws} and status = 'queued' returning payload`;
    const ids = rows.map((r) => r.payload?.takeId).filter(Boolean);
    if (ids.length) await sql`delete from takes where id in ${sql(ids)} and asset_id is null`;
    return { count: rows.length };
  }],

  ["GET", /^tokens$/, async (c) => ({
    tokens: await sql`select id, name, created_at, last_used_at from api_tokens where workspace_id = ${c.ws} order by created_at desc`,
    url: `${publicBase() || c.url.origin}/api/mcp`,
  })],
  ["POST", /^tokens$/, async (c) => {
    const [n] = await sql`select count(*)::int as n from api_tokens where workspace_id = ${c.ws}`;
    if (n.n >= 10) throw new HttpError(400, "A studio can have ten access tokens. Revoke one first.");
    // The token is shown once; only its hash is stored.
    const token = `sdf_${crypto.randomBytes(24).toString("base64url")}`;
    await sql`insert into api_tokens (workspace_id, name, token_hash) values (${c.ws}, ${str(c.body.name, 60).trim() || "Assistant"}, ${tokenHash(token)})`;
    return { token };
  }],
  ["DELETE", /^tokens\/([^/]+)$/, async (c) => sql`delete from api_tokens where id = ${c.p[0]} and workspace_id = ${c.ws}`.then(() => ({}))],

  ["GET", /^settings$/, async (c) => {
    const w = await getWorkspace(c.ws);
    const models = (await or.videoModels())
      .filter((m) => m.supported_frame_images?.includes("first_frame") && m.supported_aspect_ratios?.includes("9:16") && or.videoCentsPerSecond(m) != null)
      .map((m) => ({ id: m.id, name: m.name, cents: or.videoCentsPerSecond(m), res: or.pickResolution(m) }))
      .concat(FAL_MODELS.map((m) => ({ id: m.id, name: m.name, cents: m.cents, res: m.res })))
      .sort((a, b) => a.cents! - b.cents!);
    return { hasFalKey: w.hasFalKey, name: w.name, settings: w.settings, defaults: DEFAULTS, hasKey: w.hasKey, platformKey: !!process.env.OPENROUTER_API_KEY, budget: w.monthly_budget_cents, videoModels: models, voices: await or.ttsVoices(w.settings.voice_model) };
  }],
  ["PATCH", /^settings$/, async (c) => {
    const w = await getWorkspace(c.ws);
    if (c.body.settings && typeof c.body.settings === "object") {
      const next: Row = { ...w.settings };
      for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (k in c.body.settings) next[k] = str(c.body.settings[k], 100).trim() || DEFAULTS[k];
      await sql`update workspaces set settings = ${sql.json(next)} where id = ${c.ws}`;
    }
    if ("name" in c.body) await sql`update workspaces set name = ${str(c.body.name, 100) || w.name} where id = ${c.ws}`;
    if ("budget" in c.body) await sql`update workspaces set monthly_budget_cents = ${Math.min(1_000_000, Math.max(0, Math.round(Number(c.body.budget) || 0)))} where id = ${c.ws}`;
    if ("falKey" in c.body) {
      const k = str(c.body.falKey, 300).trim();
      await sql`update workspaces set fal_key_enc = ${k ? encrypt(k) : null} where id = ${c.ws}`;
    }
    if ("key" in c.body) {
      const k = str(c.body.key, 300).trim();
      await sql`update workspaces set openrouter_key_enc = ${k ? encrypt(k) : null} where id = ${c.ws}`;
    }
    return {};
  }],
];

export const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/** Runs one of the routes above for a studio without a browser session. Used by the MCP server. */
export async function callRoute(ws: string, method: string, path: string, body: Row = {}): Promise<unknown> {
  const url = new URL(`http://internal/api/${path}`);
  const route = url.pathname.replace(/^\/api\//, "");
  for (const [m, re, fn] of routes) {
    if (m !== method) continue;
    const hit = re.exec(route);
    if (!hit) continue;
    const p = hit.slice(1);
    if (p.some((x) => !uuid(x))) throw new HttpError(404, "Not found. Check the id.");
    return fn({ req: new Request(url), url, me: { id: "", email: "", name: null, workspace_id: ws }, ws, p, body });
  }
  throw new HttpError(404, "Not found.");
}

const json = (data: unknown, status = 200) => Response.json(data ?? {}, { status });

async function serveAsset(req: Request, url: URL, id: string): Promise<Response> {
  const a = await getAsset(id);
  if (!a) return json({ error: "Not found." }, 404);
  if (!checkAssetSig(id, url.searchParams.get("exp"), url.searchParams.get("sig"))) {
    const me = await currentUser();
    if (!me || me.workspace_id !== a.workspace_id) return json({ error: "Not found." }, 404);
  }
  const file = assetPath(a);
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return json({ error: "This file is no longer stored." }, 404);
  }
  const headers: Record<string, string> = { "Content-Type": a.mime, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=31536000, immutable" };
  if (url.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${url.searchParams.get("download")!.replace(/[^\w.-]+/g, "-")}"`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { headers: { ...headers, "Content-Length": String(size) } });
}

/** The shared storyboard behind a secret link: the board as data, one of its pictures, or a new comment. Nothing else is reachable through it. */
async function sharedBoard(req: Request, token: string, rest: string[], body: Row): Promise<Response> {
  const [ep] = token.length >= 16 ? await sql`select e.id, e.workspace_id, e.drama_id, e.number, e.title, e.synopsis, d.title as drama from episodes e join dramas d on d.id = e.drama_id where e.share_token = ${token}` : [];
  if (!ep) return json({ error: "This link no longer works." }, 404);
  const shots = await sql`select s.id, s.idx, s.framing, s.seconds, s.picture, s.line, s.delivery, s.pos_x, s.pos_y, c.name as speaker,
      (select t.asset_id from takes t where t.shot_id = s.id and t.kind = 'image' and t.status = 'done' and t.asset_id is not null order by t.picked desc, t.created_at desc limit 1) as asset_id
    from shots s left join characters c on c.id = s.speaker_id where s.episode_id = ${ep.id} order by s.idx`;
  if (req.method === "POST" && rest[0] === "comments" && rest.length === 1) {
    const author = str(body.name, 60).trim(), text = str(body.body, 1000).trim();
    if (!author) return json({ error: "Add your name so the maker knows who is commenting." }, 400);
    if (!text) return json({ error: "Write a comment first." }, 400);
    const [n] = await sql`select count(*)::int as n from board_comments where episode_id = ${ep.id}`;
    if (n.n >= 300) return json({ error: "This board has reached its limit of 300 comments." }, 400);
    // A reply joins the thread of the comment it answers, and stays on that comment's shot.
    const [parent] = uuid(body.parent) ? await sql`select id, parent_id, shot_id from board_comments where id = ${body.parent} and episode_id = ${ep.id}` : [];
    if (body.parent && !parent) return json({ error: "That comment is gone. Reload the page." }, 400);
    const shot = shots.find((s) => s.idx === Number(body.shot));
    const [unseen] = await sql`select count(*)::int as n from board_comments where episode_id = ${ep.id} and not seen and not from_maker`;
    await sql`insert into board_comments (workspace_id, episode_id, shot_id, parent_id, author, body)
      values (${ep.workspace_id}, ${ep.id}, ${parent ? parent.shot_id : shot?.id ?? null}, ${parent ? parent.parent_id ?? parent.id : null}, ${author}, ${text})`;
    // A new reply reopens a thread the maker had marked done, so it is not missed.
    if (parent) await sql`update board_comments set done = false where id = ${parent.parent_id ?? parent.id}`;
    // One email for the first unread comment on a board, not one per comment. The rest wait on the Monitor.
    if (mailConfigured() && unseen.n === 0) {
      const to = await sql`select email from users where workspace_id = ${ep.workspace_id}`;
      const link = `${publicBase() || new URL(req.url).origin}/dramas/${ep.drama_id}/episodes/${ep.id}?comments`;
      const mail = `${author} commented on "${ep.title}" (${ep.drama}, episode ${ep.number}):\n\n${text}\n\nRead and reply: ${link}\n\nYou get one email for the first unread comment on a board. Later ones wait on your Monitor.`;
      for (const u of to) await sendMail(u.email, `New comment on ${ep.title}`, mail).catch((e) => console.error("comment mail failed", e));
    }
    return json({});
  }
  if (req.method !== "GET") return json({ error: "Not found." }, 404);
  if (rest[0] === "asset") {
    const assetId = rest[1];
    if (!assetId || !shots.some((s) => s.asset_id === assetId)) return json({ error: "Not found." }, 404);
    const a = await getAsset(assetId);
    if (!a) return json({ error: "Not found." }, 404);
    return new Response(Readable.toWeb(fs.createReadStream(assetPath(a))) as ReadableStream, { headers: { "Content-Type": a.mime, "Cache-Control": "private, max-age=3600" } });
  }
  if (rest.length) return json({ error: "Not found." }, 404);
  const notes = await sql`select n.body, n.pos_x, n.pos_y, s.idx from board_notes n left join shots s on s.id = n.after_shot_id where n.episode_id = ${ep.id} order by n.created_at`;
  const comments = await sql`select c.id, c.parent_id, c.from_maker, c.done, c.author, c.body, c.created_at, s.idx from board_comments c left join shots s on s.id = c.shot_id where c.episode_id = ${ep.id} order by c.created_at`;
  return json({ drama: ep.drama, number: ep.number, title: ep.title, synopsis: ep.synopsis,
    shots: shots.map((s) => ({ number: s.idx, framing: s.framing, seconds: s.seconds, picture: s.picture, line: s.line, delivery: s.delivery, speaker: s.speaker, x: s.pos_x, y: s.pos_y, image: s.asset_id ? `/api/share/${token}/asset/${s.asset_id}` : null })),
    notes: notes.map((n) => ({ after: n.idx ?? 0, body: n.body, x: n.pos_x, y: n.pos_y })),
    comments: comments.map((c) => ({ id: c.id, parent: c.parent_id, maker: c.from_maker, done: c.done, shot: c.idx ?? null, author: c.author, body: c.body, at: c.created_at })) });
}

export async function handle(req: Request, path: string[]): Promise<Response> {
  const url = new URL(req.url);
  const route = path.join("/");
  try {
    await migrate();
    startWorker();
    if (route === "health") return json({ ok: true });
    if (req.method === "GET" && path[0] === "assets" && path[1]) return serveAsset(req, url, path[1]);
    if (path[0] === "mcp") return handleMcp(req, path[1]);
    if (req.method === "GET" && route === "auth/config") return json({ mail: mailConfigured() });

    const isJson = (req.headers.get("content-type") || "").includes("application/json");
    const body: Row = isJson ? await req.json().catch(() => ({})) : {};
    if (req.method !== "GET") {
      // Browsers send Origin on cross-site posts; refuse any that is not this site.
      const origin = req.headers.get("origin");
      const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
      if (origin && host && new URL(origin).host !== host) return json({ error: "Cross-site request refused." }, 403);
    }
    if (path[0] === "share" && path[1]) return sharedBoard(req, path[1], path.slice(2), body);
    if (req.method === "POST" && route === "auth/signup") return json(await signup(str(body.email, 200), str(body.password, 200), str(body.name, 100), publicBase() || url.origin));
    if (req.method === "POST" && route === "auth/verify") return await verifySignup(str(body.email, 200), str(body.code, 12)), json({});
    if (req.method === "POST" && route === "auth/forgot") return await forgotPassword(str(body.email, 200)), json({});
    if (req.method === "POST" && route === "auth/reset") return await resetPassword(str(body.email, 200), str(body.code, 12), str(body.password, 200)), json({});
    if (req.method === "POST" && route === "auth/login") return await login(str(body.email, 200), str(body.password, 200)), json({});
    if (req.method === "POST" && route === "auth/logout") return await logout(), json({});

    const me = await currentUser();
    if (!me) return json({ error: "Sign in to continue." }, 401);
    for (const [method, re, fn] of routes) {
      if (method !== req.method) continue;
      const m = re.exec(route);
      if (!m) continue;
      const p = m.slice(1);
      if (p.some((x) => !uuid(x))) return json({ error: "Not found." }, 404);
      return json(await fn({ req, url, me, ws: me.workspace_id, p, body }));
    }
    return json({ error: "Not found." }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error("api error", route, e);
    return json({ error: "Something went wrong on our side. Try again." }, 500);
  }
}

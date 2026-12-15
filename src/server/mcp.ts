import { sql } from "./db";
import { HttpError } from "./auth";
import { callRoute, tokenHash } from "./api";
import { signedAssetUrl } from "./storage";

/**
 * A small MCP server over HTTP (JSON-RPC in, JSON out), so an assistant such as Claude or ChatGPT can run the studio.
 * It reuses the app's own routes, so every rule the app enforces (ownership, budget, keys) holds here too.
 * Access is by a studio access token, sent as a Bearer header or as the last part of the address.
 */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Tool = { name: string; description: string; inputSchema: Row; readOnly?: boolean; run: (ws: string, a: Row) => Promise<unknown> };

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const obj = (properties: Row, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const id = (what: string) => ({ type: "string", description: `The ${what}'s id, as returned by another tool.` });
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const link = (assetId: string | null) => (assetId ? signedAssetUrl(assetId) : null);

const ACTIONS = ["write", "script", "images", "videos", "voices", "lipsync", "redo", "music", "export"];
const ACTION_HELP =
  "write: the AI writer turns the episode brief into a shot list (replaces existing shots). script: the AI writer looks at the shots' pictures and fills in any empty script fields. images: pictures for approved shots. videos: animate approved shots that have a picture. " +
  "voices: record lines. lipsync: lip-sync close-ups that have a picture and a voice take. redo: remake every take that has a note. music: make the underscore. export: cut the picked takes into the final 9:16 video (free).";

/** Refuses to spend more than the person agreed to. The app's monthly budget still applies on top. */
function checkApproved(cents: number, approved: unknown) {
  const ok = Number(approved) || 0;
  if (cents > ok + 0.5)
    throw new HttpError(400, `This would cost about ${dollars(cents)}. Tell the person the cost, and once they agree call again with approved_cents set to ${Math.ceil(cents)}.`);
}

const TOOLS: Tool[] = [
  { name: "get_status", readOnly: true, description: "What the studio is doing now: running and queued jobs, failures that need attention, and this month's spend against the budget.", inputSchema: obj({}),
    run: async (ws) => {
      const m = (await callRoute(ws, "GET", "monitor")) as Row;
      return { running: m.active.filter((j: Row) => j.status === "running").map((j: Row) => ({ job: j.label, drama: j.drama, episode: j.number, progress: j.progress, detail: j.detail })),
        queued: m.active.filter((j: Row) => j.status === "queued").length, failed: m.failed.map((j: Row) => ({ job: j.label, drama: j.drama, episode: j.number, error: j.error })),
        spent_this_month: dollars(m.spent), in_progress: dollars(m.pending), monthly_budget: dollars(m.budget), setup: m.setup };
    } },
  { name: "list_dramas", readOnly: true, description: "List the studio's dramas with episode counts and the episode to continue.", inputSchema: obj({}),
    run: async (ws) => ((await callRoute(ws, "GET", "dramas")) as Row).dramas.map((d: Row) => ({ id: d.id, title: d.title, logline: d.logline, episodes: d.episodes, exported: d.exported, characters: d.characters, next_episode: d.next })) },
  { name: "get_drama", readOnly: true, description: "One drama in full: its look, cast (with voices and whether each has a character sheet), memory (places, props, rules) and episodes.", inputSchema: obj({ drama_id: id("drama") }, ["drama_id"]),
    run: async (ws, a) => {
      const d = (await callRoute(ws, "GET", `dramas/${a.drama_id}`)) as Row;
      return { id: d.drama.id, title: d.drama.title, logline: d.drama.logline, look: d.drama.look,
        cast: d.characters.map((c: Row) => ({ id: c.id, name: c.name, role: c.role, description: c.description, voice_notes: c.voice_notes, voice: c.voice, has_sheet: !!c.sheet_asset_id, sheet_url: link(c.sheet_asset_id) })),
        memory: d.memory.map((m: Row) => ({ id: m.id, kind: m.kind, name: m.name, description: m.description, has_picture: !!m.asset_id })),
        episodes: d.episodes.map((e: Row) => ({ id: e.id, number: e.number, title: e.title, synopsis: e.synopsis, shots: e.shots, approved: e.approved, exported: !!e.final_asset_id })) };
    } },
  { name: "create_drama", description: "Start a new drama. The look is added to every picture so the series looks like one series.", inputSchema: obj({ title: { type: "string" }, logline: { type: "string", description: "The story in one line." }, look: { type: "string", description: "Visual style, e.g. 'Photorealistic, cinematic, warm lamp light, 35mm grain'." } }, ["title"]),
    run: (ws, a) => callRoute(ws, "POST", "dramas", a) },
  { name: "add_character", description: "Add a recurring character to a drama's cast. Give a voice name from list_voices so lines can be recorded.", inputSchema: obj({ drama_id: id("drama"), name: { type: "string" }, role: { type: "string" }, description: { type: "string", description: "How they look: age, hair, clothes." }, voice_notes: { type: "string", description: "How they sound." }, voice: { type: "string", description: "A voice name from list_voices." } }, ["drama_id", "name"]),
    run: async (ws, a) => {
      const r = (await callRoute(ws, "POST", `dramas/${a.drama_id}/characters`, a)) as Row;
      if (a.voice) await callRoute(ws, "PATCH", `characters/${r.id}`, { voice: a.voice });
      return r;
    } },
  { name: "list_voices", readOnly: true, description: "The voice names that can be given to a character.", inputSchema: obj({}),
    run: async (ws) => ((await callRoute(ws, "GET", "settings")) as Row).voices },
  { name: "add_memory", description: "Save a place, a prop or a rule to a drama's memory so every episode reuses it.", inputSchema: obj({ drama_id: id("drama"), kind: { type: "string", enum: ["place", "prop", "rule"] }, name: { type: "string" }, description: { type: "string" } }, ["drama_id", "kind", "name"]),
    run: (ws, a) => callRoute(ws, "POST", `dramas/${a.drama_id}/memory`, a) },
  { name: "make_reference_picture", description: "Make a character's sheet or a place or prop's reference picture, which later pictures use to stay consistent. Costs about $0.07; pass approved_cents: 7 once the person agrees.",
    inputSchema: obj({ kind: { type: "string", enum: ["character", "memory"] }, id: id("character or memory item"), approved_cents: { type: "number", description: "The cost in cents the person agreed to." } }, ["kind", "id"]),
    run: async (ws, a) => { checkApproved(7, a.approved_cents); await callRoute(ws, "POST", a.kind === "character" ? `characters/${a.id}/sheet` : `memory/${a.id}/image`); return { queued: true, note: "Check get_drama in about half a minute." }; } },
  { name: "create_episode", description: "Add an episode to a drama with a brief for the writer. Then call run with action 'write' to get its shot list.", inputSchema: obj({ drama_id: id("drama"), brief: { type: "string", description: "E.g. '75 seconds, two people, one room and one surprise.'" }, target_seconds: { type: "number" }, title: { type: "string" } }, ["drama_id", "brief"]),
    run: (ws, a) => callRoute(ws, "POST", `dramas/${a.drama_id}/episodes`, a) },
  { name: "get_episode", readOnly: true, description: "One episode in full: its shots with their plans, every take with its status, pick, note and a link, running jobs, and links to the music and the exported video.", inputSchema: obj({ episode_id: id("episode") }, ["episode_id"]),
    run: async (ws, a) => {
      const e = (await callRoute(ws, "GET", `episodes/${a.episode_id}`)) as Row;
      const name = (cid: string) => e.characters.find((c: Row) => c.id === cid)?.name ?? null;
      return { id: e.episode.id, number: e.episode.number, title: e.episode.title, brief: e.episode.brief, synopsis: e.episode.synopsis, video_model: e.videoModel,
        exported_video_url: link(e.episode.final_asset_id), music_url: link(e.episode.music_asset_id), running: e.jobs.map((j: Row) => ({ job: j.label, status: j.status, detail: j.detail })), last_error: e.lastError,
        shots: e.shots.map((s: Row) => ({ id: s.id, number: s.idx, approved: s.approved, framing: s.framing, seconds: s.seconds, picture: s.picture, motion: s.motion, speaker: name(s.speaker_id), line: s.line, delivery: s.delivery,
          characters: (s.character_ids as string[]).map(name),
          takes: e.takes.filter((t: Row) => t.shot_id === s.id).map((t: Row) => ({ id: t.id, kind: t.kind, status: t.status, picked: t.picked, note: t.note, direction: t.direction, error: t.error, url: link(t.asset_id) })) })) };
    } },
  { name: "update_shot", description: "Change a shot's plan or approve it. Only the fields given are changed.", inputSchema: obj({ shot_id: id("shot"), approved: { type: "boolean" }, framing: { type: "string", enum: ["wide", "medium", "close-up", "insert"] }, seconds: { type: "number" }, picture: { type: "string" }, motion: { type: "string" }, line: { type: "string" }, delivery: { type: "string" } }, ["shot_id"]),
    run: async (ws, a) => { const { shot_id, ...rest } = a; await callRoute(ws, "PATCH", `shots/${shot_id}`, rest); return { updated: true }; } },
  { name: "approve_all_shots", description: "Approve every shot of an episode, so the making steps apply to all of them.", inputSchema: obj({ episode_id: id("episode") }, ["episode_id"]),
    run: async (ws, a) => { await callRoute(ws, "POST", `episodes/${a.episode_id}/approve-all`); return { approved: true }; } },
  { name: "estimate_run", readOnly: true, description: `Work out what a run would make and cost, without starting it. Always call this before run and tell the person the cost. Actions: ${ACTION_HELP}`,
    inputSchema: obj({ episode_id: id("episode"), action: { type: "string", enum: ACTIONS }, shot_ids: { type: "array", items: { type: "string" }, description: "Limit the run to these shots. Without it, the run covers approved shots that still need this step." }, takes: { type: "number", description: "Takes per shot for images and videos, 1 to 4." }, moods: { type: "array", items: { type: "string" }, description: "For voices: one take per mood." } }, ["episode_id", "action"]),
    run: async (ws, a) => {
      const { episode_id, ...body } = a; if (body.shot_ids) body.shotIds = body.shot_ids;
      const r = (await callRoute(ws, "GET", `episodes/${episode_id}/run?dry=${encodeURIComponent(JSON.stringify(body))}`)) as Row;
      return { jobs: r.count, estimated_cost: dollars(r.cents), estimated_cents: Math.ceil(r.cents), skipped: r.skipped };
    } },
  { name: "run", description: `Queue a run for an episode. It spends the studio's money, so it only starts when approved_cents covers the estimate from estimate_run, and the studio's monthly budget still applies. Jobs run in the background; use get_episode or get_status to follow them. Actions: ${ACTION_HELP}`,
    inputSchema: obj({ episode_id: id("episode"), action: { type: "string", enum: ACTIONS }, shot_ids: { type: "array", items: { type: "string" } }, takes: { type: "number" }, moods: { type: "array", items: { type: "string" } }, approved_cents: { type: "number", description: "The cost in cents the person agreed to, from estimate_run." } }, ["episode_id", "action"]),
    run: async (ws, a) => {
      const { episode_id, approved_cents, ...body } = a; if (body.shot_ids) body.shotIds = body.shot_ids;
      const dry = (await callRoute(ws, "GET", `episodes/${episode_id}/run?dry=${encodeURIComponent(JSON.stringify(body))}`)) as Row;
      if (!dry.count) return { queued: 0, skipped: dry.skipped, note: "Nothing to do." };
      checkApproved(dry.cents, approved_cents);
      const r = (await callRoute(ws, "POST", `episodes/${episode_id}/run`, body)) as Row;
      return { queued: r.count, estimated_cost: dollars(r.cents), skipped: r.skipped };
    } },
  { name: "update_take", description: "Pick a take as the one to use, or leave a note on it so a 'redo' run remakes it with that direction.", inputSchema: obj({ take_id: id("take"), picked: { type: "boolean", description: "true makes this the picked take of its kind for the shot." }, note: { type: "string" } }, ["take_id"]),
    run: async (ws, a) => { const { take_id, ...rest } = a; await callRoute(ws, "PATCH", `takes/${take_id}`, rest); return { updated: true }; } },
];

const rpc = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function answer(ws: string, msg: Row): Promise<Row | null> {
  if (msg.id === undefined) return null; // a notification needs no reply
  switch (msg.method) {
    case "initialize":
      return rpc(msg.id, {
        protocolVersion: VERSIONS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "short-drama-factory", title: "Short Drama Factory", version: "1.0.0" },
        instructions:
          "This server runs a studio for vertical AI short dramas. Usual order: create_drama, add_character and add_memory, make_reference_picture for each character, create_episode, run 'write', review and approve shots, then run 'images', 'videos', 'voices', 'lipsync', 'music' and 'export'. " +
          "Every paid step needs the person's agreement first: call estimate_run, tell them the cost, then call run with approved_cents. The person keeps the decisions that need taste: which shots to approve and which takes to pick.",
      });
    case "ping":
      return rpc(msg.id, {});
    case "tools/list":
      return rpc(msg.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !!t.readOnly, openWorldHint: false } })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
      try {
        const out = await tool.run(ws, msg.params?.arguments ?? {});
        return rpc(msg.id, { content: [{ type: "text", text: JSON.stringify(out ?? {}, null, 1) }] });
      } catch (e) {
        if (!(e instanceof HttpError)) console.error("mcp tool failed", tool.name, e);
        return rpc(msg.id, { content: [{ type: "text", text: e instanceof HttpError ? e.message : "Something went wrong on the studio's side. Try again." }], isError: true });
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, pathToken?: string): Promise<Response> {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") || "")?.[1];
  const token = bearer || pathToken || "";
  const [row] = token ? await sql`update api_tokens set last_used_at = now() where token_hash = ${tokenHash(token)} returning workspace_id` : [];
  if (!row) return Response.json(rpcError(null, -32001, "Missing or unknown access token. Create one in the studio's Settings, under Connect."), { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, "The request body is not JSON."), { status: 400 });
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => answer(row.workspace_id, m)))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const out = await answer(row.workspace_id, body as Row);
  return out ? Response.json(out) : new Response(null, { status: 202 });
}

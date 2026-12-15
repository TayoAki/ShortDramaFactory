"use client";
import Link from "next/link";
import { use, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, asset, money, refresh, useApi } from "@/lib/client";
import { AutoText, Bar, Button, Chip, ErrorNote, Field, Modal, Select, cx, useAction } from "@/components/ui";
import { Storyboard } from "@/components/storyboard";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ask = { title: string; body: Row; note?: string };

const KINDS: [string, string][] = [["image", "Pictures"], ["video", "Videos"], ["voice", "Voice"], ["lipsync", "Lip-sync"]];
const FRAMINGS = ["wide", "medium", "close-up", "insert"];
const NOUN: Record<string, [string, string]> = { image: ["picture", "pictures"], video: ["video", "videos"], voice: ["voice take", "voice takes"], lipsync: ["lip-sync", "lip-syncs"] };
const count = (n: number, kind: string) => `${n} ${NOUN[kind][n === 1 ? 0 : 1]}`;

export default function EpisodePage({ params }: { params: Promise<{ id: string; eid: string }> }) {
  const { id, eid } = use(params);
  const key = `episodes/${eid}`;
  const { data, mutate, error } = useApi(key, 2500);
  const { data: settings } = useApi("settings");
  const [sel, setSel] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [view, setView] = useState<"Storyboard" | "Takes">("Storyboard");
  const a = useAction();
  const router = useRouter();

  const byShot = useMemo(() => {
    const m: Record<string, Row[]> = {};
    for (const t of data?.takes ?? []) (m[t.shot_id] ??= []).push(t);
    return m;
  }, [data?.takes]);

  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <p className="text-sm text-dim">Loading…</p>;
  const ep = data.episode;
  const shots: Row[] = data.shots;
  const shot = shots.find((s) => s.id === sel) ?? shots[0];
  const writing = data.jobs.some((j: Row) => j.type === "write_episode");
  const scripting = data.jobs.some((j: Row) => j.type === "write_from_pictures");
  const exporting = data.jobs.find((j: Row) => j.type === "episode_export");
  const scoring = data.jobs.some((j: Row) => j.type === "episode_music");
  const approved = shots.filter((s) => s.approved).length;
  const noted = (data.takes as Row[]).filter((t) => t.note && t.status === "done").length;
  const total = shots.reduce((n, s) => n + s.seconds, 0);
  // What each stage has covered: a stage counts the approved shots it applies to and how many of them have a finished take.
  const has = (s: Row, kind: string) => (byShot[s.id] ?? []).some((t) => t.kind === kind && t.status === "done");
  const ok = shots.filter((s) => s.approved);
  const spoken = ok.filter((s) => s.line);
  const closeups = spoken.filter((s) => /close/i.test(s.framing));
  const making = (kind: string) => data.jobs.some((j: Row) => j.type === `shot_${kind}`);
  const tally = (kind: string, list: Row[], none = "No approved shots") => {
    const n = list.filter((s) => has(s, kind)).length;
    return { done: list.length > 0 && n === list.length, skip: ok.length > 0 && list.length === 0, status: list.length ? `${n} of ${list.length} shots` : none };
  };
  const patch = (path: string, body: Row) => a.run(async () => { await api(path, { method: "PATCH", body }); await mutate(); });
  const run = (title: string, body: Row, note?: string) => setAsk({ title, body, note });

  const makingPanel = (
    <>
      <div data-region="making" className="mt-5 grid gap-3 rounded-xl border border-line bg-panel p-4">
        <h2 className="text-sm font-semibold">Make the episode</h2>
        <Field label="Brief for the writer">
          <AutoText rows={2} value={ep.brief} onSave={(v) => patch(key, { brief: v })} placeholder="75 seconds, two people, one room and one surprise." />
        </Field>
        <Stages
          stages={[
            { key: "write", label: writing ? "Writing" : shots.length ? "Rewrite with AI" : "Write with AI", busy: writing, done: shots.length > 0, status: shots.length ? `${shots.length} shots, ${approved} approved` : "No shots yet",
              run: () => run(shots.length ? "Rewrite the episode" : "Write the episode", { action: "write" }, shots.length ? "This replaces the current shot list and deletes its takes." : undefined) },
            { key: "images", label: "Pictures", busy: making("image"), ...tally("image", ok), blocked: !shots.length ? "Write the episode first" : !approved ? "Approve shots first" : "",
              about: "Two versions for every approved shot that has no picture yet.",
              run: () => run("Make pictures", { action: "images", takes: 2 }, "Two versions for every approved shot that has no picture yet.") },
            { key: "videos", label: "Videos", busy: making("video"), ...tally("video", ok), blocked: !approved ? "Approve shots first" : !ok.some((s) => has(s, "image")) ? "Needs pictures" : "",
              about: "Two takes for every approved shot that has a picture and no video yet. Leave it running and pick takes when it is done.",
              run: () => run("Queue videos", { action: "videos", takes: 2 }, "Two takes for every approved shot that has a picture and no video yet. Leave it running and pick takes when it is done.") },
            { key: "voices", label: "Voices", busy: making("voice"), ...tally("voice", spoken, "No lines to record"), blocked: !approved ? "Approve shots first" : "",
              about: "One take for every approved shot with a line and no voice yet.",
              run: () => run("Record voices", { action: "voices" }, "One take for every approved shot with a line and no voice yet.") },
            { key: "lipsync", label: "Lip-sync", busy: making("lipsync"), ...tally("lipsync", closeups, "No close-ups with a line"), blocked: !approved ? "Approve shots first" : closeups.length && !closeups.some((s) => has(s, "voice")) ? "Needs voices" : "",
              about: "Every approved close-up that has a line, a picture and a voice take.",
              run: () => run("Lip-sync the close-ups", { action: "lipsync" }, "Every approved close-up that has a line, a picture and a voice take.") },
            { key: "music", label: ep.music_asset_id ? "Remake music" : "Music", busy: scoring, done: !!ep.music_asset_id, status: ep.music_asset_id ? "Made" : "Not made yet",
              run: () => run("Make the music", { action: "music" }) },
            { key: "export", label: exporting ? "Exporting" : "Export", busy: !!exporting, done: !!ep.final_asset_id, status: ep.final_asset_id ? "Exported" : "Not exported yet", blocked: !shots.length ? "Write the episode first" : "",
              about: "Cuts the picked takes together at 1080 × 1920 with captions and music. Shots without a video use their picture.",
              run: () => run("Export the episode", { action: "export" }, "Cuts the picked takes together at 1080 × 1920 with captions and music. Shots without a video use their picture.") },
          ]}
        >
          <Button disabled={!noted} onClick={() => run("Redo takes with a note", { action: "redo" }, "Each noted take is made again with your note as direction.")}>Redo noted{noted ? ` (${noted})` : ""}</Button>
          <Button kind="ghost" onClick={async () => { if (confirm("Delete this episode and all its takes?")) { await api(key, { method: "DELETE" }); router.push(`/dramas/${id}`); } }}>Delete episode</Button>
        </Stages>
        {exporting && <Bar value={exporting.progress} />}
        {data.lastError && <ErrorNote>{data.lastError.label} failed: {data.lastError.error}</ErrorNote>}
        <ErrorNote>{a.error}</ErrorNote>
      </div>

      {(ep.final_asset_id || ep.music_asset_id) && (
        <div className="mt-4 flex flex-wrap items-center gap-5 rounded-xl border border-line bg-panel p-4">
          {ep.final_asset_id && (
            <>
              <video key={ep.final_asset_id} src={asset(ep.final_asset_id)} controls playsInline className="h-64 rounded-lg bg-black" />
              <div>
                <Chip tone="good">Exported</Chip>
                <p className="mt-2 max-w-xs text-sm text-dim">The finished cut. Change a pick or a note, then export again to replace it.</p>
                <a href={`${asset(ep.final_asset_id)}?download=${encodeURIComponent(`${data.drama.title}-ep${ep.number}.mp4`)}`} className="mt-3 inline-flex h-9 items-center rounded-md border border-line bg-raised px-3.5 text-sm font-medium hover:border-dim">Download MP4</a>
              </div>
            </>
          )}
          {ep.music_asset_id && (
            <div className="min-w-64 flex-1">
              <div className="mb-1 text-xs text-dim">Music</div>
              <audio key={ep.music_asset_id} src={asset(ep.music_asset_id)} controls className="h-9 w-full" />
              <AutoText value={ep.music_prompt} onSave={(v) => patch(key, { music_prompt: v })} placeholder="Describe the music" className="mt-2" />
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="mx-auto max-w-[1400px]">
      <Link href={`/dramas/${id}`} className="text-sm text-dim hover:text-ink">← {data.drama.title}</Link>
      <header className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <div className="font-mono text-xs text-dim">EPISODE {String(ep.number).padStart(2, "0")} · {shots.length} shots · {total}s planned</div>
          <AutoText value={ep.title} onSave={(v) => patch(key, { title: v })} className="!border-transparent !bg-transparent !px-0 !text-2xl font-semibold tracking-tight hover:!border-line focus:!px-3" />
          {ep.synopsis && <p className="max-w-2xl text-sm text-dim">{ep.synopsis}</p>}
        </div>
        <div className="w-full sm:w-80">
          <Field label="Moving shots run on">
            <Select value={ep.video_model ?? ""} onChange={(e) => patch(key, { video_model: e.target.value })}>
              <option value="">Studio default ({settings?.settings.video_model ?? "…"})</option>
              {(settings?.videoModels ?? []).map((m: Row) => <option key={m.id} value={m.id}>{m.name} · ~{money(m.cents)}/s</option>)}
            </Select>
          </Field>
        </div>
      </header>

      <div role="tablist" data-region="views" className="mt-6 flex items-center gap-1 border-b border-line">
        {(["Storyboard", "Takes"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cx("-mb-px border-b-2 px-4 py-2.5 text-sm font-medium", view === v ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
            {v}
          </button>
        ))}
        {writing && <span className="ml-auto text-sm text-dim">Writing the shot list…</span>}
      </div>

      {view === "Storyboard" || shots.length === 0 ? (
        <div className="mt-5">
          <Storyboard episode={eid} shots={shots} takes={byShot} characters={data.characters} mutate={mutate} patch={patch} onOpen={(sid) => { setSel(sid); setView("Takes"); }}
            templates={data.templates} shared={!!ep.share_token} notes={data.notes ?? []} comments={data.comments ?? []} library={!!data.library}
            scripting={scripting} onScript={() => run("Write script from pictures", { action: "script" }, "The writer looks at each shot's picture, in order, and fills in what is still empty: what happens, the line, who speaks and how. Text you already wrote stays.")} />
          {makingPanel}
        </div>
      ) : (
        <>
        {makingPanel}
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <section>
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-semibold">Shot list</h2>
              <span className="text-xs text-dim">{approved} of {shots.length} approved</span>
              <Button small kind="ghost" className="ml-auto" onClick={() => a.run(async () => { await api(`${key}/approve-all`, { method: "POST" }); await mutate(); })}>Approve all</Button>
              <Button small onClick={() => a.run(async () => { const r = await api<{ id: string }>(`${key}/shots`, { method: "POST" }); await mutate(); setSel(r.id); })}>Add shot</Button>
            </div>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
              {shots.map((s) => <ShotRow key={s.id} s={s} takes={byShot[s.id] ?? []} characters={data.characters} active={shot?.id === s.id} onClick={() => setSel(s.id)} />)}
            </ul>
          </section>
          {shot && <ShotPlan key={shot.id} shot={shot} shots={shots} onSelect={setSel} takes={byShot[shot.id] ?? []} data={data} patch={patch} mutate={mutate} run={run} busy={(k) => data.jobs.some((j: Row) => j.shot_id === shot.id && j.type === `shot_${k}`)} />}
        </div>
        </>
      )}

      {ask && <SpendDialog episode={eid} ask={ask} onClose={() => setAsk(null)} onDone={() => mutate()} />}
    </div>
  );
}

type Stage = { key: string; label: string; status: string; done: boolean; skip?: boolean; busy?: boolean; blocked?: string; about?: string; run: () => void };

/** The episode's steps in the order they are done. The first unfinished step leads; a step that cannot run yet says what it waits for. */
function Stages({ stages, children }: { stages: Stage[]; children: React.ReactNode }) {
  const next = stages.find((s) => !s.done && !s.skip);
  return (
    <div data-region="stages">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {stages.map((s, i) => {
          const lead = s === next && !s.blocked;
          return (
            <li key={s.key}>
              <button
                onClick={s.run}
                disabled={!!s.blocked || s.busy}
                aria-current={lead ? "step" : undefined}
                className={cx(
                  "flex h-full w-full flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed",
                  lead ? "border-accent bg-accent/10" : "border-line bg-raised enabled:hover:border-dim",
                  s.blocked && "opacity-60",
                )}
              >
                <span className="flex items-center gap-2">
                  {s.done ? (
                    <span aria-label="Done" className="grid size-5 shrink-0 place-items-center rounded-full bg-good/15 text-xs text-good">✓</span>
                  ) : (
                    <span aria-hidden className={cx("grid size-5 shrink-0 place-items-center rounded-full border font-mono text-[11px]", lead ? "border-accent bg-accent text-accent-ink" : "border-line text-dim")}>{i + 1}</span>
                  )}
                  <span className="truncate text-sm font-medium">{s.label}</span>
                </span>
                <span className={cx("text-xs", s.busy ? "text-accent" : "text-dim")}>{s.busy ? "Making…" : s.blocked || s.status}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-64 text-sm text-dim">
          {next ? <><span className="font-medium text-ink">Next: {next.label}.</span> {next.blocked ? `${next.blocked}.` : next.about}</> : "Every step is done. Change a pick or a note and export again."}
        </p>
        {children}
      </div>
    </div>
  );
}

function ShotRow({ s, takes, characters, active, onClick }: { s: Row; takes: Row[]; characters: Row[]; active: boolean; onClick: () => void }) {
  const done = (k: string) => takes.filter((t) => t.kind === k && t.status === "done");
  const live = takes.some((t) => t.status === "queued" || t.status === "running");
  const failed = takes.some((t) => t.status === "failed");
  const still = done("image").find((t) => t.picked) ?? done("image")[0];
  const speaker = characters.find((c) => c.id === s.speaker_id);
  return (
    <li>
      <button onClick={onClick} aria-current={active} className={cx("flex w-full items-center gap-3 px-3 py-2.5 text-left", active ? "bg-raised" : "hover:bg-raised/60")}>
        <span className="w-6 font-mono text-xs text-dim">{String(s.idx).padStart(2, "0")}</span>
        <span className={cx("h-16 w-9 shrink-0 overflow-hidden rounded bg-bg", live && !still && "working")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {still && <img src={asset(still.asset_id)} alt="" loading="lazy" className="size-full object-cover" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{s.picture || <span className="text-dim">Empty shot</span>}</span>
          <span className="block truncate text-xs text-dim">{s.line ? `${speaker?.name ?? "Someone"}: “${s.line}”` : `${s.framing || "shot"} · no line`}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1">
            <span className="font-mono text-[11px] text-dim">{s.seconds}s</span>
            {KINDS.map(([k]) => done(k).length > 0 && <Chip key={k}>{count(done(k).length, k)}</Chip>)}
            {live && <Chip tone="accent">Making</Chip>}
            {failed && <Chip tone="bad">Failed</Chip>}
          </span>
        </span>
        {s.approved ? <Chip tone="good">Approved</Chip> : <Chip>Draft</Chip>}
      </button>
    </li>
  );
}

function ShotPlan({ shot, shots, onSelect, takes, data, patch, mutate, run, busy }: { shot: Row; shots: Row[]; onSelect: (id: string) => void; takes: Row[]; data: Row; patch: (path: string, body: Row) => Promise<boolean>; mutate: () => Promise<unknown>; run: (title: string, body: Row, note?: string) => void; busy: (k: string) => boolean }) {
  const p = (body: Row) => patch(`shots/${shot.id}`, body);
  const [moods, setMoods] = useState("");
  // An approved shot opens on its pictures; a draft opens on the plan, which is what still needs work.
  const [tab, setTab] = useState<string>(shot.approved ? "image" : "plan");
  const ids: string[] = shot.character_ids;
  const one = { shotIds: [shot.id] };
  const at = shots.findIndex((s) => s.id === shot.id);
  const shown = KINDS.filter(([kind]) => !((kind === "voice" || kind === "lipsync") && !shot.line && !takes.some((t) => t.kind === kind)));
  const list = takes.filter((t) => t.kind === tab);
  const finished = (kind: string) => takes.filter((t) => t.kind === kind && t.status === "done").length;
  return (
    <section data-region="shot" className="min-w-0 rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
        <h2 className="whitespace-nowrap text-sm font-semibold">Shot {shot.idx} plan</h2>
        <div data-region="shot-nav" className="flex items-center gap-1">
          <Button small kind="ghost" aria-label="Previous shot" disabled={at <= 0} onClick={() => onSelect(shots[at - 1].id)}>‹</Button>
          <span className="whitespace-nowrap font-mono text-xs text-dim">{at + 1} / {shots.length}</span>
          <Button small kind="ghost" aria-label="Next shot" disabled={at >= shots.length - 1} onClick={() => onSelect(shots[at + 1].id)}>›</Button>
        </div>
        <Button small kind="danger" className="ml-auto" onClick={async () => { if (confirm(`Delete shot ${shot.idx} and its takes?`)) { await api(`shots/${shot.id}`, { method: "DELETE" }); await mutate(); } }}>Delete</Button>
        <Button small kind={shot.approved ? "plain" : "primary"} onClick={() => p({ approved: !shot.approved })}>{shot.approved ? "Approved ✓" : "Approve"}</Button>
      </div>
      <div role="tablist" data-region="shot-tabs" className="mt-2 flex gap-1 overflow-x-auto border-b border-line px-2">
        {shown.map(([kind, label]) => (
          <button key={kind} role="tab" aria-selected={tab === kind} onClick={() => setTab(kind)} className={cx("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium", tab === kind ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
            {label} <span className="ml-1 text-xs text-dim">{finished(kind)}</span>
          </button>
        ))}
        <button role="tab" aria-selected={tab === "plan"} onClick={() => setTab("plan")} className={cx("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium", tab === "plan" ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>Plan</button>
      </div>
      <div role="tabpanel" className="p-4">
        {tab === "plan" ? (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Framing">
                <Select value={shot.framing} onChange={(e) => p({ framing: e.target.value })}>
                  {!FRAMINGS.includes(shot.framing) && <option value={shot.framing}>{shot.framing || "Choose…"}</option>}
                  {FRAMINGS.map((f) => <option key={f}>{f}</option>)}
                </Select>
              </Field>
              <Field label="Seconds">
                <Select value={shot.seconds} onChange={(e) => p({ seconds: Number(e.target.value) })}>
                  {Array.from({ length: 14 }, (_, i) => i + 2).map((n) => <option key={n}>{n}</option>)}
                </Select>
              </Field>
              <Field label="Place, from Memory">
                <Select value={shot.place_id ?? ""} onChange={(e) => p({ place_id: e.target.value || null })}>
                  <option value="">None</option>
                  {data.places.map((m: Row) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </Field>
            </div>
            {data.characters.length > 0 && (
              <div>
                <span className="mb-1 block text-xs font-medium text-dim">Who is in the shot</span>
                <div className="flex flex-wrap gap-1.5">
                  {data.characters.map((c: Row) => {
                    const on = ids.includes(c.id);
                    return (
                      <button key={c.id} aria-pressed={on} onClick={() => p({ character_ids: on ? ids.filter((x) => x !== c.id) : [...ids, c.id] })} className={cx("rounded-full border px-3 py-1 text-xs font-medium", on ? "border-accent bg-accent/15 text-accent" : "border-line text-dim hover:text-ink")}>
                        {c.name}{on && !c.sheet_asset_id ? " · no sheet" : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <Field label="The picture"><AutoText rows={3} value={shot.picture} onSave={(v) => p({ picture: v })} placeholder="Who is where in the frame, pose, expression, light." /></Field>
            <Field label="What moves"><AutoText rows={2} value={shot.motion} onSave={(v) => p({ motion: v })} placeholder="She slides the key across the counter. Slow push in." /></Field>
            <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
              <Field label="Who speaks">
                <Select value={shot.speaker_id ?? ""} onChange={(e) => p({ speaker_id: e.target.value || null })}>
                  <option value="">No one</option>
                  {data.characters.map((c: Row) => <option key={c.id} value={c.id}>{c.name}{c.voice ? "" : " (no voice)"}</option>)}
                </Select>
              </Field>
              <Field label="The line"><AutoText value={shot.line} onSave={(v) => p({ line: v })} placeholder="The keys are yours." /></Field>
            </div>
            <Field label="How to say it"><AutoText value={shot.delivery} onSave={(v) => p({ delivery: v })} placeholder="Polite, holding back tears" /></Field>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-dim">{finished(tab) === 1 ? "1 take" : `${finished(tab)} takes`}</span>
              <div className="ml-auto flex items-center gap-2">
                {tab === "voice" && <input value={moods} onChange={(e) => setMoods(e.target.value)} placeholder="Moods, comma separated" aria-label="Moods for new voice takes" className="h-7 w-48 rounded-md border border-line bg-bg px-2 text-xs focus:border-accent focus:outline-none" />}
                {tab === "image" && <Button small busy={busy(tab)} onClick={() => run(`Pictures for shot ${shot.idx}`, { action: "images", takes: 2, ...one })}>Make 2</Button>}
                {tab === "video" && <Button small busy={busy(tab)} onClick={() => run(`Animate shot ${shot.idx}`, { action: "videos", takes: 2, ...one })}>Animate twice</Button>}
                {tab === "voice" && <Button small busy={busy(tab)} onClick={() => run(`Voice for shot ${shot.idx}`, { action: "voices", moods: moods.split(",").map((m) => m.trim()).filter(Boolean), ...one })}>Record</Button>}
                {tab === "lipsync" && <Button small busy={busy(tab)} onClick={() => run(`Lip-sync shot ${shot.idx}`, { action: "lipsync", ...one })}>Lip-sync</Button>}
              </div>
            </div>
            {list.length === 0 ? (
              <p className="text-sm text-dim">{tab === "image" ? "No pictures yet. Start here: a picture is quick to fix and a video is not." : tab === "video" ? "No videos yet. They start from the picked picture." : tab === "voice" ? "No voice takes yet. Add moods to hear the line more than one way." : "No lip-sync yet. It needs a picture and a voice take."}</p>
            ) : (
              <div className={cx("grid gap-3", tab === "voice" ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3")}>
                {list.map((t) => <Take key={t.id} t={t} mutate={mutate} />)}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Take({ t, mutate }: { t: Row; mutate: () => Promise<unknown> }) {
  const a = useAction();
  const act = (fn: () => Promise<unknown>) => a.run(async () => { await fn(); await mutate(); });
  const visual = t.kind !== "voice";
  const remove = () => act(() => api(`takes/${t.id}`, { method: "DELETE" }));
  if (t.status !== "done") {
    return (
      <div className={cx("flex flex-col justify-between rounded-lg border border-line p-3 text-xs", visual && t.status !== "failed" && "aspect-[9/16]", t.status === "failed" ? "gap-3" : "working")}>
        <span className={t.status === "failed" ? "text-bad" : "text-dim"}>{t.status === "failed" ? t.error || "Failed" : t.status === "running" ? "Making…" : "Waiting in line"}</span>
        <button className="self-start text-dim hover:text-ink" onClick={remove}>{t.status === "failed" ? "Dismiss" : "Cancel"}</button>
      </div>
    );
  }
  return (
    <div className={cx("rounded-lg border p-1.5", t.picked ? "border-accent" : "border-line")}>
      {t.kind === "image" && (
        <a href={asset(t.asset_id)} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={asset(t.asset_id)} alt="Picture take" loading="lazy" className="aspect-[9/16] w-full rounded object-cover" />
        </a>
      )}
      {(t.kind === "video" || t.kind === "lipsync") && <video src={asset(t.asset_id)} controls playsInline preload="metadata" className="aspect-[9/16] w-full rounded bg-black object-cover" />}
      {t.kind === "voice" && <audio src={asset(t.asset_id)} controls className="h-9 w-full" />}
      <div className="mt-1.5 flex items-center gap-1.5">
        <Button small kind={t.picked ? "primary" : "plain"} onClick={() => !t.picked && act(() => api(`takes/${t.id}`, { method: "PATCH", body: { picked: true } }))}>{t.picked ? "Picked" : "Pick"}</Button>
        <span className="font-mono text-[11px] text-dim">{t.cost_cents ? money(t.cost_cents) : ""}</span>
        <button aria-label="Delete take" className="ml-auto px-1 text-xs text-dim hover:text-bad" onClick={remove}>Delete</button>
      </div>
      {t.direction && <p className="mt-1.5 px-1 text-xs text-dim">Direction: {t.direction}</p>}
      <AutoText value={t.note} onSave={(v) => act(() => api(`takes/${t.id}`, { method: "PATCH", body: { note: v } }))} placeholder="Note for a redo" className="mt-1.5 !py-1 !text-xs" />
      {a.error && <p className="mt-1 text-xs text-bad">{a.error}</p>}
    </div>
  );
}

/** Shows what a run will make and what it will cost before anything is queued. */
function SpendDialog({ episode, ask, onClose, onDone }: { episode: string; ask: Ask; onClose: () => void; onDone: () => void }) {
  const { data, error } = useApi<{ count: number; cents: number; skipped: string[] }>(`episodes/${episode}/run?dry=${encodeURIComponent(JSON.stringify(ask.body))}`);
  const a = useAction();
  const go = () => a.run(async () => { await api(`episodes/${episode}/run`, { body: ask.body }); await refresh("me"); onDone(); onClose(); });
  return (
    <Modal title={ask.title} onClose={onClose}>
      {ask.note && <p className="mb-4 text-sm text-dim">{ask.note}</p>}
      {error ? <ErrorNote>{error.message}</ErrorNote> : !data ? <p className="text-sm text-dim">Working out the cost…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-line p-3"><div className="text-xs text-dim">Jobs</div><div className="font-mono text-xl">{data.count}</div></div>
            <div className="rounded-lg border border-line p-3"><div className="text-xs text-dim">Estimated cost</div><div className="font-mono text-xl">{data.cents ? `~${money(data.cents)}` : "Free"}</div></div>
          </div>
          {data.skipped.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-dim">
              {data.skipped.slice(0, 6).map((s) => <li key={s}>Skipped: {s}</li>)}
              {data.skipped.length > 6 && <li>and {data.skipped.length - 6} more</li>}
            </ul>
          )}
          {data.count === 0 && data.skipped.length === 0 && <p className="mt-3 text-sm text-dim">Nothing to do: every approved shot already has this.</p>}
        </>
      )}
      <div className="mt-4"><ErrorNote>{a.error}</ErrorNote></div>
      <div className="mt-5 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={a.busy} disabled={!data || data.count === 0} onClick={go}>{data?.cents ? `Run for ~${money(data.cents)}` : "Run"}</Button>
      </div>
    </Modal>
  );
}

"use client";
import Link from "next/link";
import { use, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, asset, useApi } from "@/lib/client";
import { AutoText, Button, Chip, Empty, ErrorNote, Field, Input, Modal, Select, cx, useAction } from "@/components/ui";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TABS = ["Episodes", "Cast", "Memory"] as const;

type Tab = (typeof TABS)[number];

export default function DramaPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = use(params);
  const wanted = use(searchParams).tab as Tab | undefined;
  const key = `dramas/${id}`;
  const { data, mutate, error } = useApi(key, 3000);
  const [tab, setTab] = useState<Tab>(wanted && TABS.includes(wanted) ? wanted : "Episodes");
  const router = useRouter();
  const a = useAction();
  if (error) return <ErrorNote>{error.message}</ErrorNote>;
  if (!data) return <p className="text-sm text-dim">Loading…</p>;
  const d = data.drama;
  const save = (table: string, rowId: string, body: Row) => a.run(async () => { await api(`${table}/${rowId}`, { method: "PATCH", body }); await mutate(); });
  const working = (field: string, rowId: string) => data.jobs.some((j: Row) => j.payload?.[field] === rowId);

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/dramas" className="text-sm text-dim hover:text-ink">← Dramas</Link>
      <header className="mt-3 grid gap-3">
        <AutoText value={d.title} onSave={(v) => save("dramas", d.id, { title: v })} className="!border-transparent !bg-transparent !px-0 !text-2xl font-semibold tracking-tight hover:!border-line focus:!px-3" />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="The story in one line"><AutoText rows={2} value={d.logline} onSave={(v) => save("dramas", d.id, { logline: v })} /></Field>
          <Field label="Look, added to every picture"><AutoText rows={2} value={d.look} onSave={(v) => save("dramas", d.id, { look: v })} /></Field>
        </div>
      </header>
      <ErrorNote>{a.error}</ErrorNote>

      <div role="tablist" className="mt-6 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx("-mb-px border-b-2 px-4 py-2.5 text-sm font-medium", tab === t ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
            <Mark done={t === "Episodes" ? data.episodes.length > 0 : t === "Cast" ? data.characters.some((c: Row) => c.sheet_asset_id) : data.memory.length > 0} />
            {t} <span className="ml-1 text-xs text-dim">{t === "Episodes" ? data.episodes.length : t === "Cast" ? data.characters.length : data.memory.length}</span>
          </button>
        ))}
        <Button small kind="danger" className="ml-auto self-center" onClick={async () => { if (confirm(`Delete "${d.title}" with all its episodes and takes? This cannot be undone.`)) { await api(key, { method: "DELETE" }); router.push("/dramas"); } }}>Delete drama</Button>
      </div>

      <div className="mt-6">
        {tab === "Episodes" && <Episodes id={id} episodes={data.episodes} noCast={data.characters.length === 0} toCast={() => setTab("Cast")} />}
        {tab === "Cast" && <Cast id={id} characters={data.characters} mutate={mutate} save={save} working={working} />}
        {tab === "Memory" && <Memory id={id} items={data.memory} mutate={mutate} save={save} working={working} />}
      </div>
    </div>
  );
}

/** Shows whether a part of the drama is set up: a tick when it is, an empty ring when it is not. */
function Mark({ done }: { done: boolean }) {
  return done ? (
    <span aria-label="Done" className="mr-1.5 inline-block w-3.5 text-center text-xs text-good">✓</span>
  ) : (
    <span aria-label="Not set up yet" className="mr-1.5 inline-block size-3 rounded-full border border-dim align-[-1px]" />
  );
}

function Episodes({ id, episodes, noCast, toCast }: { id: string; episodes: Row[]; noCast: boolean; toCast: () => void }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const a = useAction();
  const [f, setF] = useState({ title: "", brief: "75 seconds, two people, one room and one surprise.", target_seconds: 75 });
  return (
    <>
      <div className="mb-4 flex"><Button kind="primary" className="ml-auto" onClick={() => setOpen(true)}>New episode</Button></div>
      {episodes.length === 0 ? (
        <Empty title="No episodes yet">
          Set up the cast and memory first if you like, then start episode 1 with a short brief.
          {noCast && <div className="mt-4"><Button onClick={toCast}>Set up the cast</Button></div>}
        </Empty>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {episodes.map((e) => (
            <li key={e.id}>
              <Link href={`/dramas/${id}/episodes/${e.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-raised">
                <span className="w-8 font-mono text-sm text-dim">{String(e.number).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{e.title}</span>
                  <span className="block truncate text-sm text-dim">{e.synopsis || e.brief || "No plan yet"}</span>
                </span>
                <span className="text-xs text-dim">{e.approved} of {e.shots} shots approved</span>
                {e.final_asset_id && <Chip tone="good">Exported</Chip>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Modal title="New episode" onClose={() => setOpen(false)}>
          <form className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); void a.run(async () => { const r = await api<{ id: string }>(`dramas/${id}/episodes`, { body: f }); router.push(`/dramas/${id}/episodes/${r.id}`); }); }}>
            <Field label="Title" hint="Leave empty and the writer will name it."><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Brief for the writer">
              <textarea rows={3} value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm focus:border-accent focus:outline-none" />
            </Field>
            <Field label="Length in seconds"><Input type="number" min={15} max={180} value={f.target_seconds} onChange={(e) => setF({ ...f, target_seconds: Number(e.target.value) })} className="max-w-32 font-mono" /></Field>
            <ErrorNote>{a.error}</ErrorNote>
            <div className="flex justify-end gap-2">
              <Button type="button" kind="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" kind="primary" busy={a.busy}>Create episode</Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

type Shared = { id: string; mutate: () => Promise<unknown>; save: (table: string, id: string, body: Row) => Promise<boolean>; working: (field: string, id: string) => boolean };

function Cast({ id, characters, mutate, save, working }: Shared & { characters: Row[] }) {
  const { data: settings } = useApi("settings");
  const a = useAction();
  return (
    <div className="space-y-4">
      <div className="flex items-center">
        <p className="text-sm text-dim">A character sheet is made once and used as the reference for every shot, so the face stays the same.</p>
        <Button kind="primary" className="ml-auto" busy={a.busy} onClick={() => a.run(async () => { await api(`dramas/${id}/characters`, { body: {} }); await mutate(); })}>Add character</Button>
      </div>
      <ErrorNote>{a.error}</ErrorNote>
      {characters.length === 0 && <Empty title="No one in the cast yet">Add each recurring character with a description or a photo, then make their sheet and pick a voice.</Empty>}
      {characters.map((c) => <Character key={c.id} c={c} voices={settings?.voices ?? []} mutate={mutate} save={save} busy={working("characterId", c.id)} />)}
    </div>
  );
}

function Character({ c, voices, mutate, save, busy }: { c: Row; voices: string[]; mutate: Shared["mutate"]; save: Shared["save"]; busy: boolean }) {
  const a = useAction();
  const demo = useAction();
  const file = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [voice, setVoice] = useState<string>(c.voice ?? "");
  const picture = c.sheet_asset_id || c.photo_asset_id;
  return (
    <article className="grid gap-4 rounded-xl border border-line bg-panel p-4 md:grid-cols-[280px_1fr]">
      <div>
        <div className={cx("aspect-[16/9] overflow-hidden rounded-lg bg-raised", busy && "working")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {picture && !busy && <img src={asset(picture)} alt={`${c.name} ${c.sheet_asset_id ? "character sheet" : "photo"}`} className="size-full object-cover" />}
          {!picture && !busy && <div className="grid size-full place-items-center text-xs text-dim">No sheet yet</div>}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button small busy={a.busy || busy} onClick={() => a.run(async () => { await api(`characters/${c.id}/sheet`, { method: "POST" }); await mutate(); })}>
            {busy ? "Making sheet" : c.sheet_asset_id ? "Remake sheet · ~$0.07" : "Make sheet · ~$0.07"}
          </Button>
          <Button small kind="ghost" onClick={() => file.current?.click()}>{c.photo_asset_id ? "Replace photo" : "Upload photo"}</Button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; const form = new FormData(); form.append("file", f); void a.run(async () => { await api(`characters/${c.id}/photo`, { form }); await mutate(); }); e.target.value = ""; }} />
        </div>
        {c.photo_asset_id && <p className="mt-1.5 text-xs text-dim">A photo is uploaded and guides the sheet.</p>}
      </div>
      <div className="grid content-start gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><AutoText value={c.name} onSave={(v) => save("characters", c.id, { name: v })} /></Field>
          <Field label="Role in the story"><AutoText value={c.role} onSave={(v) => save("characters", c.id, { role: v })} placeholder="The lead, a fired executive" /></Field>
        </div>
        <Field label="How they look"><AutoText rows={2} value={c.description} onSave={(v) => save("characters", c.id, { description: v })} placeholder="Early 30s, dark bob, grey wool coat, tired eyes." /></Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Voice notes"><AutoText value={c.voice_notes} onSave={(v) => save("characters", c.id, { voice_notes: v })} placeholder="Low, calm, a little dry" /></Field>
          <Field label="Voice">
            <div className="flex gap-2">
              <Select value={voice} onChange={(e) => { setVoice(e.target.value); void save("characters", c.id, { voice: e.target.value }); }} className="min-w-36">
                <option value="">Choose…</option>
                {voice && !voices.includes(voice) && <option value={voice}>{voice}</option>}
                {voices.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
              <Button busy={demo.busy} disabled={!voice} onClick={() => demo.run(async () => { const r = await api<{ id: string }>(`characters/${c.id}/voice-demo`, { body: { voice } }); await mutate(); if (audio.current) { audio.current.src = asset(r.id); void audio.current.play().catch(() => {}); } })}>Play demo</Button>
            </div>
          </Field>
        </div>
        <audio ref={audio} controls src={c.voice_demo_asset_id ? asset(c.voice_demo_asset_id) : undefined} className={cx("h-9 w-full", !c.voice_demo_asset_id && "hidden")} />
        <ErrorNote>{a.error || demo.error}</ErrorNote>
        <div><Button small kind="danger" onClick={async () => { if (confirm(`Remove ${c.name} from the cast?`)) { await api(`characters/${c.id}`, { method: "DELETE" }); await mutate(); } }}>Remove</Button></div>
      </div>
    </article>
  );
}

const KINDS: [string, string, string, string][] = [
  ["place", "Places", "Rooms and locations that come back. A reference picture keeps them the same.", "The repair shop"],
  ["prop", "Props", "Objects the story depends on. Name them in a shot and their picture is used.", "The brass key"],
  ["rule", "Rules", "Things that must hold in every episode. The writer and the picture model both see them.", "No phones on screen"],
];

function Memory({ id, items, mutate, save, working }: Shared & { items: Row[] }) {
  return (
    <div className="space-y-8">
      {KINDS.map(([kind, title, hint, example]) => (
        <section key={kind}>
          <h2 className="font-semibold">{title}</h2>
          <p className="mb-3 text-sm text-dim">{hint}</p>
          <div className={cx("grid gap-3", kind !== "rule" && "sm:grid-cols-2")}>
            {items.filter((m) => m.kind === kind).map((m) => <MemoryItem key={m.id} m={m} mutate={mutate} save={save} busy={working("memoryId", m.id)} />)}
            <AddMemory id={id} kind={kind} example={example} mutate={mutate} />
          </div>
        </section>
      ))}
    </div>
  );
}

function MemoryItem({ m, mutate, save, busy }: { m: Row; mutate: Shared["mutate"]; save: Shared["save"]; busy: boolean }) {
  const a = useAction();
  const hasPicture = m.kind !== "rule";
  return (
    <article className={cx("grid gap-3 rounded-xl border border-line bg-panel p-3", hasPicture && "grid-cols-[96px_1fr]")}>
      {hasPicture && (
        <div className={cx("overflow-hidden rounded-md bg-raised", m.kind === "place" ? "aspect-[9/16]" : "aspect-square", busy && "working")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {m.asset_id && !busy && <img src={asset(m.asset_id)} alt={`Reference picture of ${m.name}`} className="size-full object-cover" />}
        </div>
      )}
      <div className="grid content-start gap-2">
        <AutoText value={m.name} onSave={(v) => save("memory", m.id, { name: v })} className="font-medium" />
        <AutoText rows={2} value={m.description} onSave={(v) => save("memory", m.id, { description: v })} placeholder="Describe it so it can be drawn the same way each time." />
        <ErrorNote>{a.error}</ErrorNote>
        <div className="flex gap-2">
          {hasPicture && (
            <Button small busy={a.busy || busy} onClick={() => a.run(async () => { await api(`memory/${m.id}/image`, { method: "POST" }); await mutate(); })}>
              {busy ? "Making picture" : m.asset_id ? "Remake picture · ~$0.07" : "Make picture · ~$0.07"}
            </Button>
          )}
          <Button small kind="ghost" onClick={async () => { await api(`memory/${m.id}`, { method: "DELETE" }); await mutate(); }}>Remove</Button>
        </div>
      </div>
    </article>
  );
}

function AddMemory({ id, kind, example, mutate }: { id: string; kind: string; example: string; mutate: Shared["mutate"] }) {
  const [name, setName] = useState("");
  const a = useAction();
  return (
    <form className="flex items-start gap-2 rounded-xl border border-dashed border-line p-3" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void a.run(async () => { await api(`dramas/${id}/memory`, { body: { kind, name } }); setName(""); await mutate(); }); }}>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={example} aria-label={`New ${kind}`} />
      <Button type="submit" busy={a.busy} disabled={!name.trim()}>Add</Button>
    </form>
  );
}

"use client";
import { useState } from "react";
import { ago, api, money, refreshAll, useApi } from "@/lib/client";
import { Button, Chip, ErrorNote, Input, Select, cx, useAction } from "@/components/ui";

const STEPS: [string, string, string][] = [
  ["script_model", "Writing", "Writes episodes and shot lists."],
  ["image_model", "Pictures", "Character sheets, places and the still for every shot."],
  ["voice_model", "Voices", "Reads each line in the character's voice."],
  ["lipsync_model", "Lip-sync", "Turns a face picture and a voice take into a talking shot."],
  ["music_model", "Music", "The underscore for an episode."],
];

export default function Settings() {
  const { data, mutate } = useApi("settings");
  if (!data) return <p className="text-sm text-dim">Loading…</p>;
  return <Form data={data} mutate={mutate} />;
}

const TABS = ["Keys", "Studio", "Models", "Connect"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Form({ data, mutate }: { data: any; mutate: () => Promise<unknown> }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Keys");
  const [s, setS] = useState<Record<string, string>>(data.settings);
  const [budget, setBudget] = useState((data.budget / 100).toFixed(2));
  const [name, setName] = useState<string>(data.name);
  const save = useAction();
  const [saved, setSaved] = useState(false);
  const done = async () => { await mutate(); await refreshAll(); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void save.run(async () => {
      await api("settings", { method: "PATCH", body: { settings: s, name, budget: Math.round(Number(budget) * 100) } });
      await done();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    });
  };
  const saveBar = (
    <>
      <ErrorNote>{save.error}</ErrorNote>
      <div className="flex items-center gap-3">
        <Button type="submit" kind="primary" busy={save.busy}>Save settings</Button>
        {saved && <span role="status" className="text-sm text-good">Saved</span>}
      </div>
    </>
  );

  return (
    <div className="mx-auto max-w-2xl">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-dim">Where each step runs, and how much the studio may spend.</p>
      </header>

      <div role="tablist" data-region="settings-tabs" className="mt-6 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx("-mb-px border-b-2 px-4 py-2.5 text-sm font-medium", tab === t ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
            {t}
          </button>
        ))}
      </div>

      <div role="tabpanel" data-region="settings-panel" className="mt-6">
        {tab === "Keys" && (
          <div className="divide-y divide-line rounded-xl border border-line bg-panel">
            <KeyRow
              title="OpenRouter key"
              about="Every model runs through your own OpenRouter account, so you pay the model prices directly with no markup."
              saved={data.hasKey}
              shared={data.platformKey}
              field="key"
              placeholder="sk-or-v1-…"
              onDone={done}
            />
            <KeyRow
              title="fal key, for MAGI-2"
              about="Optional. MAGI-2 runs on fal and makes the picture, the spoken line and the sound in one pass. Pick it per episode under “Moving shots run on”."
              saved={data.hasFalKey}
              field="falKey"
              placeholder="fal key"
              onDone={done}
            />
          </div>
        )}

        {tab === "Studio" && (
          <form className="space-y-4" onSubmit={submit}>
            <div className="divide-y divide-line rounded-xl border border-line bg-panel">
              <Row label="Studio name">
                <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Studio name" />
              </Row>
              <Row label="Monthly budget, in dollars" about="Nothing new is queued once the month's spend plus the queue would pass this.">
                <Input type="number" min="0" step="1" value={budget} onChange={(e) => setBudget(e.target.value)} className="font-mono" aria-label="Monthly budget, in dollars" />
              </Row>
            </div>
            {saveBar}
          </form>
        )}

        {tab === "Models" && (
          <form className="space-y-4" onSubmit={submit}>
            <div className="divide-y divide-line rounded-xl border border-line bg-panel">
              <Row label="Moving shots" about="The default for new episodes. Each episode can use a different model.">
                <Select value={s.video_model ?? ""} onChange={(e) => setS({ ...s, video_model: e.target.value })} aria-label="Moving shots">
                  {!data.videoModels.some((m: { id: string }) => m.id === s.video_model) && <option value={s.video_model}>{s.video_model}</option>}
                  {data.videoModels.map((m: { id: string; name: string; cents: number; res: string }) => (
                    <option key={m.id} value={m.id}>{m.name} · about {money(m.cents)} a second at {m.res}</option>
                  ))}
                </Select>
              </Row>
              {STEPS.map(([k, label, hint]) => (
                <Row key={k} label={label} about={`${hint} Default: ${data.defaults[k]}`}>
                  <Input value={s[k] ?? ""} onChange={(e) => setS({ ...s, [k]: e.target.value })} className="font-mono text-xs" spellCheck={false} aria-label={label} />
                </Row>
              ))}
            </div>
            {saveBar}
          </form>
        )}
        {tab === "Connect" && <Connect />}
      </div>
    </div>
  );
}

/** Access tokens that let an assistant such as Claude or ChatGPT run the studio through its MCP address. */
function Connect() {
  const { data, mutate } = useApi<{ tokens: { id: string; name: string; created_at: string; last_used_at: string | null }[]; url: string }>("tokens");
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState("");
  const a = useAction();
  if (!data) return <p className="text-sm text-dim">Loading…</p>;
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => { const r = await api<{ token: string }>("tokens", { body: { name } }); setFresh(r.token); setName(""); await mutate(); });
  };
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-panel p-4">
        <div className="text-sm font-medium">Work with the studio from an assistant</div>
        <p className="mt-0.5 text-xs text-dim">Claude, ChatGPT and other tools that speak MCP can plan dramas, queue runs and check progress here. An assistant must show you the cost and get your agreement before any paid run, and the monthly budget still applies.</p>
        <div className="mt-3 text-xs text-dim">MCP address</div>
        <code className="mt-1 block overflow-x-auto rounded-md border border-line bg-bg px-3 py-2 font-mono text-xs">{data.url}</code>
        <p className="mt-2 text-xs text-dim">Send the token as a Bearer header. For a tool that only takes an address, add the token to the end: <span className="font-mono">{data.url}/your-token</span></p>
      </div>

      {fresh && (
        <div role="status" className="rounded-xl border border-accent/40 bg-accent/10 p-4">
          <div className="text-sm font-medium">Copy this token now. It is not shown again.</div>
          <code className="mt-2 block overflow-x-auto rounded-md border border-line bg-bg px-3 py-2 font-mono text-xs">{fresh}</code>
          <div className="mt-3 flex gap-2">
            <Button small onClick={() => navigator.clipboard.writeText(fresh)}>Copy token</Button>
            <Button small onClick={() => navigator.clipboard.writeText(`${data.url}/${fresh}`)}>Copy address with token</Button>
            <Button small kind="ghost" onClick={() => setFresh("")}>Done</Button>
          </div>
        </div>
      )}

      <div className="divide-y divide-line rounded-xl border border-line bg-panel">
        {data.tokens.length === 0 && <p className="px-4 py-3.5 text-sm text-dim">No access tokens yet.</p>}
        {data.tokens.map((t) => (
          <div key={t.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{t.name}</div>
              <div className="text-xs text-dim">Created {ago(t.created_at)} · {t.last_used_at ? `last used ${ago(t.last_used_at)}` : "never used"}</div>
            </div>
            <Button small kind="danger" onClick={async () => { if (confirm(`Revoke "${t.name}"? Any assistant using it loses access at once.`)) { await api(`tokens/${t.id}`, { method: "DELETE" }); await mutate(); } }}>Revoke</Button>
          </div>
        ))}
        <form onSubmit={create} className="flex flex-wrap gap-2 px-4 py-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, such as Claude on my laptop" aria-label="Token name" className="min-w-48 flex-1" />
          <Button type="submit" kind="primary" busy={a.busy}>Create token</Button>
        </form>
      </div>
      <ErrorNote>{a.error}</ErrorNote>
    </div>
  );
}

/** One setting: its name and what it does on the left, its control on the right. */
function Row({ label, about, children }: { label: string; about?: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-x-6 gap-y-2 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
      <div>
        <div className="text-sm font-medium">{label}</div>
        {about && <p className="mt-0.5 text-xs text-dim">{about}</p>}
      </div>
      {children}
    </div>
  );
}

function KeyRow({ title, about, saved, shared, field, placeholder, onDone }: { title: string; about: string; saved: boolean; shared?: boolean; field: "key" | "falKey"; placeholder: string; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const a = useAction();
  const send = (v: string) => a.run(async () => { await api("settings", { method: "PATCH", body: { [field]: v } }); setValue(""); setOpen(false); await onDone(); });
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{title}</span>
            {saved ? <Chip tone="good">Saved</Chip> : shared ? <Chip tone="accent">Shared key in use</Chip> : <Chip>Not saved</Chip>}
          </div>
          <p className="mt-0.5 text-xs text-dim">{about}</p>
        </div>
        {!open && <Button small onClick={() => setOpen(true)}>{saved ? "Replace key" : "Add key"}</Button>}
      </div>
      {open && (
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void send(value); }}>
          <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} autoComplete="off" aria-label={title} className="min-w-48 flex-1" />
          <Button type="submit" kind="primary" busy={a.busy} disabled={!value.trim()}>Save key</Button>
          {saved && <Button type="button" kind="danger" onClick={() => send("")}>Remove</Button>}
          <Button type="button" kind="ghost" onClick={() => { setOpen(false); setValue(""); a.setError(""); }}>Cancel</Button>
        </form>
      )}
      <div className="mt-2"><ErrorNote>{a.error}</ErrorNote></div>
    </div>
  );
}

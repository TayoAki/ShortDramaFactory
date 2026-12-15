"use client";
import { useState } from "react";
import { api, money, refreshAll, useApi } from "@/lib/client";
import { Button, ErrorNote, Field, Input, Select, useAction } from "@/components/ui";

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Form({ data, mutate }: { data: any; mutate: () => Promise<unknown> }) {
  const [s, setS] = useState<Record<string, string>>(data.settings);
  const [budget, setBudget] = useState((data.budget / 100).toFixed(2));
  const [name, setName] = useState<string>(data.name);
  const [key, setKey] = useState("");
  const [falKey, setFalKey] = useState("");
  const falAct = useAction();
  const save = useAction();
  const keyAct = useAction();
  const [saved, setSaved] = useState(false);
  const done = async () => { await mutate(); await refreshAll(); };

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-dim">Where each step runs, and how much the studio may spend.</p>
      </header>

      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="font-semibold">OpenRouter key</h2>
        <p className="mt-1 text-sm text-dim">
          Every model runs through your own OpenRouter account, so you pay the model prices directly with no markup.
          {data.hasKey ? " A key is saved for this studio." : data.platformKey ? " This server has a shared key, so you can start without your own." : " No key is saved yet."}
        </p>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void keyAct.run(async () => { await api("settings", { method: "PATCH", body: { key } }); setKey(""); await done(); }); }}>
          <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={data.hasKey ? "Paste a new key to replace the saved one" : "sk-or-v1-…"} autoComplete="off" aria-label="OpenRouter key" />
          <Button type="submit" kind="primary" busy={keyAct.busy} disabled={!key.trim()}>Save key</Button>
          {data.hasKey && <Button type="button" kind="danger" onClick={() => keyAct.run(async () => { await api("settings", { method: "PATCH", body: { key: "" } }); await done(); })}>Remove</Button>}
        </form>
        <div className="mt-3"><ErrorNote>{keyAct.error}</ErrorNote></div>
      </section>

      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="font-semibold">fal key, for MAGI-2</h2>
        <p className="mt-1 text-sm text-dim">
          Optional. MAGI-2 runs on fal and makes the picture, the spoken line and the sound in one pass. Pick it per episode under “Moving shots run on”.
          {data.hasFalKey ? " A fal key is saved." : " No fal key is saved yet."}
        </p>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void falAct.run(async () => { await api("settings", { method: "PATCH", body: { falKey } }); setFalKey(""); await done(); }); }}>
          <Input type="password" value={falKey} onChange={(e) => setFalKey(e.target.value)} placeholder={data.hasFalKey ? "Paste a new key to replace the saved one" : "fal key"} autoComplete="off" aria-label="fal key" />
          <Button type="submit" kind="primary" busy={falAct.busy} disabled={!falKey.trim()}>Save key</Button>
          {data.hasFalKey && <Button type="button" kind="danger" onClick={() => falAct.run(async () => { await api("settings", { method: "PATCH", body: { falKey: "" } }); await done(); })}>Remove</Button>}
        </form>
        <div className="mt-3"><ErrorNote>{falAct.error}</ErrorNote></div>
      </section>

      <form className="space-y-8" onSubmit={(e) => { e.preventDefault(); void save.run(async () => { await api("settings", { method: "PATCH", body: { settings: s, name, budget: Math.round(Number(budget) * 100) } }); await done(); setSaved(true); setTimeout(() => setSaved(false), 2500); }); }}>
        <section className="space-y-4 rounded-xl border border-line bg-panel p-5">
          <h2 className="font-semibold">Studio</h2>
          <Field label="Studio name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Monthly budget, in dollars" hint="Nothing new is queued once the month's spend plus the queue would pass this.">
            <Input type="number" min="0" step="1" value={budget} onChange={(e) => setBudget(e.target.value)} className="max-w-40 font-mono" />
          </Field>
        </section>

        <section className="space-y-4 rounded-xl border border-line bg-panel p-5">
          <h2 className="font-semibold">Where each step runs</h2>
          <Field label="Moving shots" hint="The default for new episodes. Each episode can use a different model.">
            <Select value={s.video_model ?? ""} onChange={(e) => setS({ ...s, video_model: e.target.value })}>
              {!data.videoModels.some((m: { id: string }) => m.id === s.video_model) && <option value={s.video_model}>{s.video_model}</option>}
              {data.videoModels.map((m: { id: string; name: string; cents: number; res: string }) => (
                <option key={m.id} value={m.id}>{m.name} · about {money(m.cents)} a second at {m.res}</option>
              ))}
            </Select>
          </Field>
          {STEPS.map(([k, label, hint]) => (
            <Field key={k} label={label} hint={`${hint} Default: ${data.defaults[k]}`}>
              <Input value={s[k] ?? ""} onChange={(e) => setS({ ...s, [k]: e.target.value })} className="font-mono" spellCheck={false} />
            </Field>
          ))}
        </section>
        <ErrorNote>{save.error}</ErrorNote>
        <div className="flex items-center gap-3">
          <Button type="submit" kind="primary" busy={save.busy}>Save settings</Button>
          {saved && <span role="status" className="text-sm text-good">Saved</span>}
        </div>
      </form>
    </div>
  );
}

"use client";
import Link from "next/link";
import { useState } from "react";
import { api, refreshAll } from "@/lib/client";
import { Bar, Button, ErrorNote, Input, cx, useAction } from "@/components/ui";
import { NewDrama } from "@/components/new-drama";

export type Setup = { hasKey: boolean; dramaId: string | null; hasCast: boolean; episode: { id: string; dramaId: string } | null; exported: boolean };

type Step = { title: string; about: string; done: boolean; action?: React.ReactNode };

const linkBtn = "inline-flex h-9 items-center rounded-md px-3.5 text-sm font-medium whitespace-nowrap";

/** The ordered path from an empty studio to a first exported episode. It leaves the home once every step is done. */
export function GettingStarted({ setup }: { setup: Setup }) {
  const [creating, setCreating] = useState(false);
  const drama = setup.dramaId ? `/dramas/${setup.dramaId}` : null;
  const episode = setup.episode ? `/dramas/${setup.episode.dramaId}/episodes/${setup.episode.id}` : null;
  const go = (href: string | null, label: string, lead: boolean) =>
    href && <Link href={href} className={cx(linkBtn, lead ? "bg-accent text-accent-ink hover:brightness-110" : "border border-line bg-raised hover:border-dim")}>{label}</Link>;

  const steps: Step[] = [
    { title: "Add your OpenRouter key", about: "Every model runs through your own OpenRouter account. Create a key at openrouter.ai/keys and paste it here.", done: setup.hasKey },
    { title: "Start your first drama", about: "A title, a one-line story and a look.", done: !!setup.dramaId },
    { title: "Add your cast", about: "Describe each recurring character, make their sheet and pick a voice.", done: setup.hasCast },
    { title: "Write your first episode", about: "Give the writer a short brief and approve the shots you like.", done: !!setup.episode },
    { title: "Export your first episode", about: "Make the pictures, videos and voices, pick your takes and export.", done: setup.exported },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const current = steps.findIndex((s) => !s.done);
  const actionFor = (i: number, lead: boolean) =>
    i === 0 ? null
    : i === 1 ? <Button kind={lead ? "primary" : "plain"} onClick={() => setCreating(true)}>Create drama</Button>
    : i === 2 ? go(drama && `${drama}?tab=Cast`, "Add cast", lead)
    : i === 3 ? go(drama && `${drama}?tab=Episodes`, "Open episodes", lead)
    : go(episode, "Open episode", lead);

  return (
    <section aria-label="Getting started" className="rounded-xl border border-line bg-panel">
      <div className="flex items-center gap-4 px-4 pt-4">
        <h2 className="text-sm font-semibold">Getting started</h2>
        <span className="ml-auto text-xs text-dim">{done} of {steps.length} done</span>
        <div className="w-28"><Bar value={done / steps.length} /></div>
      </div>
      <ol className="mt-3 divide-y divide-line border-t border-line">
        {steps.map((s, i) => {
          const lead = i === current;
          return (
            <li key={s.title} className={cx("px-4 py-3", lead && "bg-raised")}>
              <div className="flex min-h-9 items-center gap-3">
                {s.done ? (
                  <span aria-label="Done" className="grid size-5 shrink-0 place-items-center rounded-full bg-good/15 text-xs text-good">✓</span>
                ) : (
                  <span aria-hidden className={cx("grid size-5 shrink-0 place-items-center rounded-full border font-mono text-[11px]", lead ? "border-accent text-accent" : "border-line text-dim")}>{i + 1}</span>
                )}
                <div className="min-w-0 flex-1">
                  <div className={cx("text-sm font-medium", s.done && "text-dim line-through")}>{s.title}</div>
                  {lead && <p className="mt-0.5 text-sm text-dim">{s.about}</p>}
                </div>
                {!s.done && actionFor(i, lead)}
              </div>
              {i === 0 && !s.done && <KeyForm lead={lead} />}
            </li>
          );
        })}
      </ol>
      {creating && <NewDrama onClose={() => setCreating(false)} />}
    </section>
  );
}

function KeyForm({ lead }: { lead: boolean }) {
  const [key, setKey] = useState("");
  const a = useAction();
  return (
    <form className="mt-3 pl-8" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("settings", { method: "PATCH", body: { key } }); setKey(""); await refreshAll(); }); }}>
      <div className="flex max-w-xl gap-2">
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-v1-…" autoComplete="off" aria-label="OpenRouter key" />
        <Button type="submit" kind={lead ? "primary" : "plain"} busy={a.busy} disabled={!key.trim()}>Save key</Button>
      </div>
      <div className="mt-2 max-w-xl"><ErrorNote>{a.error}</ErrorNote></div>
    </form>
  );
}

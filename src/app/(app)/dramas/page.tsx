"use client";
import Link from "next/link";
import { useState } from "react";
import { ago, asset, useApi } from "@/lib/client";
import { Bar, Button, Empty } from "@/components/ui";
import { NewDrama } from "@/components/new-drama";

type Drama = { id: string; title: string; logline: string; episodes: number; exported: number; characters: number; cover: string | null; edited_at: string; next: { id: string; number: number; title: string } | null };

export default function Dramas() {
  const { data } = useApi("dramas");
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto max-w-5xl">
      <header className="mb-6 flex items-end gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dramas</h1>
          <p className="mt-1 text-sm text-dim">Each drama keeps its cast, voices, places and episodes together.</p>
        </div>
        <Button kind="primary" className="ml-auto" onClick={() => setOpen(true)}>New drama</Button>
      </header>
      {!data ? (
        <p className="text-sm text-dim">Loading…</p>
      ) : data.dramas.length === 0 ? (
        <Empty title="No dramas yet">Start one with a title, a one-line story and a look. You can change all three later.</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.dramas.map((d: Drama) => (
            <article key={d.id} data-region="drama-card" className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel hover:border-accent">
              <div data-region="drama-cover" className="grid aspect-[16/9] place-items-center bg-raised">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.cover ? <img src={asset(d.cover)} alt="" className="size-full object-cover" /> : <img src="/icon.svg" alt="" className="size-10 opacity-40" />}
              </div>
              <div className="flex flex-1 flex-col p-4">
                {/* The title link covers the whole card; the continue button sits above it. */}
                <Link href={`/dramas/${d.id}`} className="font-semibold after:absolute after:inset-0 group-hover:text-accent">{d.title}</Link>
                <p className="mt-1 line-clamp-2 min-h-10 text-sm text-dim">{d.logline || "No story line yet."}</p>
                <div data-region="drama-meta" className="mt-3 flex items-baseline gap-3 text-xs text-dim">
                  <span>{d.episodes} {d.episodes === 1 ? "episode" : "episodes"} · {d.characters} in the cast</span>
                  <span className="ml-auto whitespace-nowrap">Edited {ago(d.edited_at)}</span>
                </div>
                {d.episodes > 0 && (
                  <div data-region="drama-progress" className="mt-3">
                    <Bar value={d.exported / d.episodes} />
                    <div className="mt-1.5 text-xs text-dim">{d.exported} of {d.episodes} exported</div>
                  </div>
                )}
                {d.next && (
                  <Link data-region="drama-continue" href={`/dramas/${d.id}/episodes/${d.next.id}`} className="relative z-10 mt-3 flex items-center gap-3 rounded-md border border-line bg-raised px-3 py-2 hover:border-dim">
                    <span className="min-w-0 flex-1 truncate text-sm">Episode {d.next.number} · {d.next.title}</span>
                    <span className="text-xs font-medium text-accent">Continue</span>
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {open && <NewDrama onClose={() => setOpen(false)} />}
    </div>
  );
}

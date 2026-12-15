"use client";
import Link from "next/link";
import { useState } from "react";
import { asset, useApi } from "@/lib/client";
import { Button, Empty } from "@/components/ui";
import { NewDrama } from "@/components/new-drama";

type Drama = { id: string; title: string; logline: string; episodes: number; characters: number; cover: string | null };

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
            <Link key={d.id} href={`/dramas/${d.id}`} className="group overflow-hidden rounded-xl border border-line bg-panel hover:border-accent">
              <div className="aspect-[16/9] bg-raised">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.cover && <img src={asset(d.cover)} alt="" className="size-full object-cover" />}
              </div>
              <div className="p-4">
                <div className="font-semibold group-hover:text-accent">{d.title}</div>
                <p className="mt-1 line-clamp-2 min-h-10 text-sm text-dim">{d.logline || "No story line yet."}</p>
                <div className="mt-3 text-xs text-dim">{d.episodes} {d.episodes === 1 ? "episode" : "episodes"} · {d.characters} in the cast</div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {open && <NewDrama onClose={() => setOpen(false)} />}
    </div>
  );
}

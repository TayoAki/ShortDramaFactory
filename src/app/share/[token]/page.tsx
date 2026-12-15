"use client";
import { use } from "react";
import { useApi } from "@/lib/client";
import { Button } from "@/components/ui";

type Shot = { number: number; framing: string; seconds: number; picture: string; line: string; delivery: string; speaker: string | null; image: string | null };

/** A storyboard as anyone with its secret link sees it: read-only, and laid out to print cleanly. */
export default function SharedBoard({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { data, error } = useApi<{ drama: string; number: number; title: string; synopsis: string; shots: Shot[] }>(`share/${token}`);
  if (error) return <main className="grid min-h-screen place-items-center px-6 text-center"><p className="text-dim">{error.message}</p></main>;
  if (!data) return <main className="grid min-h-screen place-items-center"><p className="text-sm text-dim">Loading…</p></main>;
  const total = data.shots.reduce((n, s) => n + s.seconds, 0);
  return (
    <main className="mx-auto max-w-6xl px-5 py-8 print:max-w-none print:p-0">
      <header className="mb-6 flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-xs text-dim">{data.drama} · EPISODE {String(data.number).padStart(2, "0")} · {data.shots.length} shots · {total}s</div>
          <h1 className="text-2xl font-semibold tracking-tight">{data.title}</h1>
          {data.synopsis && <p className="mt-1 max-w-2xl text-sm text-dim">{data.synopsis}</p>}
        </div>
        <Button className="print:hidden" onClick={() => window.print()}>Print or save as PDF</Button>
      </header>
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 print:grid-cols-4">
        {data.shots.map((s) => (
          <li key={s.number} className="break-inside-avoid rounded-xl border border-line bg-panel p-2">
            <div className="mb-1.5 flex items-center justify-between font-mono text-xs text-dim">
              <span>{String(s.number).padStart(2, "0")}{s.framing ? ` · ${s.framing}` : ""}</span>
              <span>{s.seconds}s</span>
            </div>
            <div className="aspect-[9/16] overflow-hidden rounded-lg border border-line bg-raised">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {s.image && <img src={s.image} alt="" className="size-full object-cover" />}
            </div>
            {s.picture && <p className="mt-2 text-sm">{s.picture}</p>}
            {s.line && <p className="mt-1.5 text-sm text-dim">{s.speaker ? `${s.speaker}: ` : ""}“{s.line}”{s.delivery ? ` (${s.delivery})` : ""}</p>}
          </li>
        ))}
      </ol>
      <p className="mt-8 text-xs text-dim print:hidden">Made with Short Drama Factory. This is a view-only copy.</p>
    </main>
  );
}

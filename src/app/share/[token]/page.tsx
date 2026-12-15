"use client";
import { use, useRef, useState } from "react";
import { ago, api, useApi } from "@/lib/client";
import { CARD, CELL_Y, arrow, autoPos, type Pos } from "@/lib/board";
import { Button, ErrorNote, Input, Select, cx, useAction } from "@/components/ui";

type Shot = { number: number; framing: string; seconds: number; picture: string; line: string; delivery: string; speaker: string | null; image: string | null; x: number | null; y: number | null };
type Note = { after: number; body: string; x: number | null; y: number | null };
type Comment = { id: string; parent: string | null; maker: boolean; done: boolean; shot: number | null; author: string; body: string; at: string };
type Board = { drama: string; number: number; title: string; synopsis: string; shots: Shot[]; notes: Note[]; comments: Comment[] };
const two = (n: number) => String(n).padStart(2, "0");

/** A storyboard as anyone with its secret link sees it: they can read it, print it and comment, and change nothing. */
export default function SharedBoard({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { data, error, mutate } = useApi<Board>(`share/${token}`);
  const [about, setAbout] = useState("");
  const [chosen, setChosen] = useState<"Grid" | "Canvas" | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  if (error) return <main className="grid min-h-screen place-items-center px-6 text-center"><p className="text-dim">{error.message}</p></main>;
  if (!data) return <main className="grid min-h-screen place-items-center"><p className="text-sm text-dim">Loading…</p></main>;
  const total = data.shots.reduce((n, s) => n + s.seconds, 0);
  // The maker laid this board out by hand if anything has a place of its own; then the canvas is what they meant people to see.
  const arranged = [...data.shots, ...data.notes].some((i) => i.x != null);
  const layout = chosen ?? (arranged ? "Canvas" : "Grid");
  const count = (n: number) => data.comments.filter((c) => c.shot === n && !c.parent && !c.done).length;
  const onComment = (n: number) => { setAbout(String(n)); box.current?.focus(); box.current?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  const panel = (s: Shot, clamp?: boolean) => (
    <>
      <div className="mb-1.5 flex items-center justify-between font-mono text-xs text-dim">
        <span>{two(s.number)}{s.framing ? ` · ${s.framing}` : ""}</span>
        <span>{s.seconds}s</span>
      </div>
      <div className="aspect-[9/16] overflow-hidden rounded-lg border border-line bg-raised">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {s.image && <img src={s.image} alt="" className="size-full object-cover" />}
      </div>
      {s.picture && <p title={clamp ? s.picture : undefined} className={cx("mt-2 text-sm", clamp && "line-clamp-4")}>{s.picture}</p>}
      {s.line && <p className={cx("mt-1.5 text-sm text-dim", clamp && "line-clamp-3")}>{s.speaker ? `${s.speaker}: ` : ""}“{s.line}”{s.delivery ? ` (${s.delivery})` : ""}</p>}
      <button className="mt-2 text-xs font-medium text-accent hover:underline print:hidden" onClick={() => onComment(s.number)}>
        {count(s.number) ? `${count(s.number)} ${count(s.number) === 1 ? "comment" : "comments"} · add one` : "Comment"}
      </button>
    </>
  );
  const note = (n: Note) => (
    <>
      <div className="text-[11px] font-semibold text-accent">Note</div>
      <p className="mt-1 whitespace-pre-wrap text-sm font-medium">{n.body}</p>
    </>
  );
  // Reading order, the same as in the editor: notes before the first shot, then each shot followed by its notes.
  const items: { shot?: Shot; note?: Note }[] = [...data.notes.filter((n) => n.after === 0).map((n) => ({ note: n })), ...data.shots.flatMap((s) => [{ shot: s }, ...data.notes.filter((n) => n.after === s.number).map((n) => ({ note: n }))])];
  return (
    <main className="mx-auto max-w-7xl px-5 py-8 print:max-w-none print:p-0">
      <header className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <div className="font-mono text-xs text-dim">{data.drama} · EPISODE {two(data.number)} · {data.shots.length} shots · {total}s</div>
          <h1 className="text-2xl font-semibold tracking-tight">{data.title}</h1>
          {data.synopsis && <p className="mt-1 max-w-2xl text-sm text-dim">{data.synopsis}</p>}
        </div>
        {arranged && (
          <div role="group" aria-label="Board layout" data-region="layout" className="flex rounded-lg border border-line p-0.5 print:hidden">
            {(["Canvas", "Grid"] as const).map((v) => (
              <button key={v} aria-pressed={layout === v} onClick={() => setChosen(v)} className={cx("rounded-md px-3 py-1 text-sm font-medium", layout === v ? "bg-raised text-ink" : "text-dim hover:text-ink")}>{v}</button>
            ))}
          </div>
        )}
        <Button className="print:hidden" onClick={() => window.print()}>Print or save as PDF</Button>
      </header>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] print:block">
        <div className="min-w-0">
          {layout === "Canvas" && <Canvas items={items} panel={panel} note={note} />}
          {/* Paper has no canvas to scroll, so a printed board is always the grid, in shot order. */}
          <ol className={cx("grid-cols-2 content-start gap-3 sm:grid-cols-3 xl:grid-cols-4 print:grid print:grid-cols-4", layout === "Canvas" ? "hidden" : "grid")}>
            {items.map((it, i) => it.shot
              ? <li key={i} className="break-inside-avoid rounded-xl border border-line bg-panel p-2">{panel(it.shot)}</li>
              : it.note!.body && <li key={i} className="break-inside-avoid self-start rounded-xl border border-accent/40 bg-accent/10 p-3">{note(it.note!)}</li>)}
          </ol>
        </div>
        <Comments token={token} data={data} about={about} setAbout={setAbout} box={box} mutate={mutate} />
      </div>
      <p className="mt-8 text-xs text-dim print:hidden">Made with Short Drama Factory. You can comment on this copy, and only its maker can change it.</p>
    </main>
  );
}

/** The board as its maker arranged it. Nothing moves here: people scroll and zoom to look around. */
function Canvas({ items, panel, note }: { items: { shot?: Shot; note?: Note }[]; panel: (s: Shot, clamp?: boolean) => React.ReactNode; note: (n: Note) => React.ReactNode }) {
  const steps = [0.5, 0.75, 1];
  const [zoom, setZoom] = useState(0.75);
  const placed = items.map((it, seq) => { const row = (it.shot ?? it.note)!; return { ...it, pos: (row.x != null && row.y != null ? { x: row.x, y: row.y } : autoPos(seq)) as Pos }; });
  const shots = placed.filter((p) => p.shot);
  const width = Math.max(1100, ...placed.map((p) => p.pos.x + CARD + 120));
  const height = Math.max(700, ...placed.map((p) => p.pos.y + CELL_Y));
  return (
    <div data-region="canvas" className="overflow-hidden rounded-xl border border-line print:hidden">
      <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <span className="text-sm text-dim">Laid out by the maker. The dashed line follows the shot order.</span>
        <Button small className="ml-auto" aria-label="Zoom out" disabled={zoom <= steps[0]} onClick={() => setZoom(steps[Math.max(0, steps.indexOf(zoom) - 1)])}>−</Button>
        <span className="w-10 text-center font-mono text-xs text-dim">{Math.round(zoom * 100)}%</span>
        <Button small aria-label="Zoom in" disabled={zoom >= 1} onClick={() => setZoom(steps[Math.min(steps.length - 1, steps.indexOf(zoom) + 1)])}>+</Button>
      </div>
      <div className="h-[72vh] overflow-auto bg-raised" style={{ backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)", backgroundSize: `${24 * zoom}px ${24 * zoom}px` }}>
        <div style={{ width: width * zoom, height: height * zoom }}>
          <div className="relative origin-top-left" style={{ width, height, transform: `scale(${zoom})` }}>
            <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0 text-dim">
              <defs><marker id="sdf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="currentColor" /></marker></defs>
              {shots.slice(1).map((s, i) => <line key={i} {...arrow(shots[i].pos, s.pos)} stroke="currentColor" strokeWidth={1.5} strokeDasharray="6 6" markerEnd="url(#sdf-arrow)" />)}
            </svg>
            {placed.map((p, i) => p.shot
              ? <div key={i} data-shot={p.shot.number} className="absolute rounded-xl border border-line bg-panel p-2 shadow-sm" style={{ left: p.pos.x, top: p.pos.y, width: CARD }}>{panel(p.shot, true)}</div>
              : p.note!.body && <div key={i} data-note className="absolute rounded-xl border border-accent/40 bg-accent/10 p-3 shadow-sm" style={{ left: p.pos.x, top: p.pos.y, width: CARD }}>{note(p.note!)}</div>)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Comments({ token, data, about, setAbout, box, mutate }: { token: string; data: Board; about: string; setAbout: (v: string) => void; box: React.RefObject<HTMLTextAreaElement | null>; mutate: () => Promise<unknown> }) {
  const [name, setName] = useState(() => (typeof window === "undefined" ? "" : window.localStorage.getItem("sdf_commenter") ?? ""));
  const [text, setText] = useState("");
  const [to, setTo] = useState<Comment | null>(null);
  const a = useAction();
  const post = () => a.run(async () => {
    await api(`share/${token}/comments`, { body: { name, body: text, shot: about ? Number(about) : null, parent: to?.id } });
    window.localStorage.setItem("sdf_commenter", name.trim());
    setText("");
    setTo(null);
    await mutate();
  });
  const roots = data.comments.filter((c) => !c.parent);
  const threads = roots.filter((c) => !c.done), done = roots.filter((c) => c.done);
  const who = (c: Comment) => <><span className="font-semibold text-ink">{c.author}</span>{c.maker && <span className="ml-1.5 rounded bg-accent/15 px-1 py-px text-[10px] font-semibold text-accent">Maker</span>}</>;
  const thread = (c: Comment) => (
    <li key={c.id} data-thread className="px-4 py-3">
      <div className="text-xs text-dim">{who(c)} · {c.shot ? `Shot ${two(c.shot)}` : "Whole board"} · {ago(c.at)}</div>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{c.body}</p>
      <ul className="mt-2 grid gap-2 border-l border-line pl-3 empty:hidden">
        {data.comments.filter((r) => r.parent === c.id).map((r) => (
          <li key={r.id}>
            <div className="text-xs text-dim">{who(r)} · {ago(r.at)}</div>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{r.body}</p>
          </li>
        ))}
      </ul>
      <button className="mt-1.5 text-xs font-medium text-accent hover:underline" onClick={() => { setTo(c); box.current?.focus(); }}>{c.done ? "Reply and reopen" : "Reply"}</button>
    </li>
  );
  return (
    <aside data-region="comments" className="lg:sticky lg:top-6 lg:self-start print:hidden">
      <div className="rounded-xl border border-line bg-panel">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Comments{threads.length ? ` (${threads.length})` : ""}</h2>
        {threads.length === 0 && <p className="px-4 py-4 text-sm text-dim">{done.length ? "Every comment so far is marked done by the maker." : "No comments yet. Say what works and what does not, on the whole board or on one shot."}</p>}
        <div className="max-h-[45vh] overflow-y-auto">
          <ul className="divide-y divide-line">{threads.map(thread)}</ul>
          {done.length > 0 && (
            <details data-region="done" className="border-t border-line">
              <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-dim hover:text-ink">Done ({done.length})</summary>
              <ul className="divide-y divide-line border-t border-line opacity-70">{done.map(thread)}</ul>
            </details>
          )}
        </div>
        <form className="grid gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); void post(); }}>
          {to ? (
            <div className="flex items-center gap-2 rounded-lg bg-raised px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">Replying to {to.author}</span>
              <button type="button" className="text-xs text-dim underline hover:text-ink" onClick={() => setTo(null)}>Cancel</button>
            </div>
          ) : (
            <Select aria-label="What the comment is about" value={about} onChange={(e) => setAbout(e.target.value)}>
              <option value="">About the whole board</option>
              {data.shots.map((s) => <option key={s.number} value={s.number}>About shot {two(s.number)}</option>)}
            </Select>
          )}
          <textarea ref={box} required rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={to ? "Write a reply" : "Write a comment"} aria-label="Comment" className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent" />
          <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" aria-label="Your name" />
          <ErrorNote>{a.error}</ErrorNote>
          <Button kind="primary" type="submit" busy={a.busy}>{to ? "Post reply" : "Post comment"}</Button>
        </form>
      </div>
    </aside>
  );
}

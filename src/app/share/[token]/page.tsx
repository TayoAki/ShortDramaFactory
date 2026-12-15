"use client";
import { use, useRef, useState } from "react";
import { ago, api, useApi } from "@/lib/client";
import { Button, ErrorNote, Input, Select, useAction } from "@/components/ui";

type Shot = { number: number; framing: string; seconds: number; picture: string; line: string; delivery: string; speaker: string | null; image: string | null };
type Comment = { shot: number | null; author: string; body: string; at: string };
type Board = { drama: string; number: number; title: string; synopsis: string; shots: Shot[]; notes: { after: number; body: string }[]; comments: Comment[] };
const two = (n: number) => String(n).padStart(2, "0");

/** A storyboard as anyone with its secret link sees it: they can read it, print it and comment, and change nothing. */
export default function SharedBoard({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { data, error, mutate } = useApi<Board>(`share/${token}`);
  const [about, setAbout] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  if (error) return <main className="grid min-h-screen place-items-center px-6 text-center"><p className="text-dim">{error.message}</p></main>;
  if (!data) return <main className="grid min-h-screen place-items-center"><p className="text-sm text-dim">Loading…</p></main>;
  const total = data.shots.reduce((n, s) => n + s.seconds, 0);
  const notes = (after: number) => data.notes.filter((n) => n.after === after).map((n, i) => (
    <li key={`n${after}-${i}`} className="break-inside-avoid rounded-xl border border-accent/40 bg-accent/10 p-3">
      <div className="text-[11px] font-semibold text-accent">Note</div>
      <p className="mt-1 whitespace-pre-wrap text-sm font-medium">{n.body}</p>
    </li>
  ));
  const count = (n: number) => data.comments.filter((c) => c.shot === n).length;
  return (
    <main className="mx-auto max-w-7xl px-5 py-8 print:max-w-none print:p-0">
      <header className="mb-6 flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-xs text-dim">{data.drama} · EPISODE {two(data.number)} · {data.shots.length} shots · {total}s</div>
          <h1 className="text-2xl font-semibold tracking-tight">{data.title}</h1>
          {data.synopsis && <p className="mt-1 max-w-2xl text-sm text-dim">{data.synopsis}</p>}
        </div>
        <Button className="print:hidden" onClick={() => window.print()}>Print or save as PDF</Button>
      </header>
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem] print:block">
        <ol className="grid grid-cols-2 content-start gap-3 sm:grid-cols-3 xl:grid-cols-4 print:grid-cols-4">
          {notes(0)}
          {data.shots.flatMap((s) => [
            <li key={s.number} className="break-inside-avoid rounded-xl border border-line bg-panel p-2">
              <div className="mb-1.5 flex items-center justify-between font-mono text-xs text-dim">
                <span>{two(s.number)}{s.framing ? ` · ${s.framing}` : ""}</span>
                <span>{s.seconds}s</span>
              </div>
              <div className="aspect-[9/16] overflow-hidden rounded-lg border border-line bg-raised">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.image && <img src={s.image} alt="" className="size-full object-cover" />}
              </div>
              {s.picture && <p className="mt-2 text-sm">{s.picture}</p>}
              {s.line && <p className="mt-1.5 text-sm text-dim">{s.speaker ? `${s.speaker}: ` : ""}“{s.line}”{s.delivery ? ` (${s.delivery})` : ""}</p>}
              <button className="mt-2 text-xs font-medium text-accent hover:underline print:hidden" onClick={() => { setAbout(String(s.number)); box.current?.focus(); box.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }}>
                {count(s.number) ? `${count(s.number)} ${count(s.number) === 1 ? "comment" : "comments"} · add one` : "Comment"}
              </button>
            </li>,
            ...notes(s.number),
          ])}
        </ol>
        <Comments token={token} data={data} about={about} setAbout={setAbout} box={box} mutate={mutate} />
      </div>
      <p className="mt-8 text-xs text-dim print:hidden">Made with Short Drama Factory. You can comment on this copy, and only its maker can change it.</p>
    </main>
  );
}

function Comments({ token, data, about, setAbout, box, mutate }: { token: string; data: Board; about: string; setAbout: (v: string) => void; box: React.RefObject<HTMLTextAreaElement | null>; mutate: () => Promise<unknown> }) {
  const [name, setName] = useState(() => (typeof window === "undefined" ? "" : window.localStorage.getItem("sdf_commenter") ?? ""));
  const [text, setText] = useState("");
  const a = useAction();
  const post = () => a.run(async () => {
    await api(`share/${token}/comments`, { body: { name, body: text, shot: about ? Number(about) : null } });
    window.localStorage.setItem("sdf_commenter", name.trim());
    setText("");
    await mutate();
  });
  return (
    <aside data-region="comments" className="lg:sticky lg:top-6 lg:self-start print:hidden">
      <div className="rounded-xl border border-line bg-panel">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Comments{data.comments.length ? ` (${data.comments.length})` : ""}</h2>
        {data.comments.length === 0 && <p className="px-4 py-4 text-sm text-dim">No comments yet. Say what works and what does not, on the whole board or on one shot.</p>}
        <ul className="max-h-[45vh] divide-y divide-line overflow-y-auto">
          {data.comments.map((c, i) => (
            <li key={i} className="px-4 py-3">
              <div className="text-xs text-dim"><span className="font-semibold text-ink">{c.author}</span> · {c.shot ? `Shot ${two(c.shot)}` : "Whole board"} · {ago(c.at)}</div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">{c.body}</p>
            </li>
          ))}
        </ul>
        <form className="grid gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); void post(); }}>
          <Select aria-label="What the comment is about" value={about} onChange={(e) => setAbout(e.target.value)}>
            <option value="">About the whole board</option>
            {data.shots.map((s) => <option key={s.number} value={s.number}>About shot {two(s.number)}</option>)}
          </Select>
          <textarea ref={box} required rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment" aria-label="Comment" className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent" />
          <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" aria-label="Your name" />
          <ErrorNote>{a.error}</ErrorNote>
          <Button kind="primary" type="submit" busy={a.busy}>Post comment</Button>
        </form>
      </div>
    </aside>
  );
}

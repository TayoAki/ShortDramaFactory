"use client";
import { useRef, useState } from "react";
import { api, asset } from "@/lib/client";
import { AutoText, Button, ErrorNote, Select, cx, useAction } from "@/components/ui";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Props = {
  episode: string;
  shots: Row[];
  takes: Record<string, Row[]>;
  characters: Row[];
  mutate: () => Promise<unknown>;
  patch: (path: string, body: Row) => Promise<boolean>;
  onOpen: (shotId: string) => void;
  onScript: () => void;
  scripting: boolean;
};

const SHOT = "application/x-sdf-shot";
const images = (list: FileList | null) => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * The episode as a storyboard: each row is one shot, with its frame on the left and its script on the right.
 * Dropping pictures on the board adds one shot per picture; dropping one on a frame replaces that shot's picture.
 */
export function Storyboard({ episode, shots, takes, characters, mutate, patch, onOpen, onScript, scripting }: Props) {
  const a = useAction();
  const [drag, setDrag] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  // Moves a shot to another position and saves the new order.
  const move = (id: string, to: number) => {
    const order = shots.map((s) => s.id).filter((x) => x !== id);
    order.splice(Math.max(0, Math.min(to, order.length)), 0, id);
    if (order.every((x, i) => x === shots[i].id)) return;
    void a.run(async () => { await api(`episodes/${episode}/reorder`, { body: { order } }); await mutate(); });
  };
  const hasPictures = shots.some((s) => (takes[s.id] ?? []).some((t) => t.kind === "image" && t.status === "done"));
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = (files: File[]) => {
    if (!files.length) return;
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    void a.run(async () => { await api(`episodes/${episode}/storyboard`, { form }); await mutate(); });
  };
  const drop = (
    <li
      data-region="board-drop"
      onDragOver={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); setOver(false); add(images(e.dataTransfer.files)); }}
      className={cx("flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center", over ? "border-accent bg-accent/10" : "border-line", shots.length === 0 && "col-span-full py-12")}
    >
      <p className="font-medium">{shots.length ? "Add shots" : "Upload your shots to start the storyboard"}</p>
      <p className="mt-1 max-w-sm text-sm text-dim">{shots.length ? "Drop pictures here. Each becomes a new panel." : "Drop your pictures here. Each one becomes a panel, in order, and you write what happens in the frame under it."}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button kind="primary" busy={a.busy} onClick={() => input.current?.click()}>Choose pictures</Button>
        <Button onClick={() => a.run(async () => { await api(`episodes/${episode}/shots`, { method: "POST" }); await mutate(); })}>Empty panel</Button>
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { add(images(e.target.files)); e.target.value = ""; }} />
    </li>
  );
  return (
    <div data-region="storyboard" className="space-y-3">
      <div data-region="board-tools" className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-dim">
          {shots.length ? "Each panel is one shot: its picture, then what happens in the frame. Drag a panel by its number to change the order." : "A storyboard is a row of panels, one per shot."}
        </p>
        {shots.length > 0 && <Button busy={scripting} disabled={!hasPictures} onClick={onScript}>{scripting ? "Writing from the pictures" : "Write script from pictures"}</Button>}
      </div>
      <ErrorNote>{a.error}</ErrorNote>
      <ol className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {shots.map((s, i) => (
          <Frame
            key={s.id} s={s} takes={takes[s.id] ?? []} characters={characters} mutate={mutate} patch={patch} onOpen={onOpen}
            first={i === 0} last={i === shots.length - 1} onMove={(by) => move(s.id, i + by)}
            dragging={drag === s.id} over={target === s.id && drag !== s.id}
            onDragStart={() => setDrag(s.id)} onDragEnd={() => { setDrag(null); setTarget(null); }}
            onDragOver={() => drag && setTarget(s.id)}
            onDropShot={() => { if (drag) move(drag, i); setDrag(null); setTarget(null); }}
          />
        ))}
        {drop}
      </ol>
    </div>
  );
}

type FrameProps = {
  s: Row; takes: Row[]; characters: Row[]; mutate: Props["mutate"]; patch: Props["patch"]; onOpen: Props["onOpen"];
  first: boolean; last: boolean; onMove: (by: number) => void;
  dragging: boolean; over: boolean; onDragStart: () => void; onDragEnd: () => void; onDragOver: () => void; onDropShot: () => void;
};

function Frame({ s, takes, characters, mutate, patch, onOpen, first, last, onMove, dragging, over: overRow, onDragStart, onDragEnd, onDragOver, onDropShot }: FrameProps) {
  const a = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const done = takes.filter((t) => t.kind === "image" && t.status === "done");
  const still = done.find((t) => t.picked) ?? done[done.length - 1];
  const p = (body: Row) => patch(`shots/${s.id}`, body);
  const upload = (file?: File) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void a.run(async () => { await api(`shots/${s.id}/image`, { form }); await mutate(); });
  };
  const label = "mb-1 block text-[11px] font-medium text-dim";
  return (
    <li
      onDragOver={(e) => { if (e.dataTransfer.types.includes(SHOT)) { e.preventDefault(); onDragOver(); } }}
      onDrop={(e) => { if (e.dataTransfer.types.includes(SHOT)) { e.preventDefault(); onDropShot(); } }}
      className={cx("flex min-w-0 flex-col rounded-xl border bg-panel", overRow ? "border-accent" : "border-line", dragging && "opacity-50")}
    >
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 px-2 pt-2">
        <span
          draggable
          onDragStart={(e) => { e.dataTransfer.setData(SHOT, s.id); e.dataTransfer.effectAllowed = "move"; onDragStart(); }}
          onDragEnd={onDragEnd}
          title="Drag to reorder"
          className="cursor-grab whitespace-nowrap rounded border border-line px-1.5 py-0.5 font-mono text-xs text-dim active:cursor-grabbing"
        >
          {String(s.idx).padStart(2, "0")}
        </span>
        <Button small kind="ghost" aria-label={`Move shot ${s.idx} earlier`} disabled={first} onClick={() => onMove(-1)} className="!px-1.5">←</Button>
        <Button small kind="ghost" aria-label={`Move shot ${s.idx} later`} disabled={last} onClick={() => onMove(1)} className="!px-1.5">→</Button>
        <Select aria-label="Seconds" value={s.seconds} onChange={(e) => p({ seconds: Number(e.target.value) })} className="ml-auto !h-7 !w-auto !py-0 !pl-2 text-xs">
          {Array.from({ length: 14 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}s</option>)}
        </Select>
      </div>
      <div className="p-2">
        <button
          aria-label={still ? `Replace the picture of shot ${s.idx}` : `Add a picture to shot ${s.idx}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); e.stopPropagation(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); e.stopPropagation(); setOver(false); upload(images(e.dataTransfer.files)[0]); }}
          className={cx("group relative block aspect-[9/16] w-full overflow-hidden rounded-lg border bg-raised", over ? "border-accent" : still ? "border-line hover:border-dim" : "border-dashed border-dim hover:border-accent", a.busy && "working")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {still && <img src={asset(still.asset_id)} alt="" loading="lazy" className="size-full object-cover" />}
          {!still && !a.busy && <span className="absolute inset-0 grid place-items-center px-3 text-center text-sm text-dim">Add the picture for this shot</span>}
          {(still || a.busy) && (
            <span className={cx("absolute inset-x-0 bottom-0 bg-panel/90 px-1 py-1 text-center text-[11px] font-medium text-dim", !a.busy && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>
              {a.busy ? "Uploading" : "Replace picture"}
            </span>
          )}
        </button>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <div className="grid flex-1 content-start gap-2 px-2 pb-2">
        <label>
          <span className={label}>What happens</span>
          <AutoText rows={3} value={s.picture} onSave={(v) => p({ picture: v })} placeholder="Describe the frame" className="!px-2 !py-1.5" />
        </label>
        <label>
          <span className={label}>Line</span>
          <AutoText value={s.line} onSave={(v) => p({ line: v })} placeholder="If someone speaks" className="!px-2 !py-1.5" />
        </label>
        {s.line && (
          <div className="grid gap-2">
            <Select aria-label="Who speaks" value={s.speaker_id ?? ""} onChange={(e) => p({ speaker_id: e.target.value || null })} className="!px-2 !py-1.5">
              <option value="">Who speaks?</option>
              {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <AutoText value={s.delivery} onSave={(v) => p({ delivery: v })} placeholder="How to say it" className="!px-2 !py-1.5" />
          </div>
        )}
        {a.error && <p className="text-xs text-bad">{a.error}</p>}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-2 py-2">
        <button className="text-xs text-dim hover:text-ink" onClick={() => onOpen(s.id)}>Takes</button>
        <Button small kind={s.approved ? "plain" : "primary"} className="ml-auto" onClick={() => p({ approved: !s.approved })}>{s.approved ? "Approved ✓" : "Approve"}</Button>
      </div>
    </li>
  );
}

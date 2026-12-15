"use client";
import { useEffect, useRef, useState } from "react";
import { ago, api, asset } from "@/lib/client";
import { CARD, CELL_Y, NOTE_H, arrow, autoPos, type Pos } from "@/lib/board";
import { PictureDialog } from "@/components/picture-dialog";
import { AutoText, Button, ErrorNote, Input, Modal, Select, cx, useAction } from "@/components/ui";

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
  templates: { key: string; name: string; about: string; panels: number }[];
  shared: boolean;
  notes: Row[];
  comments: Row[];
  library: boolean;
};

const SHOT = "application/x-sdf-shot";
const NOTE = "application/x-sdf-note";

const images = (list: FileList | null) => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * The episode as a storyboard: each row is one shot, with its frame on the left and its script on the right.
 * Dropping pictures on the board adds one shot per picture; dropping one on a frame replaces that shot's picture.
 */
export function Storyboard({ episode, shots, takes, characters, mutate, patch, onOpen, onScript, scripting, templates, shared, notes, comments, library }: Props) {
  const [sharing, setSharing] = useState(false);
  const [reading, setReading] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("comments"));
  const [layout, setLayoutState] = useState<"Grid" | "Canvas">(() => (typeof window !== "undefined" && window.localStorage.getItem("sdf_board") === "Canvas" ? "Canvas" : "Grid"));
  const setLayout = (v: "Grid" | "Canvas") => { window.localStorage.setItem("sdf_board", v); setLayoutState(v); };
  const canvas = layout === "Canvas" && shots.length > 0;
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  // The board in reading order: notes with no shot before them first, then each shot followed by its notes.
  const known = new Set(shots.map((s) => s.id));
  const items: { note?: Row; shot?: Row; i: number }[] = [
    ...notes.filter((n) => !n.after_shot_id || !known.has(n.after_shot_id)).map((note) => ({ note, i: -1 })),
    ...shots.flatMap((shot, i) => [{ shot, i }, ...notes.filter((n) => n.after_shot_id === shot.id).map((note) => ({ note, i }))]),
  ];
  const addNote = (at: Partial<Pos> = {}) => a.run(async () => {
    await api(`episodes/${episode}/notes`, { body: { pos_x: at.x, pos_y: at.y } });
    await mutate();
  });
  // Moves a note to sit after the shot at this position; -1 puts it before the first shot.
  const moveNote = (id: string, i: number) => a.run(async () => {
    await api(`notes/${id}`, { method: "PATCH", body: { after_shot_id: i < 0 ? null : shots[Math.min(i, shots.length - 1)].id } });
    await mutate();
  });
  const threads = comments.filter((c) => !c.parent_id && !c.done);
  const unseen = comments.filter((c) => !c.seen && !c.from_maker).length;
  const countFor = (id: string) => threads.filter((c) => c.shot_id === id).length;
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
      <div data-region="board-tools" className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-64 text-sm text-dim">
          {!shots.length ? "A storyboard is a row of panels, one per shot."
            : canvas ? "Drag a panel by its top bar to place it anywhere. Its number sets the shot order, and the dashed line follows that order."
            : "Each panel is one shot: its picture, then what happens in the frame. Drag a panel by its picture to change the order."}
        </p>
        {shots.length > 0 && (
          <div role="group" aria-label="Board layout" data-region="layout" className="flex rounded-lg border border-line p-0.5">
            {(["Grid", "Canvas"] as const).map((v) => (
              <button key={v} aria-pressed={layout === v} onClick={() => setLayout(v)} className={cx("rounded-md px-3 py-1 text-sm font-medium", layout === v ? "bg-raised text-ink" : "text-dim hover:text-ink")}>{v}</button>
            ))}
          </div>
        )}
        {shots.length > 0 && !canvas && <Button onClick={() => addNote()}>Add note</Button>}
        {shots.length > 0 && <Button busy={scripting} disabled={!hasPictures} onClick={onScript}>{scripting ? "Writing from the pictures" : "Write script from pictures"}</Button>}
        {(comments.length > 0 || shared) && <Button data-region="comments" onClick={() => setReading(true)}>{threads.length ? `Comments (${threads.length})` : "Comments"}{unseen > 0 && <span className="ml-2 rounded-full bg-accent px-1.5 py-px text-[11px] font-semibold text-accent-ink">{unseen} new</span>}</Button>}
        {shots.length > 0 && <Button data-region="share" onClick={() => setSharing(true)}>{shared ? "Shared" : "Share"}</Button>}
      </div>
      {sharing && <ShareDialog episode={episode} shared={shared} mutate={mutate} onClose={() => setSharing(false)} />}
      {reading && <CommentsDialog episode={episode} comments={comments} shots={shots} shared={shared} mutate={mutate} onClose={() => setReading(false)} />}
      <ErrorNote>{a.error}</ErrorNote>
      {canvas && (
        <Canvas
          items={items} shots={shots} scroller={scroller} zoom={zoom} setZoom={setZoom} patch={patch} onAddNote={addNote}
          onTidy={() => a.run(async () => { await api(`episodes/${episode}/tidy`, { method: "POST" }); await mutate(); })}
          renderShot={(s, i, handle) => (
            <Frame
              s={s} takes={takes[s.id] ?? []} characters={characters} mutate={mutate} patch={patch} onOpen={onOpen} library={library}
              first={i === 0} last={i === shots.length - 1} onMove={(by) => move(s.id, i + by)} total={shots.length} onPlace={(to) => move(s.id, to)} handle={handle}
              comments={countFor(s.id)} onComments={() => setReading(true)}
              dragging={false} over={false} onDragStart={() => {}} onDragEnd={() => {}} onDragOver={() => {}} onDropShot={() => {}} onDropNote={() => {}}
            />
          )}
          renderNote={(n, handle) => <Note n={n} patch={patch} mutate={mutate} handle={handle} />}
        />
      )}
      {!canvas && (
        <ol className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {items.map(({ shot: s, note: n, i }) => n ? (
            <li key={n.id} className="min-w-0">
              <Note n={n} patch={patch} mutate={mutate} onMove={(by) => moveNote(n.id, i + by)} canEarlier={i >= 0} canLater={i < shots.length - 1} />
            </li>
          ) : s && (
            <li key={s.id} className="flex min-w-0">
              <Frame
                s={s} takes={takes[s.id] ?? []} characters={characters} mutate={mutate} patch={patch} onOpen={onOpen} library={library}
                first={i === 0} last={i === shots.length - 1} onMove={(by) => move(s.id, i + by)} total={shots.length} onPlace={(to) => move(s.id, to)}
                comments={countFor(s.id)} onComments={() => setReading(true)}
                dragging={drag === s.id} over={target === s.id && drag !== s.id}
                onDragStart={() => setDrag(s.id)} onDragEnd={() => { setDrag(null); setTarget(null); }}
                onDragOver={() => setTarget(s.id)}
                onDropShot={() => { if (drag) move(drag, i); setDrag(null); setTarget(null); }}
                onDropNote={(id) => { setTarget(null); void moveNote(id, i); }}
              />
            </li>
          ))}
          {drop}
        </ol>
      )}
      {shots.length === 0 && (
        <div data-region="templates">
          <h3 className="mb-2 text-sm font-semibold">Or start with a template</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            {templates.map((tpl) => (
              <button key={tpl.key} disabled={a.busy} onClick={() => a.run(async () => { await api(`episodes/${episode}/template`, { body: { template: tpl.key } }); await mutate(); })} className="rounded-xl border border-line bg-panel p-4 text-left hover:border-accent disabled:opacity-50">
                <div className="mb-3 flex gap-1" aria-hidden>
                  {Array.from({ length: tpl.panels }, (_, i) => <span key={i} className="h-9 flex-1 rounded-sm border border-line bg-raised" />)}
                </div>
                <div className="font-medium">{tpl.name}</div>
                <p className="mt-0.5 text-sm text-dim">{tpl.about}</p>
              </button>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}

type FrameProps = {
  s: Row; takes: Row[]; characters: Row[]; mutate: Props["mutate"]; patch: Props["patch"]; onOpen: Props["onOpen"];
  first: boolean; last: boolean; onMove: (by: number) => void;
  dragging: boolean; over: boolean; onDragStart: () => void; onDragEnd: () => void; onDragOver: () => void; onDropShot: () => void; onDropNote: (id: string) => void;
  library: boolean; total: number; onPlace: (to: number) => void; comments: number; onComments: () => void;
  /** On the free canvas: the handlers that let the top bar move the panel. */
  handle?: Handle;
};
type Handle = Pick<React.HTMLAttributes<HTMLElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel">;

function Frame({ s, takes, characters, mutate, patch, onOpen, first, last, onMove, dragging, over: overRow, onDragStart, onDragEnd, onDragOver, onDropShot, onDropNote, library, total, onPlace, comments, onComments, handle }: FrameProps) {
  const [choosing, setChoosing] = useState(false);
  const a = useAction();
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
    <div
      data-shot={s.idx}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(SHOT) || e.dataTransfer.types.includes(NOTE)) { e.preventDefault(); onDragOver(); } }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes(SHOT)) { e.preventDefault(); onDropShot(); }
        else if (e.dataTransfer.types.includes(NOTE)) { e.preventDefault(); onDropNote(e.dataTransfer.getData(NOTE)); }
      }}
      className={cx("flex w-full min-w-0 flex-col rounded-xl border bg-panel", overRow ? "border-accent" : "border-line", dragging && "opacity-50", handle && "shadow-sm")}
    >
      {choosing && <PictureDialog shot={s} current={still?.asset_id} library={library} mutate={mutate} onClose={() => setChoosing(false)} />}
      <div className={cx("flex items-center gap-x-1 gap-y-1 px-2 pt-2", !handle && "flex-wrap")}>
        {handle ? (
          <>
            <span {...handle} title="Drag to move" className="-my-1 flex min-w-0 flex-1 cursor-move touch-none select-none items-center gap-1.5 self-stretch py-1 text-dim">
              <span aria-hidden className="text-xs leading-none tracking-tighter">⋮⋮</span>
              <span className="text-[11px] font-medium">Shot</span>
            </span>
            <Select aria-label={`Position of shot ${s.idx} in the order`} value={s.idx} onChange={(e) => onPlace(Number(e.target.value) - 1)} className="!h-7 !w-auto !py-0 !pl-2 font-mono text-xs">
              {Array.from({ length: total }, (_, i) => <option key={i} value={i + 1}>{String(i + 1).padStart(2, "0")}</option>)}
            </Select>
          </>
        ) : (
          <>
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
          </>
        )}
        <Select aria-label="Seconds" value={s.seconds} onChange={(e) => p({ seconds: Number(e.target.value) })} className={cx("!h-7 !w-auto !py-0 !pl-2 text-xs", !handle && "ml-auto")}>
          {Array.from({ length: 14 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}s</option>)}
        </Select>
      </div>
      <div className="p-2">
        <button
          aria-label={still ? `Change the picture of shot ${s.idx}` : `Add a picture to shot ${s.idx}`}
          draggable={!handle}
          onDragStart={(e) => { e.dataTransfer.setData(SHOT, s.id); e.dataTransfer.effectAllowed = "move"; onDragStart(); }}
          onDragEnd={onDragEnd}
          onClick={() => setChoosing(true)}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); e.stopPropagation(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { if (e.dataTransfer.types.includes(SHOT)) return; e.preventDefault(); e.stopPropagation(); setOver(false); upload(images(e.dataTransfer.files)[0]); }}
          className={cx("group relative block aspect-[9/16] w-full overflow-hidden rounded-lg border bg-raised", over ? "border-accent" : still ? "border-line hover:border-dim" : "border-dashed border-dim hover:border-accent", a.busy && "working")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {still && <img src={asset(still.asset_id)} alt="" loading="lazy" className="size-full object-cover" />}
          {!still && !a.busy && <span className="absolute inset-0 grid place-content-center px-3 text-center text-sm text-dim">{s.guide || "Add the picture for this shot"}<span className="mt-1 block text-[11px]">Upload, library, sketch or video</span></span>}
          {(still || a.busy) && (
            <span className={cx("absolute inset-x-0 bottom-0 bg-panel/90 px-1 py-1 text-center text-[11px] font-medium text-dim", !a.busy && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>
              {a.busy ? "Uploading" : "Change picture"}
            </span>
          )}
        </button>
      </div>
      <div className="grid flex-1 content-start gap-2 px-2 pb-2">
        <label>
          <span className={label}>What happens</span>
          <AutoText rows={3} value={s.picture} onSave={(v) => p({ picture: v })} placeholder={s.guide || "Describe the frame"} className="!px-2 !py-1.5" />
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
        {comments > 0 && <button className="text-xs font-medium text-accent hover:underline" onClick={onComments}>{comments} {comments === 1 ? "comment" : "comments"}</button>}
        <Button small kind={s.approved ? "plain" : "primary"} className="ml-auto" onClick={() => p({ approved: !s.approved })}>{s.approved ? "Approved ✓" : "Approve"}</Button>
      </div>
    </div>
  );
}

/** A text-only card for an act break or a direction. It is never a shot, so no step makes anything from it. */
function Note({ n, patch, mutate, onMove, canEarlier, canLater, handle }: { n: Row; patch: Props["patch"]; mutate: Props["mutate"]; onMove?: (by: number) => void; canEarlier?: boolean; canLater?: boolean; handle?: Handle }) {
  const a = useAction();
  return (
    <div
      data-note
      draggable={!handle}
      onDragStart={(e) => { if ((e.target as HTMLElement).closest("textarea")) return e.preventDefault(); e.dataTransfer.setData(NOTE, n.id); e.dataTransfer.effectAllowed = "move"; }}
      className={cx("rounded-xl border border-accent/40 bg-accent/10", handle && "shadow-sm")}
    >
      <div className="flex items-center gap-1 px-2 pt-2">
        <span {...handle} title={handle ? "Drag to move" : "Drag onto a panel to put this note after it"} className={cx("flex flex-1 select-none items-center gap-1.5 self-stretch text-[11px] font-semibold text-accent", handle ? "cursor-move touch-none" : "cursor-grab")}>
          <span aria-hidden className="text-xs leading-none tracking-tighter">⋮⋮</span>Note
        </span>
        {onMove && <Button small kind="ghost" aria-label="Move note earlier" disabled={!canEarlier} onClick={() => onMove(-1)} className="!px-1.5">←</Button>}
        {onMove && <Button small kind="ghost" aria-label="Move note later" disabled={!canLater} onClick={() => onMove(1)} className="!px-1.5">→</Button>}
        <Button small kind="ghost" aria-label="Delete note" className="!px-1.5" onClick={() => a.run(async () => { await api(`notes/${n.id}`, { method: "DELETE" }); await mutate(); })}>✕</Button>
      </div>
      <div className="p-2">
        <AutoText rows={3} value={n.body} onSave={(v) => patch(`notes/${n.id}`, { body: v })} placeholder="Act break, direction or reminder" className="!border-transparent !bg-transparent !px-1 !py-1 font-medium focus:!border-line focus:!bg-panel" />
        {a.error && <p className="text-xs text-bad">{a.error}</p>}
      </div>
    </div>
  );
}

type CanvasProps = {
  items: { note?: Row; shot?: Row; i: number }[]; shots: Row[]; scroller: React.RefObject<HTMLDivElement | null>;
  zoom: number; setZoom: (z: number) => void; patch: Props["patch"]; onAddNote: (at: Pos) => void; onTidy: () => void;
  renderShot: (s: Row, i: number, handle: Handle) => React.ReactNode; renderNote: (n: Row, handle: Handle) => React.ReactNode;
};

/** The free canvas: panels and notes sit wherever they are dragged. Where a card sits never changes the shot order. */
function Canvas({ items, shots, scroller, zoom, setZoom, patch, onAddNote, onTidy, renderShot, renderNote }: CanvasProps) {
  // Places being dragged, or saved and not yet back from the server.
  const [moved, setMoved] = useState<Record<string, Pos>>({});
  const [grab, setGrab] = useState<{ id: string; px: number; py: number; x: number; y: number } | null>(null);
  const at = (row: Row, seq: number): Pos => moved[row.id] ?? (row.pos_x != null && row.pos_y != null ? { x: row.pos_x, y: row.pos_y } : autoPos(seq));
  const placed = items.map((it, seq) => ({ ...it, row: (it.shot ?? it.note)!, pos: at((it.shot ?? it.note)!, seq) }));
  const handleFor = (row: Row, path: string, pos: Pos): Handle => ({
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); setGrab({ id: row.id, px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }); },
    onPointerMove: (e) => {
      const g = grab;
      if (!g || g.id !== row.id) return;
      const snap = (v: number) => Math.max(0, Math.round(v / 8) * 8);
      setMoved((m) => ({ ...m, [row.id]: { x: snap(g.x + (e.clientX - g.px) / zoom), y: snap(g.y + (e.clientY - g.py) / zoom) } }));
    },
    onPointerUp: () => {
      const g = grab, to = moved[row.id];
      setGrab(null);
      if (!g || !to || (to.x === g.x && to.y === g.y)) return;
      void patch(path, { pos_x: to.x, pos_y: to.y });
    },
    onPointerCancel: () => setGrab(null),
  });
  const width = Math.max(1400, ...placed.map((p) => p.pos.x + CARD + 480));
  const height = Math.max(900, ...placed.map((p) => p.pos.y + CELL_Y + 240));
  const posOf = (id: string): Pos => placed.find((x) => x.row.id === id)!.pos;
  const steps = [0.5, 0.75, 1];
  // The first empty spot in view, reading left to right and then down, so a new note never lands on top of a card.
  const freeSpot = (): Pos => {
    const el = scroller.current;
    const left = Math.round((el?.scrollLeft ?? 0) / zoom / 8) * 8 + 24, top = Math.round((el?.scrollTop ?? 0) / zoom / 8) * 8 + 24;
    const taken = (x: number, y: number) => placed.some((p) => x < p.pos.x + CARD + 16 && x + CARD + 16 > p.pos.x && y < p.pos.y + (p.shot ? CELL_Y - 24 : NOTE_H) + 16 && y + NOTE_H + 16 > p.pos.y);
    for (let y = top; y < top + 2400; y += 48) for (let x = left; x < left + 1600; x += 48) if (!taken(x, y)) return { x, y };
    return { x: left, y: top };
  };
  return (
    <div data-region="canvas" className="overflow-hidden rounded-xl border border-line">
      <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <span className="text-sm text-dim">{shots.length} {shots.length === 1 ? "panel" : "panels"}</span>
        <Button small className="ml-auto" onClick={() => onAddNote(freeSpot())}>Add note</Button>
        <Button small kind="ghost" onClick={() => { setMoved({}); onTidy(); }}>Tidy up</Button>
        <Button small aria-label="Zoom out" disabled={zoom <= steps[0]} onClick={() => setZoom(steps[Math.max(0, steps.indexOf(zoom) - 1)])}>−</Button>
        <span className="w-10 text-center font-mono text-xs text-dim">{Math.round(zoom * 100)}%</span>
        <Button small aria-label="Zoom in" disabled={zoom >= 1} onClick={() => setZoom(steps[Math.min(steps.length - 1, steps.indexOf(zoom) + 1)])}>+</Button>
      </div>
      <div ref={scroller} className="h-[72vh] overflow-auto bg-raised" style={{ backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)", backgroundSize: `${24 * zoom}px ${24 * zoom}px` }}>
        <div style={{ width: width * zoom, height: height * zoom }}>
          <div className="relative origin-top-left" style={{ width, height, transform: `scale(${zoom})` }}>
            <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0 text-dim">
              <defs><marker id="sdf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="currentColor" /></marker></defs>
              {shots.slice(1).map((s, i) => <line key={s.id} {...arrow(posOf(shots[i].id), posOf(s.id))} stroke="currentColor" strokeWidth={1.5} strokeDasharray="6 6" markerEnd="url(#sdf-arrow)" />)}
            </svg>
            {placed.map(({ shot, note, i, pos }) => (
              <div key={(shot ?? note)!.id} className="absolute" style={{ left: pos.x, top: pos.y, width: CARD, zIndex: grab?.id === (shot ?? note)!.id ? 2 : 1 }}>
                {shot ? renderShot(shot, i, handleFor(shot, `shots/${shot.id}`, pos)) : renderNote(note!, handleFor(note!, `notes/${note!.id}`, pos))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What people wrote on the shared page. The maker reads, answers and clears them here. */
function CommentsDialog({ episode, comments, shots, shared, mutate, onClose }: { episode: string; comments: Row[]; shots: Row[]; shared: boolean; mutate: Props["mutate"]; onClose: () => void }) {
  const a = useAction();
  const [answering, setAnswering] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [tab, setTab] = useState<"Open" | "Done">("Open");
  // What was unread when the list opened keeps its "New" tag until the list is closed.
  const [fresh] = useState(() => new Set<string>(comments.filter((c) => !c.seen && !c.from_maker).map((c) => c.id)));
  useEffect(() => {
    if (fresh.size) void api(`episodes/${episode}/comments/seen`, { method: "POST" }).then(() => mutate(), () => {});
  }, [episode, fresh, mutate]);
  const remove = (id: string) => a.run(async () => { await api(`comments/${id}`, { method: "DELETE" }); await mutate(); });
  const reply = (id: string) => a.run(async () => { await api(`comments/${id}/reply`, { body: { body: text } }); setText(""); setAnswering(null); await mutate(); });
  const mark = (id: string, done: boolean) => a.run(async () => { await api(`comments/${id}`, { method: "PATCH", body: { done } }); await mutate(); });
  const roots = comments.filter((c) => !c.parent_id);
  const threads = roots.filter((c) => !!c.done === (tab === "Done"));
  const isNew = (id: string) => fresh.has(id) && <span className="ml-1.5 rounded bg-accent px-1 py-px text-[10px] font-semibold text-accent-ink">New</span>;
  return (
    <Modal title="Comments" onClose={onClose} wide>
      {roots.length > 0 && (
        <div role="tablist" className="-mt-1 mb-4 flex gap-1 border-b border-line">
          {(["Open", "Done"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-medium", tab === t ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
              {t} ({roots.filter((c) => !!c.done === (t === "Done")).length})
            </button>
          ))}
        </div>
      )}
      {threads.length === 0 && <p className="text-sm text-dim">{roots.length ? (tab === "Open" ? "Nothing open. Every comment is marked done." : "Nothing is marked done yet.") : shared ? "No comments yet. People with the share link can leave them on any panel." : "No comments."}</p>}
      <ul className="divide-y divide-line">
        {threads.map((c) => {
          const shot = shots.find((s) => s.id === c.shot_id);
          return (
            <li key={c.id} data-thread className="py-3 first:pt-0">
              <div className="flex gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-dim"><span className="font-semibold text-ink">{c.author}</span>{isNew(c.id)} · {shot ? `Shot ${String(shot.idx).padStart(2, "0")}` : "Whole board"} · {ago(c.created_at)}</div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm">{c.body}</p>
                </div>
                <Button small disabled={a.busy} onClick={() => mark(c.id, !c.done)}>{c.done ? "Reopen" : "Mark done"}</Button>
                <Button small kind="ghost" disabled={a.busy} onClick={() => remove(c.id)}>Delete</Button>
              </div>
              <ul className="ml-4 mt-2 grid gap-2 border-l border-line pl-3 empty:hidden">
                {comments.filter((r) => r.parent_id === c.id).map((r) => (
                  <li key={r.id} className="flex gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-dim"><span className="font-semibold text-ink">{r.author}</span>{r.from_maker && <span className="ml-1.5 rounded bg-accent/15 px-1 py-px text-[10px] font-semibold text-accent">Maker</span>}{isNew(r.id)} · {ago(r.created_at)}</div>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{r.body}</p>
                    </div>
                    <Button small kind="ghost" disabled={a.busy} onClick={() => remove(r.id)}>Delete</Button>
                  </li>
                ))}
              </ul>
              {answering === c.id ? (
                <form className="ml-4 mt-2 flex gap-2 pl-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void reply(c.id); }}>
                  <Input autoFocus value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${c.author}`} aria-label={`Reply to ${c.author}`} />
                  <Button kind="primary" type="submit" busy={a.busy} disabled={!text.trim()}>Reply</Button>
                </form>
              ) : (
                <button className="mt-1.5 text-xs font-medium text-accent hover:underline" onClick={() => { setAnswering(c.id); setText(""); }}>Reply</button>
              )}
            </li>
          );
        })}
      </ul>
      <ErrorNote>{a.error}</ErrorNote>
      <div className="mt-4 flex"><Button kind="ghost" small className="ml-auto" onClick={onClose}>Done</Button></div>
    </Modal>
  );
}

/** Turns the view-only link on, shows it, and turns it off again. */
function ShareDialog({ episode, shared, mutate, onClose }: { episode: string; shared: boolean; mutate: Props["mutate"]; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const a = useAction();
  const start = () => a.run(async () => { const r = await api<{ url: string }>(`episodes/${episode}/share`, { method: "POST" }); setUrl(r.url); await mutate(); });
  const stop = () => a.run(async () => { await api(`episodes/${episode}/share`, { method: "DELETE" }); setUrl(""); await mutate(); onClose(); });
  return (
    <Modal title="Share this storyboard" onClose={onClose}>
      <p className="text-sm text-dim">Anyone with the link can view the board and leave comments without an account. They cannot change anything, and the page prints as a PDF.</p>
      {url ? (
        <div className="mt-4 flex gap-2">
          <Input readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} className="font-mono text-xs" />
          <Button kind="primary" onClick={() => { void navigator.clipboard.writeText(url); setCopied(true); }}>{copied ? "Copied" : "Copy"}</Button>
        </div>
      ) : (
        <div className="mt-4"><Button kind="primary" busy={a.busy} onClick={start}>{shared ? "Show the link" : "Create a share link"}</Button></div>
      )}
      <div className="mt-3"><ErrorNote>{a.error}</ErrorNote></div>
      <div className="mt-5 flex items-center gap-2">
        {url && <a href={url} target="_blank" rel="noreferrer" className="text-sm text-dim hover:text-ink">Open the shared page</a>}
        {(shared || url) && <Button kind="danger" small className="ml-auto" onClick={stop}>Stop sharing</Button>}
        <Button kind="ghost" small className={shared || url ? "" : "ml-auto"} onClick={onClose}>Done</Button>
      </div>
    </Modal>
  );
}

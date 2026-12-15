"use client";
import { useEffect, useRef, useState } from "react";
import { api, asset, useApi } from "@/lib/client";
import { Button, ErrorNote, Input, Modal, cx, useAction } from "@/components/ui";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Props = { shot: Row; current?: string; library: boolean; mutate: () => Promise<unknown>; onClose: () => void };
const TABS = ["Upload", "Library", "Sketch", "Video"] as const;

/** Every way to give a shot its picture: your own file, a stock photo, a quick sketch, or a frame from a video. */
export function PictureDialog({ shot, current, library, mutate, onClose }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Upload");
  const a = useAction();
  // Sends a picture, or a clip, to the shot and closes when it is saved.
  const send = (file: Blob, name: string, kind: "image" | "video" = "image") => a.run(async () => {
    const form = new FormData();
    form.append("file", file, name);
    await api(`shots/${shot.id}/${kind}`, { form });
    await mutate();
    onClose();
  });
  return (
    <Modal title={`Picture for shot ${String(shot.idx).padStart(2, "0")}`} onClose={onClose} wide>
      <div role="tablist" className="-mt-1 mb-4 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-medium", tab === t ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>{t}</button>
        ))}
      </div>
      {tab === "Upload" && <Upload busy={a.busy} onFile={(f) => send(f, f.name)} />}
      {tab === "Library" && <Library on={library} busy={a.busy} onPick={(photo) => a.run(async () => { await api(`shots/${shot.id}/library`, { body: { photo } }); await mutate(); onClose(); })} />}
      {tab === "Sketch" && <Sketch current={current} busy={a.busy} onSave={(b) => send(b, "sketch.png")} />}
      {tab === "Video" && <VideoFrame busy={a.busy} onFrame={(b) => send(b, "frame.jpg")} onClip={(f) => send(f, f.name, "video")} />}
      <div className="mt-3"><ErrorNote>{a.error}</ErrorNote></div>
      <div className="mt-4 flex"><Button kind="ghost" small className="ml-auto" onClick={onClose}>Cancel</Button></div>
    </Modal>
  );
}

function Upload({ busy, onFile }: { busy: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/")); if (f) onFile(f); }}
      className={cx("flex flex-col items-center rounded-xl border border-dashed px-4 py-10 text-center", over ? "border-accent bg-accent/10" : "border-line")}
    >
      <p className="font-medium">Drop a picture here</p>
      <p className="mt-1 text-sm text-dim">PNG, JPEG or WebP, up to 12 MB. Tall pictures fit the frame best.</p>
      <Button kind="primary" className="mt-4" busy={busy} onClick={() => input.current?.click()}>Choose a picture</Button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </div>
  );
}

function Library({ on, busy, onPick }: { on: boolean; busy: boolean; onPick: (id: number) => void }) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const { data, error, isLoading } = useApi<{ photos: { id: number; thumb: string; by: string; link: string; alt: string }[] }>(on ? `library?q=${encodeURIComponent(q)}` : null);
  if (!on) return (
    <div className="rounded-xl border border-line bg-raised px-4 py-8 text-center">
      <p className="font-medium">The picture library is not switched on yet</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-dim">It searches free stock photos from Pexels. Whoever runs this studio switches it on by adding a Pexels key to the server as PEXELS_API_KEY.</p>
    </div>
  );
  return (
    <div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}>
        <Input autoFocus type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search free photos, for example: rainy street at night" aria-label="Search the picture library" />
        <Button type="submit">Search</Button>
      </form>
      <p className="mt-2 text-xs text-dim">Photos provided by <a className="underline" href="https://www.pexels.com" target="_blank" rel="noreferrer">Pexels</a>. Free to use.</p>
      {error && <div className="mt-3"><ErrorNote>{error.message}</ErrorNote></div>}
      {isLoading && <p className="mt-6 text-center text-sm text-dim">Searching…</p>}
      {data && data.photos.length === 0 && <p className="mt-6 text-center text-sm text-dim">No photos match “{q}”. Try fewer or simpler words.</p>}
      <ul className={cx("mt-3 grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4", busy && "pointer-events-none opacity-60")}>
        {data?.photos.map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p.id)} aria-label={`Use this photo${p.alt ? `: ${p.alt}` : ""}`} className="block aspect-[9/16] w-full overflow-hidden rounded-lg border border-line bg-raised hover:border-accent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.thumb} alt={p.alt} loading="lazy" className="size-full object-cover" />
            </button>
            <a href={p.link} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-[11px] text-dim hover:text-ink">{p.by}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

const INKS = [["Black", "#1b1c1f"], ["Grey", "#8a8f99"], ["Red", "#c2352b"], ["Blue", "#2b63c2"]] as const;
const PENS = [["Fine", 3], ["Medium", 7], ["Thick", 16]] as const;
type Stroke = { ink: string; pen: number; points: [number, number][] };

/** A quick pen sketch on a 9:16 frame, on blank paper or over the shot's current picture. */
function Sketch({ current, busy, onSave }: { current?: string; busy: boolean; onSave: (b: Blob) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLImageElement | null>(null);
  const live = useRef<Stroke | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [ink, setInk] = useState<string>(INKS[0][1]);
  const [pen, setPen] = useState<number>(PENS[1][1]);
  const [over, setOver] = useState(false);
  const [loaded, setLoaded] = useState(0);

  const paint = (list: Stroke[]) => {
    const c = canvas.current, g = c?.getContext("2d");
    if (!c || !g) return;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    const img = back.current;
    if (over && img?.complete && img.naturalWidth) {
      const k = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
      g.globalAlpha = 0.55;
      g.drawImage(img, (c.width - img.naturalWidth * k) / 2, (c.height - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
      g.globalAlpha = 1;
    }
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const s of list) {
      g.strokeStyle = s.ink;
      g.lineWidth = s.pen;
      g.beginPath();
      s.points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (s.points.length === 1) g.lineTo(s.points[0][0] + 0.1, s.points[0][1]);
      g.stroke();
    }
  };
  useEffect(() => { paint(strokes); }); // repaint after every change
  useEffect(() => {
    if (!current) return;
    const img = new Image();
    img.onload = () => setLoaded((n) => n + 1);
    img.src = asset(current);
    back.current = img;
  }, [current]);
  void loaded;

  const point = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height];
  };
  const end = () => { const s = live.current; live.current = null; if (s) setStrokes((l) => [...l, s]); };
  return (
    <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
      <canvas
        ref={canvas} width={540} height={960} aria-label="Sketch area"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); live.current = { ink, pen, points: [point(e)] }; paint([...strokes, live.current]); }}
        onPointerMove={(e) => { if (!live.current) return; live.current.points.push(point(e)); paint([...strokes, live.current]); }}
        onPointerUp={end} onPointerCancel={end}
        className="mx-auto h-[42vh] max-h-[560px] sm:h-[56vh] w-auto cursor-crosshair touch-none rounded-lg border border-line bg-white"
      />
      <div className="grid content-start gap-4 text-sm">
        <div>
          <div className="mb-1.5 text-xs font-medium text-dim">Colour</div>
          <div className="flex gap-2">
            {INKS.map(([name, hex]) => <button key={hex} aria-label={name} aria-pressed={ink === hex} onClick={() => setInk(hex)} className={cx("size-8 rounded-full border-2", ink === hex ? "border-accent" : "border-line")} style={{ background: hex, boxShadow: "inset 0 0 0 2px var(--panel)" }} />)}
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-dim">Pen</div>
          <div className="flex gap-1">
            {PENS.map(([name, w]) => <Button key={w} small aria-pressed={pen === w} kind={pen === w ? "plain" : "ghost"} onClick={() => setPen(w)}>{name}</Button>)}
          </div>
        </div>
        {current && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} className="size-4 accent-[var(--accent)]" />
            Draw over the current picture
          </label>
        )}
        <div className="flex gap-2">
          <Button small disabled={!strokes.length} onClick={() => setStrokes((l) => l.slice(0, -1))}>Undo</Button>
          <Button small disabled={!strokes.length} onClick={() => setStrokes([])}>Clear</Button>
        </div>
        <Button kind="primary" busy={busy} disabled={!strokes.length} onClick={() => canvas.current?.toBlob((b) => b && onSave(b), "image/png")}>Use this sketch</Button>
        <p className="text-xs text-dim">The sketch becomes the picture for this shot. When pictures are made for this shot, the artist follows it as your reference.</p>
      </div>
    </div>
  );
}

/** Pick a moment from your own video as the shot's picture, or use the whole clip as the shot. The frame is cut in the browser. */
function VideoFrame({ busy, onFrame, onClip }: { busy: boolean; onFrame: (b: Blob) => void; onClip: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [bad, setBad] = useState("");
  const choose = (f?: File) => {
    if (!f) return;
    if (url) URL.revokeObjectURL(url);
    setBad("");
    setFile(f);
    setUrl(URL.createObjectURL(f));
  };
  const frame = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return setBad("Wait for the video to load, then try again.");
    // Crop the middle of the frame to 9:16 so it fills the panel.
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 1920;
    const k = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
    c.getContext("2d")!.drawImage(v, (c.width - v.videoWidth * k) / 2, (c.height - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
    c.toBlob((b) => b && onFrame(b), "image/jpeg", 0.9);
  };
  const picker = <input ref={input} type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />;
  if (!file) return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line px-4 py-10 text-center">
      <p className="font-medium">Choose a video of your own</p>
      <p className="mt-1 max-w-sm text-sm text-dim">Stop it on the moment you want and use that frame as the picture, or use the whole clip as the video for this shot.</p>
      <Button kind="primary" className="mt-4" onClick={() => input.current?.click()}>Choose a video</Button>
      {picker}
    </div>
  );
  const tooBig = file.size > 80 * 1024 * 1024;
  const mp4 = /mp4|quicktime/.test(file.type);
  return (
    <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
      <video ref={video} src={url} controls playsInline muted onError={() => setBad("This browser cannot play that video. Try an MP4.")} className="mx-auto h-[50vh] max-h-[480px] rounded-lg border border-line bg-black" />
      <div className="grid content-start gap-3 text-sm">
        <p className="truncate font-medium">{file.name}</p>
        <p className="text-dim">Pause on the moment you want.</p>
        <Button kind="primary" busy={busy} onClick={frame}>Use this frame as the picture</Button>
        <Button busy={busy} disabled={tooBig || !mp4} onClick={() => onClip(file)}>Use the clip as the video for this shot</Button>
        {(tooBig || !mp4) && <p className="text-xs text-dim">{tooBig ? "Clips over 80 MB cannot be used whole. You can still take a frame." : "Only MP4 and MOV clips can be used whole. You can still take a frame."}</p>}
        <button className="justify-self-start text-xs text-dim underline hover:text-ink" onClick={() => input.current?.click()}>Choose another video</button>
        {bad && <p className="text-xs text-bad">{bad}</p>}
        {picker}
      </div>
    </div>
  );
}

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
};

const images = (list: FileList | null) => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * The episode as a storyboard: each row is one shot, with its frame on the left and its script on the right.
 * Dropping pictures on the board adds one shot per picture; dropping one on a frame replaces that shot's picture.
 */
export function Storyboard({ episode, shots, takes, characters, mutate, patch, onOpen }: Props) {
  const a = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = (files: File[]) => {
    if (!files.length) return;
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    void a.run(async () => { await api(`episodes/${episode}/storyboard`, { form }); await mutate(); });
  };
  return (
    <div data-region="storyboard" className="space-y-3">
      {shots.length > 0 && (
        <ol className="divide-y divide-line rounded-xl border border-line bg-panel">
          {shots.map((s) => <Frame key={s.id} s={s} takes={takes[s.id] ?? []} characters={characters} mutate={mutate} patch={patch} onOpen={onOpen} />)}
        </ol>
      )}
      <div
        data-region="board-drop"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(images(e.dataTransfer.files)); }}
        className={cx("rounded-xl border border-dashed px-6 py-8 text-center", over ? "border-accent bg-accent/10" : "border-line")}
      >
        <p className="font-medium">{shots.length ? "Add more frames" : "Start the storyboard with your own pictures"}</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-dim">Drop pictures here. Each one becomes a shot, in order, with its script beside it.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button kind="primary" busy={a.busy} onClick={() => input.current?.click()}>Choose pictures</Button>
          <Button onClick={() => a.run(async () => { await api(`episodes/${episode}/shots`, { method: "POST" }); await mutate(); })}>Add an empty shot</Button>
        </div>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { add(images(e.target.files)); e.target.value = ""; }} />
        <div className="mx-auto mt-3 max-w-md"><ErrorNote>{a.error}</ErrorNote></div>
      </div>
    </div>
  );
}

function Frame({ s, takes, characters, mutate, patch, onOpen }: { s: Row; takes: Row[]; characters: Row[]; mutate: Props["mutate"]; patch: Props["patch"]; onOpen: Props["onOpen"] }) {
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
  return (
    <li className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 p-3 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-4 sm:p-4">
      <div>
        <button
          aria-label={still ? `Replace the picture of shot ${s.idx}` : `Add a picture to shot ${s.idx}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); upload(images(e.dataTransfer.files)[0]); }}
          className={cx("group relative block aspect-[9/16] w-full overflow-hidden rounded-lg border bg-raised", over ? "border-accent" : "border-line hover:border-dim", a.busy && "working")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {still && <img src={asset(still.asset_id)} alt="" loading="lazy" className="size-full object-cover" />}
          <span className={cx("absolute inset-x-0 bottom-0 bg-panel/90 px-1 py-1 text-center text-[11px] font-medium text-dim", still && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>
            {a.busy ? "Uploading" : still ? "Replace" : "Add picture"}
          </span>
        </button>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <div className="grid content-start gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-dim">SHOT {String(s.idx).padStart(2, "0")}</span>
          <Select aria-label="Seconds" value={s.seconds} onChange={(e) => p({ seconds: Number(e.target.value) })} className="!h-7 !w-auto !py-0 text-xs">
            {Array.from({ length: 14 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}s</option>)}
          </Select>
          <button className="ml-auto text-xs text-dim hover:text-ink" onClick={() => onOpen(s.id)}>Takes</button>
          <Button small kind={s.approved ? "plain" : "primary"} onClick={() => p({ approved: !s.approved })}>{s.approved ? "Approved ✓" : "Approve"}</Button>
        </div>
        <AutoText rows={2} value={s.picture} onSave={(v) => p({ picture: v })} placeholder="What happens in this shot" />
        <div className="grid gap-2 sm:grid-cols-[170px_minmax(0,1fr)]">
          <Select aria-label="Who speaks" value={s.speaker_id ?? ""} onChange={(e) => p({ speaker_id: e.target.value || null })}>
            <option value="">No one speaks</option>
            {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <AutoText value={s.line} onSave={(v) => p({ line: v })} placeholder="The line, if someone speaks" />
        </div>
        {s.line && <AutoText value={s.delivery} onSave={(v) => p({ delivery: v })} placeholder="How to say it" />}
        {a.error && <p className="text-xs text-bad">{a.error}</p>}
      </div>
    </li>
  );
}

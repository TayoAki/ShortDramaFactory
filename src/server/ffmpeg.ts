import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    p.on("error", (e) => reject(new Error(`${bin} is not available on the server: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${bin} failed: ${err.split("\n").slice(-6).join(" ").trim()}`))));
  });
}

export const ffmpeg = (args: string[]) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

export async function duration(file: string): Promise<number> {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(out.trim()) || 0;
}

export async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdf-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function toMp3(buf: Buffer): Promise<Buffer> {
  return withTmp(async (dir) => {
    const src = path.join(dir, "in");
    const out = path.join(dir, "out.mp3");
    await fs.writeFile(src, buf);
    await ffmpeg(["-i", src, "-ac", "2", "-ar", "44100", "-b:a", "160k", out]);
    return fs.readFile(out);
  });
}

/** A small JPEG copy of a picture, as a data URL, for showing to a model without sending the full file. */
export async function smallJpegDataUrl(file: string, max = 768): Promise<string> {
  return withTmp(async (dir) => {
    const out = path.join(dir, "small.jpg");
    await ffmpeg(["-i", file, "-vf", `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease`, "-frames:v", "1", "-q:v", "5", out]);
    return `data:image/jpeg;base64,${(await fs.readFile(out)).toString("base64")}`;
  });
}

export type Segment = { video?: string; image?: string; audio?: string; seconds: number; line?: string };

const W = 1080;
const H = 1920;
const FIT = `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,fps=30,format=yuv420p`;

function srtTime(t: number): string {
  const ms = Math.round(t * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

/** Cuts the shots together into one 9:16 file with captions and optional music. */
export async function assemble(segments: Segment[], music: string | null, onStep: (done: number, total: number) => Promise<void>): Promise<Buffer> {
  return withTmp(async (dir) => {
    const parts: string[] = [];
    const cues: string[] = [];
    let clock = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const out = path.join(dir, `seg${i}.mp4`);
      const voice = s.audio ? await duration(s.audio) : 0;
      const clip = s.video ? await duration(s.video) : 0;
      const hasOwnAudio = !!s.video && !s.audio && (await hasAudio(s.video));
      const len = Math.max(s.video ? clip : s.seconds, voice ? voice + 0.5 : 0, 1);
      const args: string[] = [];
      if (s.video) args.push("-i", s.video);
      else args.push("-loop", "1", "-framerate", "30", "-i", s.image!);
      if (s.audio) args.push("-i", s.audio);
      else if (!hasOwnAudio) args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
      const pad = s.video && len > clip ? `,tpad=stop_mode=clone:stop_duration=${(len - clip + 0.1).toFixed(2)}` : "";
      const audioIn = hasOwnAudio ? "0:a" : "1:a";
      args.push(
        "-filter_complex",
        `[0:v]${FIT}${pad}[v];[${audioIn}]aresample=44100,aformat=channel_layouts=stereo,apad[a]`,
        "-map", "[v]", "-map", "[a]", "-t", len.toFixed(2),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", out,
      );
      await ffmpeg(args);
      if (s.line) cues.push(`${cues.length + 1}\n${srtTime(clock + 0.1)} --> ${srtTime(clock + len - 0.1)}\n${s.line}\n`);
      clock += len;
      parts.push(out);
      await onStep(i + 1, segments.length + 1);
    }
    const list = path.join(dir, "list.txt");
    await fs.writeFile(list, parts.map((p) => `file '${p}'`).join("\n"));
    const srt = path.join(dir, "captions.srt");
    await fs.writeFile(srt, cues.join("\n"));
    const final = path.join(dir, "final.mp4");
    const args = ["-f", "concat", "-safe", "0", "-i", list];
    if (music) args.push("-stream_loop", "-1", "-i", music);
    const style = "FontName=DejaVu Sans,FontSize=13,Bold=1,Outline=1.2,Shadow=0,Alignment=2,MarginV=42,MarginL=24,MarginR=24";
    const vf = cues.length ? `[0:v]subtitles=${srt}:force_style='${style}'[v]` : `[0:v]null[v]`;
    const af = music
      ? `[1:a]volume=0.16,afade=t=in:d=1.5[m];[0:a][m]amix=inputs=2:duration=first:normalize=0,afade=t=out:st=${Math.max(clock - 1.5, 0).toFixed(2)}:d=1.5[a]`
      : `[0:a]anull[a]`;
    args.push(
      "-filter_complex", `${vf};${af}`, "-map", "[v]", "-map", "[a]", "-t", clock.toFixed(2),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", final,
    );
    await ffmpeg(args);
    return fs.readFile(final);
  });
}

async function hasAudio(file: string): Promise<boolean> {
  const out = await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]);
  return out.trim().length > 0;
}

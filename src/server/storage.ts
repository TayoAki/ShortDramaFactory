import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { sql } from "./db";
import { hmac } from "./auth";

export const DATA_DIR = process.env.DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data");

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "video/mp4": "mp4",
};

export function sniffMime(buf: Buffer, fallback: string): string {
  if (buf.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WAVE") return "audio/wav";
  if (buf.subarray(4, 8).toString() === "ftyp") return "video/mp4";
  if (buf.subarray(0, 3).toString() === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  return fallback;
}

export async function saveAsset(workspaceId: string, kind: string, buf: Buffer, mime: string): Promise<string> {
  const id = crypto.randomUUID();
  const rel = path.join(workspaceId, `${id}.${EXT[mime] || "bin"}`);
  const abs = path.join(/*turbopackIgnore: true*/ DATA_DIR, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf);
  await sql`insert into assets (id, workspace_id, kind, mime, path, bytes)
            values (${id}, ${workspaceId}, ${kind}, ${mime}, ${rel}, ${buf.length})`;
  return id;
}

export type Asset = { id: string; workspace_id: string; mime: string; path: string; bytes: number };

export async function getAsset(id: string): Promise<Asset | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [a] = await sql<Asset[]>`select id, workspace_id, mime, path, bytes from assets where id = ${id}`;
  return a ?? null;
}
export const assetPath = (a: Asset) => path.join(/*turbopackIgnore: true*/ DATA_DIR, a.path);
export const readAsset = (a: Asset) => fs.readFile(assetPath(a));

export async function assetDataUrl(id: string): Promise<string> {
  const a = await getAsset(id);
  if (!a) throw new Error("A file this step needs is missing.");
  return `data:${a.mime};base64,${(await readAsset(a)).toString("base64")}`;
}

/** A link a model provider can fetch without a login. It stops working after a day. */
/** The app's public address, without a trailing slash, or an empty string when the server does not know it. */
export function publicBase(): string {
  return (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/$/, "");
}

export function signedAssetUrl(id: string): string | null {
  const base = publicBase();
  if (!base) return null;
  const exp = Math.floor(Date.now() / 1000) + 86400;
  return `${base.replace(/\/$/, "")}/api/assets/${id}?exp=${exp}&sig=${hmac(`${id}.${exp}`)}`;
}
export function checkAssetSig(id: string, exp: string | null, sig: string | null): boolean {
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const want = Buffer.from(hmac(`${id}.${exp}`));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** Providers need a public link; without a public address we send the file inline. */
export async function providerUrl(id: string): Promise<string> {
  return signedAssetUrl(id) ?? (await assetDataUrl(id));
}

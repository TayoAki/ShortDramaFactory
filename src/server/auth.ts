import { cookies } from "next/headers";
import crypto from "node:crypto";
import { sql } from "./db";

const COOKIE = "sdf_session";
const DAYS = 30;

export type Me = { id: string; email: string; name: string | null; workspace_id: string };

function secret(): string {
  const s = process.env.APP_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("APP_SECRET is not set");
  return s || "dev-secret-not-for-production";
}

export function hmac(data: string): string {
  return crypto.createHmac("sha256", secret()).update(data).digest("base64url");
}

function key(): Buffer {
  return crypto.createHash("sha256").update("enc:" + secret()).digest();
}
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
export function decrypt(enc: string): string {
  const b = Buffer.from(enc, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return `${salt.toString("hex")}:${h.toString("hex")}`;
}
function checkPassword(pw: string, stored: string): boolean {
  const [s, h] = stored.split(":");
  if (!s || !h) return false;
  const got = crypto.scryptSync(pw, Buffer.from(s, "hex"), 64);
  return crypto.timingSafeEqual(got, Buffer.from(h, "hex"));
}
const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

async function startSession(userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  await sql`insert into sessions (token_hash, user_id, expires_at)
            values (${sha(token)}, ${userId}, now() + ${DAYS + " days"}::interval)`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: DAYS * 86400,
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function signup(email: string, password: string, name: string) {
  email = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  if (password.length < 8) throw new HttpError(400, "Use a password of at least 8 characters.");
  const exists = await sql`select 1 from users where email = ${email}`;
  if (exists.length) throw new HttpError(409, "That email already has an account. Sign in instead.");
  const id = await sql.begin(async (tx) => {
    const [ws] = await tx`insert into workspaces (name) values (${(name || email.split("@")[0]) + "'s studio"}) returning id`;
    const [u] = await tx`insert into users (email, name, password_hash, workspace_id)
                         values (${email}, ${name || null}, ${hashPassword(password)}, ${ws.id}) returning id`;
    return u.id as string;
  });
  await startSession(id);
}

export async function login(email: string, password: string) {
  const [u] = await sql`select id, password_hash from users where email = ${email.trim().toLowerCase()}`;
  if (!u || !checkPassword(password, u.password_hash)) throw new HttpError(401, "Wrong email or password.");
  await startSession(u.id);
}

export async function logout() {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) await sql`delete from sessions where token_hash = ${sha(t)}`;
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<Me | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const [u] = await sql<Me[]>`
    select u.id, u.email, u.name, u.workspace_id from sessions s
    join users u on u.id = s.user_id
    where s.token_hash = ${sha(t)} and s.expires_at > now()`;
  return u ?? null;
}

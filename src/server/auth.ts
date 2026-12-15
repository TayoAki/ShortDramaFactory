import { cookies } from "next/headers";
import crypto from "node:crypto";
import { sql } from "./db";
import { mailConfigured, sendMail } from "./mail";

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

async function createAccount(email: string, name: string | null, passwordHash: string): Promise<string> {
  return sql.begin(async (tx) => {
    const [ws] = await tx`insert into workspaces (name) values (${(name || email.split("@")[0]) + "'s studio"}) returning id`;
    const [u] = await tx`insert into users (email, name, password_hash, workspace_id)
                         values (${email}, ${name}, ${passwordHash}, ${ws.id}) returning id`;
    return u.id as string;
  });
}

const CODE_MINUTES = 15;
const CODE_TRIES = 5;
const WRONG_CODE = "That code is not right or has expired. Check the email or send a new one.";

/** Stores a fresh six-digit code for an address and returns it. Any earlier code for the same purpose stops working. */
async function issueCode(purpose: string, email: string, payload: Record<string, unknown>): Promise<string> {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await sql`delete from email_codes where expires_at < now()`;
  await sql`insert into email_codes (purpose, email, code_hash, payload, expires_at)
            values (${purpose}, ${email}, ${sha(`${purpose}:${email}:${code}`)}, ${sql.json(payload as never)}, now() + ${CODE_MINUTES + " minutes"}::interval)
            on conflict (purpose, email) do update set code_hash = excluded.code_hash, payload = excluded.payload, attempts = 0, expires_at = excluded.expires_at`;
  return code;
}

/** Checks a code and uses it up. A wrong code counts against a small number of tries, after which the code is thrown away. */
async function redeemCode(purpose: string, email: string, code: string): Promise<Record<string, unknown>> {
  const [row] = await sql`update email_codes set attempts = attempts + 1
    where purpose = ${purpose} and email = ${email} and expires_at > now() returning code_hash, attempts, payload`;
  if (!row) throw new HttpError(400, WRONG_CODE);
  const want = Buffer.from(row.code_hash);
  const got = Buffer.from(sha(`${purpose}:${email}:${code.trim()}`));
  if (!crypto.timingSafeEqual(want, got)) {
    if (row.attempts >= CODE_TRIES) await sql`delete from email_codes where purpose = ${purpose} and email = ${email}`;
    throw new HttpError(400, WRONG_CODE);
  }
  await sql`delete from email_codes where purpose = ${purpose} and email = ${email}`;
  return row.payload as Record<string, unknown>;
}

const cleanEmail = (email: string) => {
  email = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  return email;
};

async function mail(to: string, subject: string, text: string) {
  try {
    await sendMail(to, subject, text);
  } catch (e) {
    console.error("mail failed", e);
    throw new HttpError(502, "We could not send the email. Try again in a minute.");
  }
}

/**
 * Creates a studio. With mail on, the account is only created once the person types the code sent to the address,
 * and the answer is the same whether or not the address already has a studio, so the page gives nothing away.
 */
export async function signup(email: string, password: string, name: string, base: string): Promise<{ verify: boolean }> {
  email = cleanEmail(email);
  if (password.length < 8) throw new HttpError(400, "Use a password of at least 8 characters.");
  const exists = (await sql`select 1 from users where email = ${email}`).length > 0;
  const hash = hashPassword(password);
  if (!mailConfigured()) {
    if (exists) throw new HttpError(409, "That email already has an account. Sign in instead.");
    await startSession(await createAccount(email, name || null, hash));
    return { verify: false };
  }
  if (exists) {
    await mail(email, "You already have a studio", `Someone tried to create a Short Drama Factory studio with this email address, and it already has one.\n\nSign in here: ${base}/login\n\nIf this was not you, you can ignore this message.`);
  } else {
    const code = await issueCode("signup", email, { name: name || null, hash });
    await mail(email, `${code} is your Short Drama Factory code`, `Type this code to finish creating your studio:\n\n${code}\n\nIt works for ${CODE_MINUTES} minutes. If you did not ask for this, you can ignore this message.`);
  }
  return { verify: true };
}

/** Finishes a sign-up with the emailed code. */
export async function verifySignup(email: string, code: string) {
  email = cleanEmail(email);
  const p = await redeemCode("signup", email, code);
  const [taken] = await sql`select id from users where email = ${email}`;
  await startSession(taken ? taken.id : await createAccount(email, (p.name as string) ?? null, String(p.hash)));
}

/** Sends a reset code when the address has a studio. The answer is the same either way. */
export async function forgotPassword(email: string) {
  if (!mailConfigured()) throw new HttpError(400, "Password reset is not available on this server yet.");
  email = cleanEmail(email);
  const [u] = await sql`select id from users where email = ${email}`;
  if (!u) return;
  const code = await issueCode("reset", email, {});
  await mail(email, `${code} is your Short Drama Factory code`, `Type this code to set a new password:\n\n${code}\n\nIt works for ${CODE_MINUTES} minutes. If you did not ask for this, you can ignore this message and your password stays the same.`);
}

/** Sets a new password with the emailed code, signs every other device out and signs this one in. */
export async function resetPassword(email: string, code: string, password: string) {
  email = cleanEmail(email);
  if (password.length < 8) throw new HttpError(400, "Use a password of at least 8 characters.");
  await redeemCode("reset", email, code);
  const [u] = await sql`update users set password_hash = ${hashPassword(password)} where email = ${email} returning id`;
  if (!u) throw new HttpError(400, WRONG_CODE);
  await sql`delete from sessions where user_id = ${u.id}`;
  await startSession(u.id);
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

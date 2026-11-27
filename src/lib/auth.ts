import { cookies } from "next/headers";
import { appUrl, getEnv, type MailSuiteEnv } from "./bindings";
import { getDb, type SqlDb } from "./db";
import { hashToken, randomHex, randomId, randomOtpCode, timingSafeEqual } from "./crypto";
import * as repo from "./repository";

export const SESSION_COOKIE = "mailsuite_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

export class AuthError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function normalizeEmail(email: string): string | null {
  const v = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/* ---------- setup bootstrap ---------- */

export async function isSetupComplete(db: SqlDb): Promise<boolean> {
  const ws = await repo.getWorkspace(db);
  return !!ws?.setup_completed_at;
}

/**
 * Validate the one-time setup token. Returns true when setup may proceed:
 * either setup is incomplete, or RECOVERY_MODE=1 is set (owner recovery).
 */
export function setupTokenValid(env: MailSuiteEnv, token: string): boolean {
  if (!env.SETUP_TOKEN || !token) return false;
  return timingSafeEqual(token, env.SETUP_TOKEN);
}

export async function canUseSetupToken(db: SqlDb, env: MailSuiteEnv, token: string): Promise<boolean> {
  if (!setupTokenValid(env, token)) return false;
  if (env.RECOVERY_MODE === "1") return true;
  return !(await isSetupComplete(db));
}

/* ---------- OTP / magic ---------- */

export interface OtpDispatch {
  code: string;
  magicToken: string;
}

export async function createOtp(db: SqlDb, email: string): Promise<OtpDispatch> {
  const code = randomOtpCode();
  const magicToken = randomHex(32);
  const now = Date.now();
  const secret = (await getEnv()).APP_SECRET ?? "";
  await db.run("UPDATE otp_codes SET used_at = ? WHERE email = ? AND used_at IS NULL", now, email);
  await db.run(
    "INSERT INTO otp_codes (id, email, code_hash, purpose, created_at, expires_at) VALUES (?, ?, ?, 'login', ?, ?)",
    randomId(), email, await hashToken(`otp:${code}`, secret), now, now + OTP_TTL_MS,
  );
  await db.run(
    "INSERT INTO magic_tokens (id, email, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    randomId(), email, await hashToken(`magic:${magicToken}`, secret), now, now + OTP_TTL_MS,
  );
  return { code, magicToken };
}

export async function verifyOtp(db: SqlDb, email: string, code: string): Promise<boolean> {
  const secret = (await getEnv()).APP_SECRET ?? "";
  const row = await db.first<{ id: string; code_hash: string; attempts: number; expires_at: number }>(
    "SELECT * FROM otp_codes WHERE email = ? AND purpose = 'login' AND used_at IS NULL ORDER BY created_at DESC LIMIT 1",
    email,
  );
  if (!row) return false;
  if (row.expires_at < Date.now()) return false;
  if (row.attempts >= MAX_OTP_ATTEMPTS) return false;
  const expected = await hashToken(`otp:${code}`, secret);
  if (!timingSafeEqual(expected, row.code_hash)) {
    await db.run("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", row.id);
    return false;
  }
  await db.run("UPDATE otp_codes SET used_at = ? WHERE id = ?", Date.now(), row.id);
  return true;
}

export async function verifyMagic(db: SqlDb, token: string): Promise<string | null> {
  const secret = (await getEnv()).APP_SECRET ?? "";
  const hash = await hashToken(`magic:${token}`, secret);
  const row = await db.first<{ id: string; email: string; expires_at: number }>(
    "SELECT * FROM magic_tokens WHERE token_hash = ? AND used_at IS NULL", hash,
  );
  if (!row || row.expires_at < Date.now()) return null;
  await db.run("UPDATE magic_tokens SET used_at = ? WHERE id = ?", Date.now(), row.id);
  return row.email;
}

/* ---------- sessions ---------- */

export async function createSession(db: SqlDb, userId: string, ua?: string, ip?: string): Promise<string> {
  const token = randomHex(32);
  const secret = (await getEnv()).APP_SECRET ?? "";
  const now = Date.now();
  await db.run(
    "INSERT INTO sessions (id, user_id, token_hash, user_agent, ip, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    randomId(), userId, await hashToken(`session:${token}`, secret), ua ?? null, ip ?? null,
    now, now + SESSION_TTL_MS, now,
  );
  return token;
}

export async function setSessionCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      const db = await getDb();
      const secret = (await getEnv()).APP_SECRET ?? "";
      await db.run("DELETE FROM sessions WHERE token_hash = ?", await hashToken(`session:${token}`, secret));
    } catch { /* db unavailable */ }
  }
  jar.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<repo.User | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  let db: SqlDb;
  try {
    db = await getDb();
  } catch {
    return null;
  }
  const secret = (await getEnv()).APP_SECRET ?? "";
  const row = await db.first<{ user_id: string; expires_at: number; last_seen_at: number; id: string }>(
    "SELECT * FROM sessions WHERE token_hash = ?", await hashToken(`session:${token}`, secret),
  );
  if (!row || row.expires_at < Date.now()) return null;
  if (Date.now() - row.last_seen_at > 24 * 60 * 60 * 1000) {
    await db.run("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?",
      Date.now(), Date.now() + SESSION_TTL_MS, row.id);
  }
  const user = await repo.getUserById(db, row.user_id);
  if (!user || user.status === "disabled") return null;
  return user;
}

export async function requireUser(): Promise<repo.User> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("Unauthorized", 401);
  return user;
}

export async function requireAdmin(): Promise<repo.User> {
  const user = await requireUser();
  if (user.role !== "owner" && user.role !== "admin") throw new AuthError("Admin access required", 403);
  return user;
}

export async function requireOwner(): Promise<repo.User> {
  const user = await requireUser();
  if (user.role !== "owner") throw new AuthError("Owner access required", 403);
  return user;
}

/** API-token auth (personal access tokens, PLAN §13.2). Header: Authorization: Bearer mst_... */
export async function getApiTokenUser(request: Request): Promise<repo.User | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(mst_[a-f0-9]+)$/i);
  if (!match) return null;
  const db = await getDb();
  const secret = (await getEnv()).APP_SECRET ?? "";
  const row = await db.first<{ user_id: string }>(
    "SELECT user_id FROM api_tokens WHERE token_hash = ?", await hashToken(`api:${match[1]}`, secret),
  );
  if (!row) return null;
  await db.run("UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?",
    Date.now(), await hashToken(`api:${match[1]}`, secret));
  const user = await repo.getUserById(db, row.user_id);
  return user && user.status !== "disabled" ? user : null;
}

export async function requireUserOrToken(request: Request): Promise<repo.User> {
  const viaToken = await getApiTokenUser(request).catch(() => null);
  if (viaToken) return viaToken;
  return requireUser();
}

export function loginUrl(env: MailSuiteEnv, email: string, code: string, magicToken: string) {
  return {
    subject: `${code} is your login code`,
    text: `Your login code is ${code}. It expires in 10 minutes.\n\nOr use this link: ${appUrl(env)}/api/auth/magic?token=${magicToken}\n`,
    html: `<p>Your login code is <strong style="font-size:20px;letter-spacing:2px">${code}</strong>. It expires in 10 minutes.</p><p><a href="${appUrl(env)}/api/auth/magic?token=${magicToken}">Sign in with this link</a></p>`,
  };
}

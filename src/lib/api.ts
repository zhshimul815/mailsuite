import { NextResponse } from "next/server";
import { getDb, DbNotConfiguredError, type SqlDb } from "./db";
import { getEnv, type MailSuiteEnv } from "./bindings";
import { AuthError, getApiTokenUser, getCurrentUser } from "./auth";
import type * as repo from "./repository";

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function apiError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export class ApiAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export async function withDb<T>(
  fn: (ctx: { db: SqlDb; env: MailSuiteEnv }) => Promise<T>,
) {
  try {
    const env = await getEnv();
    const db = await getDb(env);
    return await fn({ db, env });
  } catch (e) {
    if (e instanceof DbNotConfiguredError) return apiError(e.message, 503);
    if (e instanceof ApiAuthError) return apiError(e.message, e.status);
    if (e instanceof AuthError) return apiError(e.message, e.status);
    console.error(e);
    return apiError(e instanceof Error ? e.message : "Internal error", 500);
  }
}

/** Session user (or personal API token user when a request is passed). */
export async function requireApiUser(_db?: SqlDb, req?: Request): Promise<repo.User> {
  if (req) {
    const viaToken = await getApiTokenUser(req).catch(() => null);
    if (viaToken) return viaToken;
  }
  const user = await getCurrentUser();
  if (!user) throw new ApiAuthError("Sign in required", 401);
  return user;
}

export async function requireApiAdmin(_db?: SqlDb, req?: Request): Promise<repo.User> {
  const user = await requireApiUser(_db, req);
  if (user.role !== "owner" && user.role !== "admin") throw new ApiAuthError("Admin access required", 403);
  return user;
}

export async function requireApiOwner(_db?: SqlDb, req?: Request): Promise<repo.User> {
  const user = await requireApiUser(_db, req);
  if (user.role !== "owner") throw new ApiAuthError("Owner access required", 403);
  return user;
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ApiAuthError("Invalid JSON body", 400);
  }
}

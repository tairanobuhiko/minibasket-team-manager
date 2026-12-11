import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, SessionUser } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import type { Job, Role } from "../types";
import { forbiddenPage } from "../views/layout";
import { canAdmin } from "./access";

const SESSION_DAYS = 60;
const COOKIE = "sid";

export async function createSession(db: D1Database, guardianId: number, now: Date): Promise<string> {
  const raw = randomToken();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
  await db.batch([
    db
      .prepare("INSERT INTO sessions (id_hash, guardian_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(raw), guardianId, expiresAt),
    db.prepare("UPDATE guardians SET last_login_at = ? WHERE id = ?").bind(now.toISOString(), guardianId),
  ]);
  return raw;
}

export async function loadUser(db: D1Database, rawSessionId: string, now: Date): Promise<SessionUser | null> {
  const row = await db
    .prepare(
      `SELECT g.id AS guardian_id, g.family_id, g.role, g.job, g.app_admin, f.display_name
       FROM sessions s JOIN guardians g ON g.id = s.guardian_id JOIN families f ON f.id = g.family_id
       WHERE s.id_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256Hex(rawSessionId), now.toISOString())
    .first<{ guardian_id: number; family_id: number; role: Role; job: Job | null; app_admin: number; display_name: string }>();
  if (!row) return null;
  return {
    guardianId: row.guardian_id,
    familyId: row.family_id,
    familyName: row.display_name,
    role: row.role,
    job: row.job,
    appAdmin: row.app_admin === 1,
  };
}

export async function destroySession(db: D1Database, rawSessionId: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256Hex(rawSessionId)).run();
}

/** 本番（https）だけ Secure を付ける。手元の http://localhost でも試せるようにするため */
export function isSecureOrigin(c: Context<AppEnv>): boolean {
  return c.env.APP_ORIGIN.startsWith("https://");
}

export function setSessionCookie(c: Context<AppEnv>, rawId: string): void {
  setCookie(c, COOKIE, rawId, {
    httpOnly: true,
    secure: isSecureOrigin(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export function readSessionCookie(c: Context<AppEnv>): string | undefined {
  return getCookie(c, COOKIE);
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, COOKIE, { path: "/" });
}

export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const raw = readSessionCookie(c);
  c.set("user", raw ? await loadUser(c.env.DB, raw, c.var.deps.now()) : null);
  await next();
};

const NEXT_COOKIE = "next";

/**
 * ログインの画面に移す。開こうとした画面（GET だけ）を 10 分だけ覚え、ログインのあとにそこへ戻す。
 * LINE に貼った記事のリンクを開いた人が、ログインのあとホームから探し直さずに済むようにするため
 */
function toLogin(c: Context<AppEnv>) {
  if (c.req.method === "GET") {
    const url = new URL(c.req.url);
    setCookie(c, NEXT_COOKIE, url.pathname + url.search, { httpOnly: true, secure: isSecureOrigin(c), sameSite: "Lax", path: "/", maxAge: 600 });
  }
  return c.redirect("/login");
}

/** ログインのあとに移る先。覚えた場所を消して返す。このシステムの中のページでなければホーム */
export function takeNextPath(c: Context<AppEnv>): string {
  const next = getCookie(c, NEXT_COOKIE);
  if (next === undefined) return "/";
  deleteCookie(c, NEXT_COOKIE, { path: "/" });
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

export const requireLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return toLogin(c);
  await next();
};

/** /admin から始まる画面。だれが開けるかは access.ts の表で決める */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return toLogin(c);
  const area = c.req.path.split("/")[2] ?? "";
  if (!canAdmin(c.var.user, area)) return c.html(forbiddenPage(c.var.user), 403);
  await next();
};

/** 世話人か、係のある人だけ（運用手順書） */
export const requireStaff: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return toLogin(c);
  if (!canAdmin(c.var.user, "")) return c.html(forbiddenPage(c.var.user), 403);
  await next();
};

/** ログイン済みの利用者（requireLogin の後ろでだけ使う） */
export function currentUser(c: Context<AppEnv>): SessionUser {
  const user = c.var.user;
  if (!user) throw new Error("currentUser() was called without requireLogin");
  return user;
}

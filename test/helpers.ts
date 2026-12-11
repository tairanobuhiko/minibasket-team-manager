import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import type { LineClient } from "../src/auth/line";
import { createSession } from "../src/auth/session";
import type { Gender, Role } from "../src/types";

/** テストの「今」: 2026-11-27 12:00（日本時間） */
export const NOW = new Date("2026-11-27T03:00:00Z");

const TABLES = [
  "game_reminders",
  "game_images",
  "push_subscriptions",
  "notice_favorites",
  "notice_images",
  "notice_reads",
  "notices",
  "sessions",
  "invites",
  "videos",
  "game_family_answers",
  "game_child_answers",
  "game_extra_children",
  "games",
  "absences",
  "duty_changes",
  "practices",
  "child_off_weekdays",
  "child_icons",
  "children",
  "guardians",
  "families",
];

export async function clearDb(): Promise<void> {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

export async function makeFamily(name: string): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO families (display_name) VALUES (?) RETURNING id")
    .bind(name)
    .first<{ id: number }>();
  return row!.id;
}

export async function makeChild(
  familyId: number,
  c: { nameKana: string; gender: Gender; graduationYear: number; offWeekdays?: number[] },
): Promise<number> {
  const row = await env.DB.prepare(
    "INSERT INTO children (family_id, name_kana, gender, graduation_year) VALUES (?, ?, ?, ?) RETURNING id",
  )
    .bind(familyId, c.nameKana, c.gender, c.graduationYear)
    .first<{ id: number }>();
  for (const w of c.offWeekdays ?? []) {
    await env.DB.prepare("INSERT INTO child_off_weekdays (child_id, weekday) VALUES (?, ?)").bind(row!.id, w).run();
  }
  return row!.id;
}

let lineSeq = 0;
export async function makeGuardian(familyId: number, role: Role = "parent"): Promise<number> {
  lineSeq += 1;
  const row = await env.DB.prepare(
    "INSERT INTO guardians (family_id, line_user_id, role) VALUES (?, ?, ?) RETURNING id",
  )
    .bind(familyId, `U-test-${lineSeq}`, role)
    .first<{ id: number }>();
  return row!.id;
}

export async function loginCookie(guardianId: number, now: Date = NOW): Promise<string> {
  return `sid=${await createSession(env.DB, guardianId, now)}`;
}

type TestApp = ReturnType<typeof testApp>;

/** 応答の set-cookie を順に重ねて、次のリクエストの cookie ヘッダーにする */
export function cookiesFrom(...responses: Response[]): string {
  const jar = new Map<string, string>();
  for (const res of responses) {
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === "";
      if (expired) jar.delete(name);
      else jar.set(name, value);
    }
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}

/** 同じサイトから送ったフォームとして POST する（CSRF 対策の Origin を付ける） */
export function postForm(
  app: TestApp,
  path: string,
  fields: Record<string, string | string[]>,
  cookie?: string,
): Promise<Response> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
  }
  const headers: Record<string, string> = {
    origin: "https://minibasket.example",
    "content-type": "application/x-www-form-urlencoded",
  };
  if (cookie) headers.cookie = cookie;
  return Promise.resolve(app.request(path, { method: "POST", headers, body }, env));
}

export function testApp(now: Date = NOW, opts: { lineUserId?: string; lineDisplayName?: string } = {}) {
  const line: LineClient = {
    async exchangeCode() {
      if (!opts.lineUserId) throw new Error("LINE user is not set in this test");
      return { userId: opts.lineUserId, displayName: opts.lineDisplayName ?? null };
    },
  };
  return createApp({ line, now: () => now });
}

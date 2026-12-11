import { addDays, jstParts } from "../lib/time";

/**
 * 古いデータを消す（毎日 1 回、Cron から呼ぶ）。
 * - 子ども: 卒団年度 Y の翌年度の 4 月末を過ぎたもの（日本時間で (Y+1)-05-01 以降）
 * - 家庭: 上で子どもを消した結果、子どもが 1 人もいなくなった家庭（世話人のいる家庭は残す）
 * - 練習・試合: 365 日より前のもの（欠席・回答・交代記録・試合の画像は一緒に消える）
 * - 招待: 期限切れか使用済み / セッション: 期限切れ
 * - お知らせ: 常設でなく、最後に直してから 365 日たったもの（既読の記録と画像は一緒に消える）
 * - お知らせの画像: どのお知らせにも付かないまま、送ってから 1 日たったもの（投稿せずにやめたときなど）
 * - 試合の画像: どの試合にも付かないまま、送ってから 1 日たったもの（試合と一緒に消えるものは、試合の数に入る）
 */
export async function cleanup(
  db: D1Database,
  now: Date,
): Promise<{
  children: number;
  families: number;
  practices: number;
  games: number;
  invites: number;
  sessions: number;
  notices: number;
  noticeImages: number;
  gameImages: number;
}> {
  const today = jstParts(now).date;
  const year = Number(today.slice(0, 4));
  const maxGraduationYear = today >= `${year}-05-01` ? year - 1 : year - 2;
  const keepFrom = addDays(today, -365);
  const nowIso = now.toISOString();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const graduated = await db
    .prepare("SELECT DISTINCT family_id FROM children WHERE graduation_year <= ?")
    .bind(maxGraduationYear)
    .all<{ family_id: number }>();
  const familyIds = graduated.results.map((r) => r.family_id);

  // D1 の meta.changes は ON DELETE CASCADE で消えた行も数えるので、件数は消す前に数える
  const targets: [string, string, unknown][] = [
    ["children", "graduation_year <= ?", maxGraduationYear],
    ["practices", "date < ?", keepFrom],
    ["games", "date < ?", keepFrom],
    ["invites", "used_at IS NOT NULL OR expires_at <= ?", nowIso],
    ["sessions", "expires_at <= ?", nowIso],
    ["notices", "pinned = 0 AND updated_at < ?", new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()],
    ["notice_images", "notice_id IS NULL AND created_at < ?", dayAgo],
    ["game_images", "game_id IS NULL AND created_at < ?", dayAgo],
  ];
  const counted = await db.batch<{ n: number }>([
    ...targets.map(([table, where, v]) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(v)),
    ...targets.map(([table, where, v]) => db.prepare(`DELETE FROM ${table} WHERE ${where}`).bind(v)),
  ]);
  const [children, practices, games, invites, sessions, notices, noticeImages, gameImages] = counted.slice(0, targets.length).map((r) => r.results[0].n);

  let families = 0;
  if (familyIds.length > 0) {
    const placeholders = familyIds.map(() => "?").join(", ");
    // 世話人のいる家庭は残す（世話人が 0 人になって管理画面に入れなくなるのを防ぐため）
    const empty = `id IN (${placeholders})
      AND NOT EXISTS (SELECT 1 FROM children c WHERE c.family_id = families.id)
      AND NOT EXISTS (SELECT 1 FROM guardians g WHERE g.family_id = families.id AND g.role = 'sewanin')`;
    const [n] = await db.batch<{ n: number }>([
      db.prepare(`SELECT COUNT(*) AS n FROM families WHERE ${empty}`).bind(...familyIds),
      db.prepare(`DELETE FROM families WHERE ${empty}`).bind(...familyIds),
    ]);
    families = n.results[0].n;
  }

  return { children, families, practices, games, invites, sessions, notices, noticeImages, gameImages };
}

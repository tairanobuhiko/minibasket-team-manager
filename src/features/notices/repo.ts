export type Notice = {
  id: number;
  title: string;
  body: string;
  /** 常設（一覧の上に出し、自動で消さない） */
  pinned: boolean;
  /** LINE のノートにも詳しく書いたか */
  lineNote: boolean;
  /** 下書き（保護者に出さない） */
  draft: boolean;
  /** 初めて投稿した日時。まだ投稿していない下書きは null */
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 投稿した家庭。前からあるお知らせと、家庭を消したときは null */
  createdByFamilyId: number | null;
  /** 最後に直した家庭。一度も直していないときと、家庭を消したときは null */
  updatedByFamilyId: number | null;
};
export type NoticeInput = { title: string; body: string; pinned: boolean; lineNote: boolean };

type Row = {
  id: number;
  title: string;
  body: string;
  pinned: number;
  line_note: number;
  draft: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  created_by_family_id: number | null;
  updated_by_family_id: number | null;
};

function toNotice(r: Row): Notice {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    pinned: r.pinned === 1,
    lineNote: r.line_note === 1,
    draft: r.draft === 1,
    publishedAt: r.published_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdByFamilyId: r.created_by_family_id,
    updatedByFamilyId: r.updated_by_family_id,
  };
}

/** 保護者に出る（出た）日時。予約中なら先の日時、まだ投稿していない下書きは null（移行の前に入れたものは作った日時） */
export function shownAt(n: Notice): string | null {
  return n.draft && n.publishedAt === null ? null : (n.publishedAt ?? n.createdAt);
}

/** 保護者に出ているか（下書きでなく、出る日時を過ぎている） */
export function isVisible(n: Notice, now: Date): boolean {
  const at = shownAt(n);
  return !n.draft && at !== null && at <= now.toISOString();
}

/** 予約中か（下書きでなく、出る日時がまだ先） */
export function isScheduled(n: Notice, now: Date): boolean {
  const at = shownAt(n);
  return !n.draft && at !== null && at > now.toISOString();
}

/** 投稿した日時（移行の前に入れたものは作った日時）の新しい順 */
const NEWEST = "COALESCE(published_at, created_at) DESC, id DESC";

/** 保護者に出すお知らせ（下書きと予約中を除く）。常設を上に、ほかは投稿した日時の新しい順 */
export async function listPublishedNotices(db: D1Database, now: Date): Promise<Notice[]> {
  const rows = await db
    .prepare(`SELECT * FROM notices WHERE draft = 0 AND COALESCE(published_at, created_at) <= ? ORDER BY pinned DESC, ${NEWEST}`)
    .bind(now.toISOString())
    .all<Row>();
  return rows.results.map(toNotice);
}

/** まだ保護者に出ていないお知らせ（下書きと予約中）。下書きを上に */
export async function listUnpublishedNotices(db: D1Database, now: Date): Promise<Notice[]> {
  const rows = await db
    .prepare(`SELECT * FROM notices WHERE draft = 1 OR COALESCE(published_at, created_at) > ? ORDER BY draft DESC, ${NEWEST}`)
    .bind(now.toISOString())
    .all<Row>();
  return rows.results.map(toNotice);
}

export async function getNotice(db: D1Database, id: number): Promise<Notice | null> {
  const r = await db.prepare("SELECT * FROM notices WHERE id = ?").bind(id).first<Row>();
  return r ? toNotice(r) : null;
}

/** 保存のしかた。publishedAt は保護者に出る日時（下書きなら、前に出た日時か null） */
export type SaveMode = { draft: boolean; publishedAt: string | null; resetReads: boolean };

/** 作ったお知らせの番号を返す（本文の画像を付けるため）。familyId は投稿した人の家庭 */
export async function createNotice(db: D1Database, n: NoticeInput, mode: SaveMode, now: Date, familyId: number): Promise<number> {
  const at = now.toISOString();
  const r = await db
    .prepare(
      "INSERT INTO notices (title, body, pinned, line_note, draft, published_at, created_at, updated_at, created_by_family_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(n.title, n.body, n.pinned ? 1 : 0, n.lineNote ? 1 : 0, mode.draft ? 1 : 0, mode.publishedAt, at, at, familyId)
    .first<{ id: number }>();
  return r!.id;
}

/**
 * resetReads のときは、既読の記録を全員分消す（もう一度読んでもらうため）。
 * 下書きに戻すときは消さずに残し、投稿し直すときに消すかを決める（下書きの間はだれも開けないので、残しても見えない）。
 * familyId は直した人の家庭
 */
export async function updateNotice(db: D1Database, id: number, n: NoticeInput, mode: SaveMode, now: Date, familyId: number): Promise<void> {
  const update = db
    .prepare(
      "UPDATE notices SET title = ?, body = ?, pinned = ?, line_note = ?, draft = ?, published_at = ?, updated_at = ?, updated_by_family_id = ? WHERE id = ?",
    )
    .bind(n.title, n.body, n.pinned ? 1 : 0, n.lineNote ? 1 : 0, mode.draft ? 1 : 0, mode.publishedAt, now.toISOString(), familyId, id);
  await db.batch(mode.resetReads ? [update, db.prepare("DELETE FROM notice_reads WHERE notice_id = ?").bind(id)] : [update]);
}

export async function deleteNotice(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM notices WHERE id = ?").bind(id).run();
}

/** 開いた印を付ける（2 回目からは最初に開いた日時のまま） */
export async function markRead(db: D1Database, noticeId: number, guardianId: number, now: Date): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO notice_reads (notice_id, guardian_id, read_at) VALUES (?, ?, ?)")
    .bind(noticeId, guardianId, now.toISOString())
    .run();
}

/** 未読に戻す（その人の既読の記録を消すので、既読状況からも外れる） */
export async function markUnread(db: D1Database, noticeId: number, guardianId: number): Promise<void> {
  await db.prepare("DELETE FROM notice_reads WHERE notice_id = ? AND guardian_id = ?").bind(noticeId, guardianId).run();
}

/** お気に入りにする（2 回目からは何もしない） */
export async function addFavorite(db: D1Database, noticeId: number, guardianId: number, now: Date): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO notice_favorites (notice_id, guardian_id, created_at) VALUES (?, ?, ?)")
    .bind(noticeId, guardianId, now.toISOString())
    .run();
}

export async function removeFavorite(db: D1Database, noticeId: number, guardianId: number): Promise<void> {
  await db.prepare("DELETE FROM notice_favorites WHERE notice_id = ? AND guardian_id = ?").bind(noticeId, guardianId).run();
}

/** その人がお気に入りにしたお知らせの id */
export async function favoriteNoticeIds(db: D1Database, guardianId: number): Promise<Set<number>> {
  const rows = await db.prepare("SELECT notice_id FROM notice_favorites WHERE guardian_id = ?").bind(guardianId).all<{ notice_id: number }>();
  return new Set(rows.results.map((r) => r.notice_id));
}

/** その人が開いたお知らせの id */
export async function readNoticeIds(db: D1Database, guardianId: number): Promise<Set<number>> {
  const rows = await db.prepare("SELECT notice_id FROM notice_reads WHERE guardian_id = ?").bind(guardianId).all<{ notice_id: number }>();
  return new Set(rows.results.map((r) => r.notice_id));
}

/** その人の未読のお知らせの数（下書きと予約中のものは数えない） */
export async function countUnreadNotices(db: D1Database, guardianId: number, now: Date): Promise<number> {
  const r = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM notices n WHERE n.draft = 0 AND COALESCE(n.published_at, n.created_at) <= ? AND NOT EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = n.id AND r.guardian_id = ?)",
    )
    .bind(now.toISOString(), guardianId)
    .first<{ n: number }>();
  return r!.n;
}

/** そのお知らせを、だれか 1 人でも開いた家庭の id */
export async function readFamilyIds(db: D1Database, noticeId: number): Promise<Set<number>> {
  const rows = await db
    .prepare("SELECT DISTINCT g.family_id FROM notice_reads r JOIN guardians g ON g.id = r.guardian_id WHERE r.notice_id = ?")
    .bind(noticeId)
    .all<{ family_id: number }>();
  return new Set(rows.results.map((r) => r.family_id));
}

/** LINE アカウントが 1 つ以上つながっている部員の家庭（既読状況で数える家庭。コーチの家庭は入れない）の id */
export async function familyIdsWithGuardians(db: D1Database): Promise<Set<number>> {
  const rows = await db
    .prepare("SELECT DISTINCT g.family_id FROM guardians g JOIN families f ON f.id = g.family_id WHERE f.kind = 'member'")
    .all<{ family_id: number }>();
  return new Set(rows.results.map((r) => r.family_id));
}

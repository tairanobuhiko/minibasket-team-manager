import type { Gender, Job, Role } from "../../types";
import { randomToken, sha256Hex } from "../../lib/crypto";
import { compareKana } from "../../lib/names";

const INVITE_DAYS = 14;

/** 招待を発行して生のトークンを返す。その家庭の未使用の招待は先に消す */
export async function issueInvite(db: D1Database, familyId: number, now: Date): Promise<string> {
  const raw = randomToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM invites WHERE family_id = ? AND used_at IS NULL").bind(familyId),
    db
      .prepare("INSERT INTO invites (family_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(familyId, await sha256Hex(raw), expiresAt),
  ]);
  return raw;
}

export async function findUsableInvite(
  db: D1Database,
  rawToken: string,
  now: Date,
): Promise<{ id: number; familyId: number } | null> {
  const row = await db
    .prepare("SELECT id, family_id FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(await sha256Hex(rawToken), now.toISOString())
    .first<{ id: number; family_id: number }>();
  return row ? { id: row.id, familyId: row.family_id } : null;
}

/** 招待を使用済みにし、LINE アカウントを家庭に結びつけて guardianId を返す */
export async function consumeInviteAndLink(
  db: D1Database,
  inviteId: number,
  familyId: number,
  lineUserId: string,
  now: Date,
): Promise<number> {
  const [, , linked] = await db.batch<{ id: number }>([
    db.prepare("UPDATE invites SET used_at = ? WHERE id = ?").bind(now.toISOString(), inviteId),
    db
      .prepare(
        `INSERT INTO guardians (family_id, line_user_id) VALUES (?, ?)
         ON CONFLICT (line_user_id) DO UPDATE SET family_id = excluded.family_id`,
      )
      .bind(familyId, lineUserId),
    db.prepare("SELECT id FROM guardians WHERE line_user_id = ?").bind(lineUserId),
  ]);
  return linked.results[0].id;
}

export async function findGuardianByLineUserId(db: D1Database, lineUserId: string): Promise<number | null> {
  const row = await db
    .prepare("SELECT id FROM guardians WHERE line_user_id = ?")
    .bind(lineUserId)
    .first<{ id: number }>();
  return row?.id ?? null;
}

// ---- 家庭・子ども・保護者 ----

export type FamilyKind = "member" | "coach";
export const FAMILY_KIND_LABEL: Record<FamilyKind, string> = { member: "部員の家庭", coach: "コーチ" };
export type Family = {
  id: number;
  displayName: string;
  kind: FamilyKind;
  /** メイン窓口に選ばれた保護者。決まっていなければ null（ほかの家庭へ移った人の id が残ることがあるので、mainContactOf で確かめて使う） */
  mainContactId: number | null;
};

/** 当番に入る家庭（部員の家庭だけ。コーチは入らない） */
export function dutyFamilies(families: Family[]): Family[] {
  return families.filter((f) => f.kind === "member");
}
export type Child = {
  id: number;
  familyId: number;
  nameKana: string;
  gender: Gender;
  graduationYear: number;
  offWeekdays: number[];
  /** 画像があれば更新日時（画像の URL に付けて、差し替えたときに古い画像が出ないようにする） */
  iconVersion: string | null;
};
export type ChildInput = { nameKana: string; gender: Gender; graduationYear: number };
export type Guardian = {
  id: number;
  familyId: number;
  role: Role;
  job: Job | null;
  lastLoginAt: string | null;
  /** LINE の表示名。まだ受け取っていなければ null */
  lineDisplayName: string | null;
  /** アプリ管理者の印（世話人のときだけ意味を持つ。auth/access.ts の isAppAdmin で見る） */
  appAdmin: boolean;
};
type GuardianRow = {
  id: number;
  family_id: number;
  role: Role;
  job: Job | null;
  last_login_at: string | null;
  line_display_name: string | null;
  app_admin: number;
};
const toGuardian = (r: GuardianRow): Guardian => ({
  id: r.id,
  familyId: r.family_id,
  role: r.role,
  job: r.job,
  lastLoginAt: r.last_login_at,
  lineDisplayName: r.line_display_name,
  appAdmin: r.app_admin === 1,
});

/** LINE の表示名を書き換える（長すぎる名前は 100 文字まで） */
export async function setLineDisplayName(db: D1Database, guardianId: number, name: string): Promise<void> {
  await db.prepare("UPDATE guardians SET line_display_name = ? WHERE id = ?").bind([...name].slice(0, 100).join(""), guardianId).run();
}

type FamilyRow = { id: number; display_name: string; kind: FamilyKind; main_contact_guardian_id: number | null };
const toFamily = (r: FamilyRow): Family => ({
  id: r.id,
  displayName: r.display_name,
  kind: r.kind === "coach" ? "coach" : "member",
  mainContactId: r.main_contact_guardian_id,
});

/**
 * 家庭のメイン窓口の保護者の id。保護者が 2 人以上いて、選ばれた人が今もこの家庭にいるときだけ返す
 * （1 人ならその人に連絡すればよいので、バッジは出さない）
 */
export function mainContactOf(family: Family, guardians: Guardian[]): number | null {
  const mine = guardians.filter((g) => g.familyId === family.id);
  return mine.length >= 2 && mine.some((g) => g.id === family.mainContactId) ? family.mainContactId : null;
}

/** メイン窓口を決めるよう促す家庭か（部員の家庭で、保護者が 2 人以上いて、決まっていない） */
export function needsMainContact(family: Family, guardians: Guardian[]): boolean {
  const mine = guardians.filter((g) => g.familyId === family.id);
  return family.kind === "member" && mine.length >= 2 && mainContactOf(family, guardians) === null;
}

/** メイン窓口を決める。その家庭の保護者でなければ何もせず false */
export async function setMainContact(db: D1Database, familyId: number, guardianId: number): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE families SET main_contact_guardian_id = ?
       WHERE id = ? AND EXISTS (SELECT 1 FROM guardians WHERE id = ? AND family_id = ?)`,
    )
    .bind(guardianId, familyId, guardianId, familyId)
    .run();
  return r.meta.changes > 0;
}

/**
 * 家庭を、子どもの名前（かな）の順に。きょうだいがいる家庭は、名前の順でいちばん前の子で比べる。
 * 子どもがいない家庭（コーチの家庭など）は後ろに、家庭名の順で
 */
export async function listFamilies(db: D1Database): Promise<Family[]> {
  const rows = await db
    .prepare(
      `SELECT id, display_name, kind, main_contact_guardian_id, (SELECT GROUP_CONCAT(name_kana, char(10)) FROM children c WHERE c.family_id = f.id) AS kanas
       FROM families f ORDER BY display_name`,
    )
    .all<FamilyRow & { kanas: string | null }>();
  const keyOf = new Map(rows.results.map((r) => [r.id, r.kanas?.split("\n").sort(compareKana)[0] ?? null]));
  const sorted = [...rows.results].sort((a, b) => {
    const x = keyOf.get(a.id)!;
    const y = keyOf.get(b.id)!;
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return compareKana(x, y);
  });
  return sorted.map(toFamily);
}

/** 世話人の保護者が 1 人以上いる家庭の id（「世話人」のバッジを出す家庭）。アプリ管理者は数えない */
export async function sewaninFamilyIds(db: D1Database): Promise<Set<number>> {
  const rows = await db
    .prepare("SELECT DISTINCT family_id FROM guardians WHERE role = 'sewanin' AND app_admin = 0")
    .all<{ family_id: number }>();
  return new Set(rows.results.map((r) => r.family_id));
}

export async function getFamily(db: D1Database, id: number): Promise<Family | null> {
  const r = await db.prepare("SELECT id, display_name, kind, main_contact_guardian_id FROM families WHERE id = ?").bind(id).first<FamilyRow>();
  return r ? toFamily(r) : null;
}

export async function familyNameTaken(db: D1Database, displayName: string, exceptId?: number): Promise<boolean> {
  const r = await db
    .prepare("SELECT id FROM families WHERE display_name = ? AND id != ?")
    .bind(displayName, exceptId ?? 0)
    .first();
  return r !== null;
}

export async function createFamily(db: D1Database, displayName: string, kind: FamilyKind = "member"): Promise<number> {
  const r = await db
    .prepare("INSERT INTO families (display_name, kind) VALUES (?, ?) RETURNING id")
    .bind(displayName, kind)
    .first<{ id: number }>();
  return r!.id;
}

export async function setFamilyKind(db: D1Database, id: number, kind: FamilyKind): Promise<void> {
  await db.prepare("UPDATE families SET kind = ? WHERE id = ?").bind(kind, id).run();
}

export async function renameFamily(db: D1Database, id: number, displayName: string): Promise<void> {
  await db.prepare("UPDATE families SET display_name = ? WHERE id = ?").bind(displayName, id).run();
}

/** 家庭を消す（子ども・保護者も消える）。その家庭の外に世話人が残らないなら消さない */
export async function deleteFamily(db: D1Database, id: number): Promise<"ok" | "last-sewanin"> {
  const r = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM guardians WHERE role = 'sewanin' AND family_id = ?) AS inside,
         (SELECT COUNT(*) FROM guardians WHERE role = 'sewanin' AND family_id != ?) AS outside`,
    )
    .bind(id, id)
    .first<{ inside: number; outside: number }>();
  if (r!.inside > 0 && r!.outside === 0) return "last-sewanin";
  await db.prepare("DELETE FROM families WHERE id = ?").bind(id).run();
  return "ok";
}

type ChildRow = {
  id: number;
  family_id: number;
  name_kana: string;
  gender: Gender;
  graduation_year: number;
  offs: string | null;
  icon_version: string | null;
};

const CHILD_SELECT = `SELECT c.id, c.family_id, c.name_kana, c.gender, c.graduation_year,
  (SELECT GROUP_CONCAT(weekday) FROM child_off_weekdays w WHERE w.child_id = c.id) AS offs,
  (SELECT updated_at FROM child_icons i WHERE i.child_id = c.id) AS icon_version
  FROM children c`;

function toChild(r: ChildRow): Child {
  return {
    id: r.id,
    familyId: r.family_id,
    nameKana: r.name_kana,
    gender: r.gender,
    graduationYear: r.graduation_year,
    offWeekdays: r.offs ? r.offs.split(",").map(Number).sort((a, b) => a - b) : [],
    iconVersion: r.icon_version,
  };
}

/** familyId を省くと全家庭の子ども */
export async function listChildren(db: D1Database, familyId?: number): Promise<Child[]> {
  const stmt =
    familyId === undefined
      ? db.prepare(`${CHILD_SELECT} ORDER BY c.id`)
      : db.prepare(`${CHILD_SELECT} WHERE c.family_id = ? ORDER BY c.id`).bind(familyId);
  // データベースの比べ方ではカタカナがひらがなの後ろに回るので、ここで並べる
  return (await stmt.all<ChildRow>()).results.map(toChild).sort((a, b) => compareKana(a.nameKana, b.nameKana));
}

export async function getChild(db: D1Database, id: number): Promise<Child | null> {
  const r = await db.prepare(`${CHILD_SELECT} WHERE c.id = ?`).bind(id).first<ChildRow>();
  return r ? toChild(r) : null;
}

export async function addChild(db: D1Database, familyId: number, input: ChildInput): Promise<number> {
  const r = await db
    .prepare("INSERT INTO children (family_id, name_kana, gender, graduation_year) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(familyId, input.nameKana, input.gender, input.graduationYear)
    .first<{ id: number }>();
  return r!.id;
}

export async function updateChild(db: D1Database, id: number, input: ChildInput): Promise<void> {
  await db
    .prepare("UPDATE children SET name_kana = ?, gender = ?, graduation_year = ? WHERE id = ?")
    .bind(input.nameKana, input.gender, input.graduationYear, id)
    .run();
}

export async function saveChildIcon(db: D1Database, childId: number, data: Uint8Array, now: Date): Promise<void> {
  await db
    .prepare(
      `INSERT INTO child_icons (child_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (child_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    )
    .bind(childId, data, now.toISOString())
    .run();
}

export async function getChildIcon(db: D1Database, childId: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const r = await db.prepare("SELECT data FROM child_icons WHERE child_id = ?").bind(childId).first<{ data: ArrayBuffer | number[] }>();
  return r ? new Uint8Array(r.data) : null;
}

export async function deleteChildIcon(db: D1Database, childId: number): Promise<void> {
  await db.prepare("DELETE FROM child_icons WHERE child_id = ?").bind(childId).run();
}

export async function deleteChild(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM children WHERE id = ?").bind(id).run();
}

export async function setOffWeekdays(db: D1Database, childId: number, weekdays: number[]): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM child_off_weekdays WHERE child_id = ?").bind(childId),
    ...weekdays.map((w) =>
      db.prepare("INSERT INTO child_off_weekdays (child_id, weekday) VALUES (?, ?)").bind(childId, w),
    ),
  ]);
}

/** familyId を省くと全家庭の保護者 */
export async function listGuardians(db: D1Database, familyId?: number): Promise<Guardian[]> {
  const select = "SELECT id, family_id, role, job, last_login_at, line_display_name, app_admin FROM guardians";
  const stmt =
    familyId === undefined
      ? db.prepare(`${select} ORDER BY id`)
      : db.prepare(`${select} WHERE family_id = ? ORDER BY id`).bind(familyId);
  return (await stmt.all<GuardianRow>()).results.map(toGuardian);
}

export async function getGuardian(db: D1Database, id: number): Promise<Guardian | null> {
  const r = await db
    .prepare("SELECT id, family_id, role, job, last_login_at, line_display_name, app_admin FROM guardians WHERE id = ?")
    .bind(id)
    .first<GuardianRow>();
  return r ? toGuardian(r) : null;
}

/** この保護者を外すと世話人が 0 人になるか */
async function isLastSewanin(db: D1Database, guardianId: number): Promise<boolean> {
  const g = await getGuardian(db, guardianId);
  if (!g || g.role !== "sewanin") return false;
  const others = await db
    .prepare("SELECT COUNT(*) AS n FROM guardians WHERE role = 'sewanin' AND id != ?")
    .bind(guardianId)
    .first<{ n: number }>();
  return others!.n === 0;
}

export async function setRole(db: D1Database, guardianId: number, role: Role): Promise<"ok" | "last-sewanin"> {
  if (role === "parent" && (await isLastSewanin(db, guardianId))) return "last-sewanin";
  // 世話人はすべての画面を使えるので、係は外す。保護者に戻すときは、アプリ管理者の印も外す（もう一度世話人にしたときは「世話人」と出す）
  const sql =
    role === "sewanin" ? "UPDATE guardians SET role = ?, job = NULL WHERE id = ?" : "UPDATE guardians SET role = ?, app_admin = 0 WHERE id = ?";
  await db.prepare(sql).bind(role, guardianId).run();
  return "ok";
}

/** 係を付ける（null で外す）。世話人には付けない */
export async function setJob(db: D1Database, guardian: Guardian, job: Job | null): Promise<"ok" | "sewanin"> {
  if (job && guardian.role === "sewanin") return "sewanin";
  await db.prepare("UPDATE guardians SET job = ? WHERE id = ?").bind(job, guardian.id).run();
  return "ok";
}

export async function removeGuardian(db: D1Database, guardianId: number): Promise<"ok" | "last-sewanin"> {
  if (await isLastSewanin(db, guardianId)) return "last-sewanin";
  await db.prepare("DELETE FROM guardians WHERE id = ?").bind(guardianId).run();
  return "ok";
}

import type { Bag, Division } from "../../types";

export type Practice = {
  id: number;
  date: string;
  startTime: string;
  endTime: string;
  place: string;
  division: Division;
  duty1FamilyId: number | null;
  duty2FamilyId: number | null;
  bag: Bag;
  bagPickupPlace: string;
  bagPickupDate: string;
  memo: string;
  /** バッグを受け取る当番（当番表で名前の前に ○ が付いた当番）。家庭ではなく枠で持つので、交代すると受取も移る */
  bagReceiverSlot: 1 | 2 | null;
};
/** 受け取る当番がない枠は bagReceiverSlot を省ける */
export type NewPractice = Omit<Practice, "id" | "bagReceiverSlot"> & { bagReceiverSlot?: 1 | 2 | null };

type Row = {
  id: number;
  date: string;
  start_time: string;
  end_time: string;
  place: string;
  division: Division;
  duty1_family_id: number | null;
  duty2_family_id: number | null;
  bag: Bag;
  bag_pickup_place: string;
  bag_pickup_date: string;
  memo: string;
  bag_receiver_slot: 1 | 2 | null;
};

function toPractice(r: Row): Practice {
  return {
    id: r.id,
    date: r.date,
    startTime: r.start_time,
    endTime: r.end_time,
    place: r.place,
    division: r.division,
    duty1FamilyId: r.duty1_family_id,
    duty2FamilyId: r.duty2_family_id,
    bag: r.bag,
    bagPickupPlace: r.bag_pickup_place,
    bagPickupDate: r.bag_pickup_date,
    memo: r.memo,
    bagReceiverSlot: r.bag_receiver_slot,
  };
}

const COLUMNS =
  "date, start_time, end_time, place, division, duty1_family_id, duty2_family_id, bag, bag_pickup_place, bag_pickup_date, memo, bag_receiver_slot";

function values(p: NewPractice) {
  return [
    p.date,
    p.startTime,
    p.endTime,
    p.place,
    p.division,
    p.duty1FamilyId,
    p.duty2FamilyId,
    p.bag,
    p.bagPickupPlace,
    p.bagPickupDate,
    p.memo,
    p.bagReceiverSlot ?? null,
  ];
}

export async function insertPractices(db: D1Database, rows: NewPractice[]): Promise<void> {
  if (rows.length === 0) return;
  await db.batch(
    rows.map((p) => db.prepare(`INSERT INTO practices (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(...values(p))),
  );
}

export async function getPractice(db: D1Database, id: number): Promise<Practice | null> {
  const r = await db.prepare("SELECT * FROM practices WHERE id = ?").bind(id).first<Row>();
  return r ? toPractice(r) : null;
}

export async function updatePractice(db: D1Database, id: number, p: NewPractice): Promise<void> {
  await db
    .prepare(
      `UPDATE practices SET date = ?, start_time = ?, end_time = ?, place = ?, division = ?, duty1_family_id = ?,
       duty2_family_id = ?, bag = ?, bag_pickup_place = ?, bag_pickup_date = ?, memo = ?, bag_receiver_slot = ? WHERE id = ?`,
    )
    .bind(...values(p), id)
    .run();
}

export async function deletePractice(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM practices WHERE id = ?").bind(id).run();
}

/** id の枠を、日付・開始時刻の順に（ない id は飛ばす） */
export async function listPracticesByIds(db: D1Database, ids: number[]): Promise<Practice[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .prepare(`SELECT * FROM practices WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY date, start_time`)
    .bind(...ids)
    .all<Row>();
  return rows.results.map(toPractice);
}

export type PracticeLinks = { absences: number; dutyChanges: number };

/** 枠を消すと一緒に消える、欠席の連絡と当番の交代の記録の件数（枠の id ごと。記録がない枠は 0 件） */
export async function countPracticeLinks(db: D1Database, ids: number[]): Promise<Map<number, PracticeLinks>> {
  const marks = ids.map(() => "?").join(", ");
  const [a, d] = await db.batch<{ id: number; n: number }>([
    db.prepare(`SELECT practice_id AS id, COUNT(*) AS n FROM absences WHERE practice_id IN (${marks}) GROUP BY practice_id`).bind(...ids),
    db.prepare(`SELECT practice_id AS id, COUNT(*) AS n FROM duty_changes WHERE practice_id IN (${marks}) GROUP BY practice_id`).bind(...ids),
  ]);
  const links = new Map<number, PracticeLinks>(ids.map((id) => [id, { absences: 0, dutyChanges: 0 }]));
  for (const r of a.results) links.get(r.id)!.absences = r.n;
  for (const r of d.results) links.get(r.id)!.dutyChanges = r.n;
  return links;
}

/** 枠をまとめて消す（欠席の連絡と交代の記録は ON DELETE CASCADE で一緒に消える） */
export async function deletePractices(db: D1Database, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.prepare(`DELETE FROM practices WHERE id IN (${ids.map(() => "?").join(", ")})`).bind(...ids).run();
}

/** from〜to（両端を含む）の枠を、日付・開始時刻の順に */
export async function listPracticesBetween(db: D1Database, from: string, to: string): Promise<Practice[]> {
  const rows = await db
    .prepare("SELECT * FROM practices WHERE date BETWEEN ? AND ? ORDER BY date, start_time")
    .bind(from, to)
    .all<Row>();
  return rows.results.map(toPractice);
}

export type DutyChange = { fromName: string; toName: string; changedByName: string; changedAt: string };

/** 当番の 1 枠を別の家庭に替え、名前を写して記録する */
export async function swapDuty(
  db: D1Database,
  practiceId: number,
  slot: 1 | 2,
  toFamilyId: number,
  byFamilyName: string,
  now: Date,
): Promise<"ok" | "same-as-other" | "not-found"> {
  const p = await getPractice(db, practiceId);
  // 交代先は部員の家庭だけ（コーチの家庭は当番に入らない）
  const to = await db
    .prepare("SELECT display_name FROM families WHERE id = ? AND kind = 'member'")
    .bind(toFamilyId)
    .first<{ display_name: string }>();
  if (!p || !to) return "not-found";
  const current = slot === 1 ? p.duty1FamilyId : p.duty2FamilyId;
  const other = slot === 1 ? p.duty2FamilyId : p.duty1FamilyId;
  if (other === toFamilyId) return "same-as-other";
  const from = current === null
    ? null
    : await db.prepare("SELECT display_name FROM families WHERE id = ?").bind(current).first<{ display_name: string }>();
  const column = slot === 1 ? "duty1_family_id" : "duty2_family_id";
  await db.batch([
    db.prepare(`UPDATE practices SET ${column} = ? WHERE id = ?`).bind(toFamilyId, practiceId),
    db
      .prepare("INSERT INTO duty_changes (practice_id, from_name, to_name, changed_by_name, changed_at) VALUES (?, ?, ?, ?, ?)")
      // 交代前が未定のときは空文字で残す（画面では「○○ さんを当番に入れました」と出す）
      .bind(practiceId, from?.display_name ?? "", to.display_name, byFamilyName, now.toISOString()),
  ]);
  return "ok";
}

export type DutySeat = { practiceId: number; slot: 1 | 2 };

const dutyOf = (p: Practice, slot: 1 | 2) => (slot === 1 ? p.duty1FamilyId : p.duty2FamilyId);

/**
 * 2 つの当番の家庭を入れ替え、それぞれの練習に記録する。2 つの練習は一緒に替わり、片方だけ替わることはない。
 * 入れ替えると同じ練習の 2 枠が同じ家庭になるときは替えずに、その練習と家庭を返す
 */
export async function exchangeDuties(
  db: D1Database,
  a: DutySeat,
  b: DutySeat,
  byFamilyName: string,
  now: Date,
): Promise<"ok" | "not-found" | { conflict: Practice; familyName: string }> {
  const [pa, pb] = await Promise.all([getPractice(db, a.practiceId), getPractice(db, b.practiceId)]);
  if (!pa || !pb || pa.id === pb.id) return "not-found";
  const fa = dutyOf(pa, a.slot);
  const fb = dutyOf(pb, b.slot);
  if (fa === null || fb === null || fa === fb) return "not-found";
  const names = await db
    .prepare("SELECT id, display_name FROM families WHERE id IN (?, ?)")
    .bind(fa, fb)
    .all<{ id: number; display_name: string }>();
  const nameOf = (id: number) => names.results.find((r) => r.id === id)?.display_name ?? "";
  if (dutyOf(pb, b.slot === 1 ? 2 : 1) === fa) return { conflict: pb, familyName: nameOf(fa) };
  if (dutyOf(pa, a.slot === 1 ? 2 : 1) === fb) return { conflict: pa, familyName: nameOf(fb) };
  const column = (slot: 1 | 2) => (slot === 1 ? "duty1_family_id" : "duty2_family_id");
  const record = (practiceId: number, from: number, to: number) =>
    db
      .prepare("INSERT INTO duty_changes (practice_id, from_name, to_name, changed_by_name, changed_at) VALUES (?, ?, ?, ?, ?)")
      .bind(practiceId, nameOf(from), nameOf(to), byFamilyName, now.toISOString());
  // batch は 1 つのトランザクションなので、途中で失敗すればどちらも替わらない
  await db.batch([
    db.prepare(`UPDATE practices SET ${column(a.slot)} = ? WHERE id = ?`).bind(fb, pa.id),
    db.prepare(`UPDATE practices SET ${column(b.slot)} = ? WHERE id = ?`).bind(fa, pb.id),
    record(pa.id, fa, fb),
    record(pb.id, fb, fa),
  ]);
  return "ok";
}

export async function listDutyChanges(db: D1Database, practiceId: number): Promise<DutyChange[]> {
  const rows = await db
    .prepare("SELECT from_name, to_name, changed_by_name, changed_at FROM duty_changes WHERE practice_id = ? ORDER BY id")
    .bind(practiceId)
    .all<{ from_name: string; to_name: string; changed_by_name: string; changed_at: string }>();
  return rows.results.map((r) => ({
    fromName: r.from_name,
    toName: r.to_name,
    changedByName: r.changed_by_name,
    changedAt: r.changed_at,
  }));
}

import type { AbsenceKind } from "../../types";
import type { AbsenceRecord } from "./logic";

export async function listAbsenceRecords(db: D1Database, practiceId: number): Promise<AbsenceRecord[]> {
  const rows = await db
    .prepare("SELECT child_id, kind, memo FROM absences WHERE practice_id = ?")
    .bind(practiceId)
    .all<{ child_id: number; kind: AbsenceKind | "attend"; memo: string }>();
  return rows.results.map((r) => ({ childId: r.child_id, kind: r.kind, memo: r.memo }));
}

/** 複数の練習の、指定した子どもの連絡を枠の id ごとに（1 回の問い合わせで読む） */
export async function listAbsenceRecordsFor(db: D1Database, practiceIds: number[], childIds: number[]): Promise<Map<number, AbsenceRecord[]>> {
  const map = new Map<number, AbsenceRecord[]>(practiceIds.map((id) => [id, []]));
  if (practiceIds.length === 0 || childIds.length === 0) return map;
  const rows = await db
    .prepare(
      `SELECT practice_id, child_id, kind, memo FROM absences
       WHERE practice_id IN (${practiceIds.map(() => "?").join(", ")}) AND child_id IN (${childIds.map(() => "?").join(", ")})`,
    )
    .bind(...practiceIds, ...childIds)
    .all<{ practice_id: number; child_id: number; kind: AbsenceKind | "attend"; memo: string }>();
  for (const r of rows.results) map.get(r.practice_id)?.push({ childId: r.child_id, kind: r.kind, memo: r.memo });
  return map;
}

export async function upsertAbsence(
  db: D1Database,
  practiceId: number,
  childId: number,
  kind: AbsenceKind | "attend",
  memo: string,
  guardianId: number,
  now: Date,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO absences (practice_id, child_id, kind, memo, created_by_guardian_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (practice_id, child_id) DO UPDATE SET kind = excluded.kind, memo = excluded.memo,
       created_by_guardian_id = excluded.created_by_guardian_id, created_at = excluded.created_at`,
    )
    .bind(practiceId, childId, kind, memo, guardianId, now.toISOString())
    .run();
}

export async function deleteAbsence(db: D1Database, practiceId: number, childId: number): Promise<void> {
  await db.prepare("DELETE FROM absences WHERE practice_id = ? AND child_id = ?").bind(practiceId, childId).run();
}

export async function getAbsenceRecord(db: D1Database, practiceId: number, childId: number): Promise<AbsenceRecord | null> {
  const r = await db
    .prepare("SELECT child_id, kind, memo FROM absences WHERE practice_id = ? AND child_id = ?")
    .bind(practiceId, childId)
    .first<{ child_id: number; kind: AbsenceKind | "attend"; memo: string }>();
  return r ? { childId: r.child_id, kind: r.kind, memo: r.memo } : null;
}

import { compareKana } from "../../lib/names";
import { addMinutes, gradeOf, jstParts, weekdayOf } from "../../lib/time";
import type { AbsenceKind } from "../../types";
import type { Child } from "../families/repo";
import type { Practice } from "../practices/repo";

export type AbsenceRecord = { childId: number; kind: AbsenceKind | "attend"; memo: string };
export type AbsenceRow = { child: Child; kind: AbsenceKind; memo: string; source: "manual" | "regular" };

/** 在籍中（1〜6 年）で、枠の区分に当てはまる子か */
export function isEligibleForPractice(child: Child, practice: Practice): boolean {
  const grade = gradeOf(child.graduationYear, practice.date);
  if (grade < 1 || grade > 6) return false;
  if (practice.division === "boys") return child.gender === "boy";
  if (practice.division === "girls") return child.gender === "girl";
  return true;
}

/** 登録された連絡と毎週の休みから、その枠の欠席・遅刻・早退の一覧を作る */
export function effectiveAbsences(practice: Practice, children: Child[], records: AbsenceRecord[]): AbsenceRow[] {
  const byChild = new Map(records.map((r) => [r.childId, r]));
  const weekday = weekdayOf(practice.date);
  const rows: AbsenceRow[] = [];
  for (const child of children) {
    if (!isEligibleForPractice(child, practice)) continue;
    const rec = byChild.get(child.id);
    if (rec) {
      if (rec.kind !== "attend") rows.push({ child, kind: rec.kind, memo: rec.memo, source: "manual" });
    } else if (child.offWeekdays.includes(weekday)) {
      rows.push({ child, kind: "absent", memo: "毎週の休み", source: "regular" });
    }
  }
  return rows.sort((a, b) => compareKana(a.child.nameKana, b.child.nameKana));
}

/** 連絡の記録と毎週の休みから、その枠でのその子の欠席・遅刻・早退（参加なら null） */
export function effectiveKind(practice: Practice, child: Child, record: AbsenceRecord | null): AbsenceKind | null {
  if (record) return record.kind === "attend" ? null : record.kind;
  return child.offWeekdays.includes(weekdayOf(practice.date)) ? "absent" : null;
}

/** 日本時間の今が「開始 30 分前」以降か */
export function isPastContactLimit(practice: Practice, now: Date): boolean {
  return jstParts(now).dateTime >= addMinutes(`${practice.date}T${practice.startTime}`, -30);
}

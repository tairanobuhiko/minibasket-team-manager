import { formatJpDate } from "../../lib/time";
import { DIVISION_LABEL } from "../../types";
import type { NewPractice } from "./repo";

/**
 * 2 つの枠が重なるか。日付が同じで、時間が重なり、区分がぶつかるとき。
 * 区分は同じか、どちらかが合同ならぶつかる。終わりと始まりが同じ時刻なだけなら重ならない。
 */
export function overlaps(a: NewPractice, b: NewPractice): boolean {
  if (a.date !== b.date) return false;
  if (!(a.startTime < b.endTime && b.startTime < a.endTime)) return false;
  return a.division === b.division || a.division === "all" || b.division === "all";
}

export type Overlap<T extends NewPractice> = { index: number; other: NewPractice | T; otherIndex: number | null };

/** 新しい行ごとに、最初に重なった登録済みの枠か、それより前の新しい行を返す */
export function findOverlaps<T extends NewPractice>(rows: NewPractice[], existing: T[]): Overlap<T>[] {
  const found: Overlap<T>[] = [];
  rows.forEach((row, index) => {
    const old = existing.find((e) => overlaps(row, e));
    if (old) {
      found.push({ index, other: old, otherIndex: null });
      return;
    }
    const earlier = rows.slice(0, index).findIndex((r) => overlaps(row, r));
    if (earlier >= 0) found.push({ index, other: rows[earlier], otherIndex: earlier });
  });
  return found;
}

/** 警告の文に使う「12/5(土) 12:00〜14:45 合同」 */
export function slotText(p: NewPractice): string {
  return `${formatJpDate(p.date)} ${p.startTime}〜${p.endTime} ${DIVISION_LABEL[p.division]}`;
}

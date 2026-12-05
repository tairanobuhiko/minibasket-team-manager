import { describe, expect, it } from "vitest";
import { effectiveAbsences, isEligibleForPractice, isPastContactLimit } from "../src/features/absences/logic";
import type { Child } from "../src/features/families/repo";
import type { Practice } from "../src/features/practices/repo";

const sat: Practice = {
  id: 1,
  date: "2026-12-05",
  startTime: "12:00",
  endTime: "14:45",
  place: "みなみ小",
  division: "all",
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
  bagReceiverSlot: null,
};
const girlsSun: Practice = { ...sat, id: 2, date: "2026-12-06", division: "girls" };
const mori: Child = { id: 10, familyId: 1, nameKana: "たいら もり", gender: "girl", graduationYear: 2028, offWeekdays: [6], iconVersion: null };
const ken: Child = { id: 11, familyId: 2, nameKana: "おおの けん", gender: "boy", graduationYear: 2027, offWeekdays: [], iconVersion: null };
const grad: Child = { id: 12, familyId: 3, nameKana: "そつだん", gender: "girl", graduationYear: 2025, offWeekdays: [], iconVersion: null };

describe("effectiveAbsences", () => {
  it("毎週の休みの曜日は自動で欠席になる", () => {
    expect(effectiveAbsences(sat, [mori, ken], [])).toEqual([
      { child: mori, kind: "absent", memo: "毎週の休み", source: "regular" },
    ]);
  });
  it("attend の記録があれば毎週の休みでも出さない", () => {
    expect(effectiveAbsences(sat, [mori], [{ childId: 10, kind: "attend", memo: "" }])).toEqual([]);
  });
  it("登録された遅刻は毎週の休みより優先する", () => {
    expect(effectiveAbsences(sat, [mori], [{ childId: 10, kind: "late", memo: "13時に着きます" }])).toEqual([
      { child: mori, kind: "late", memo: "13時に着きます", source: "manual" },
    ]);
  });
  it("女子の枠に男子の欠席は出さない", () => {
    expect(effectiveAbsences(girlsSun, [ken], [{ childId: 11, kind: "absent", memo: "" }])).toEqual([]);
  });
  it("卒団済みの子は欠席一覧に出さない", () => {
    expect(effectiveAbsences(sat, [grad], [{ childId: 12, kind: "absent", memo: "" }])).toEqual([]);
  });
  it("子どもの名前の順に並べる", () => {
    const rows = effectiveAbsences(sat, [mori, ken], [{ childId: 11, kind: "early", memo: "" }]);
    expect(rows.map((r) => r.child.nameKana)).toEqual(["おおの けん", "たいら もり"]);
  });
});

describe("isEligibleForPractice", () => {
  it("合同は全員、女子の枠は女子だけ", () => {
    expect(isEligibleForPractice(ken, sat)).toBe(true);
    expect(isEligibleForPractice(ken, girlsSun)).toBe(false);
    expect(isEligibleForPractice(mori, girlsSun)).toBe(true);
  });
});

describe("isPastContactLimit", () => {
  it("開始 30 分前を過ぎたかを日本時間で判定する", () => {
    expect(isPastContactLimit(sat, new Date("2026-12-05T02:29:00Z"))).toBe(false);
    expect(isPastContactLimit(sat, new Date("2026-12-05T02:30:00Z"))).toBe(true);
  });
});

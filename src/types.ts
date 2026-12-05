export type Role = "parent" | "sewanin";
/** 係。役割とは別に持つ（世話人には付けない） */
export type Job = "roster";
export type Division = "all" | "boys" | "girls";
export type Gender = "boy" | "girl";
export type Bag = "sat" | "mon" | "none";
export type AbsenceKind = "absent" | "late" | "early";
export type Answer = "yes" | "maybe" | "no";
export type Escort = "mother" | "father" | "both" | "none" | "undecided";
export type Car = "yes" | "no" | "undecided";

export const ROLE_LABEL: Record<Role, string> = { parent: "保護者", sewanin: "世話人" };
export const JOB_LABEL: Record<Job, string> = { roster: "当番表係" };
export const DIVISION_LABEL: Record<Division, string> = { all: "合同", boys: "男子", girls: "女子" };
export const GENDER_LABEL: Record<Gender, string> = { boy: "男子", girl: "女子" };
export const BAG_LABEL: Record<Bag, string> = { sat: "土バッグ", mon: "月バッグ", none: "なし" };
export const ABSENCE_LABEL: Record<AbsenceKind, string> = { absent: "欠席", late: "遅刻", early: "早退" };
export const ANSWER_LABEL: Record<Answer, string> = { yes: "○", maybe: "△", no: "×" };
export const ESCORT_LABEL: Record<Escort, string> = {
  mother: "母",
  father: "父",
  both: "両方",
  none: "なし",
  undecided: "未定",
};
export const CAR_LABEL: Record<Car, string> = { yes: "出せる", no: "出せない", undecided: "未定" };
export const WEEKDAY_LABEL = ["日", "月", "火", "水", "木", "金", "土"];

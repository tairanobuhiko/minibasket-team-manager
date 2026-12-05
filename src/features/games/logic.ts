import { formatJpDate, formatJpDateTime, gradeOf, jstParts } from "../../lib/time";
import type { Answer, Escort } from "../../types";
import type { Child, Family } from "../families/repo";
import type { ChildAnswer, FamilyAnswer, Game } from "./repo";

/** 試合の対象か。区分と学年（在籍中の 1〜6 年に限る）が合う子と、個別に加えた子 */
export function isTargetChild(game: Game, child: Pick<Child, "id" | "gender" | "graduationYear">): boolean {
  if (game.extraChildIds.includes(child.id)) return true;
  return isInRange(game, child);
}

/** 区分と学年（在籍中の 1〜6 年に限る）が試合の対象に合うか（個別に加えた子は見ない） */
function isInRange(game: Pick<Game, "targetDivision" | "gradeMin" | "gradeMax" | "date">, child: Pick<Child, "gender" | "graduationYear">): boolean {
  if (game.targetDivision === "boys" && child.gender !== "boy") return false;
  if (game.targetDivision === "girls" && child.gender !== "girl") return false;
  const grade = gradeOf(child.graduationYear, game.date);
  return grade >= Math.max(1, game.gradeMin) && grade <= Math.min(6, game.gradeMax);
}

/**
 * 個別に加える子として保存する id。在籍中（試合の日に 1〜6 年）で、学年の範囲に入っていない子だけ
 * （範囲に入っている子は加えなくても対象なので、二重に数えないよう外す）
 */
export function extrasToSave(game: Omit<Game, "id">, children: Pick<Child, "id" | "gender" | "graduationYear">[]): number[] {
  return children
    .filter((ch) => game.extraChildIds.includes(ch.id))
    .filter((ch) => {
      const grade = gradeOf(ch.graduationYear, game.date);
      return grade >= 1 && grade <= 6 && !isInRange(game, ch);
    })
    .map((ch) => ch.id)
    .sort((a, b) => a - b);
}

/** 日本時間の今が締め切り以降か */
export function isPastDeadline(game: Game, now: Date): boolean {
  return jstParts(now).dateTime >= game.deadline;
}

export type DivisionSummary = {
  division: "boys" | "girls";
  targetCount: number;
  answeredCount: number;
  yes: number;
  maybe: number;
  no: number;
  unanswered: number;
  escorts: number;
  escortsUndecided: number;
  seats: number;
  seatsNeeded: number;
  seatShortage: number;
  unansweredFamilies: string[];
  rows: {
    familyId: number;
    familyName: string;
    children: { nameKana: string; answer: Answer | null }[];
    family: FamilyAnswer | null;
  }[];
};

const ESCORT_COUNT: Record<Escort, number> = { mother: 1, father: 1, both: 2, none: 0, undecided: 0 };

/**
 * 区分ごとに集計する。家庭の引率・車は、その区分に対象の子がいる家庭だけ数える
 * （男女のきょうだいがいる家庭は両方の区分に入る）。
 * 必要な席は「○ の子のうち、自分の家庭の車に乗らない子」の数。
 */
export function summarizeGame(
  game: Game,
  families: Pick<Family, "id" | "displayName">[],
  children: Child[],
  childAnswers: ChildAnswer[],
  familyAnswers: FamilyAnswer[],
): DivisionSummary[] {
  // 区分の子に加えて、個別に加えた子の性別の区分も出す（女子の試合に男子を加えたときなど）
  const extraGenders = children.filter((ch) => game.extraChildIds.includes(ch.id)).map((ch) => ch.gender);
  const divisions = (["boys", "girls"] as const).filter(
    (d) => game.targetDivision === "all" || game.targetDivision === d || extraGenders.includes(d === "boys" ? "boy" : "girl"),
  );
  const answerOf = new Map(childAnswers.map((a) => [a.childId, a.answer]));
  const familyAnswerOf = new Map(familyAnswers.map((a) => [a.familyId, a]));

  return divisions.map((division) => {
    const gender = division === "boys" ? "boy" : "girl";
    const kids = children.filter((ch) => ch.gender === gender && isTargetChild(game, ch));
    const fams = families.filter((f) => kids.some((k) => k.familyId === f.id));
    const answers = kids.map((k) => answerOf.get(k.id));
    const count = (a: Answer) => answers.filter((x) => x === a).length;
    const answered = answers.filter((x) => x !== undefined).length;

    let escorts = 0;
    let escortsUndecided = 0;
    let seats = 0;
    for (const f of fams) {
      const fa = familyAnswerOf.get(f.id);
      if (!fa) continue;
      escorts += ESCORT_COUNT[fa.escort];
      if (fa.escort === "undecided") escortsUndecided += 1;
      if (fa.car === "yes") seats += fa.seats;
    }
    const seatsNeeded = kids.filter(
      (k) => answerOf.get(k.id) === "yes" && familyAnswerOf.get(k.familyId)?.car !== "yes",
    ).length;

    return {
      division,
      targetCount: kids.length,
      answeredCount: answered,
      yes: count("yes"),
      maybe: count("maybe"),
      no: count("no"),
      unanswered: kids.length - answered,
      escorts,
      escortsUndecided,
      seats,
      seatsNeeded,
      seatShortage: Math.max(0, seatsNeeded - seats),
      unansweredFamilies: fams
        .filter((f) => kids.some((k) => k.familyId === f.id && !answerOf.has(k.id)))
        .map((f) => f.displayName),
      rows: fams.map((f) => ({
        familyId: f.id,
        familyName: f.displayName,
        children: kids.filter((k) => k.familyId === f.id).map((k) => ({ nameKana: k.nameKana, answer: answerOf.get(k.id) ?? null })),
        family: familyAnswerOf.get(f.id) ?? null,
      })),
    };
  });
}

export type FamilySummary = {
  targetCount: number;
  answeredCount: number;
  yes: number;
  maybe: number;
  no: number;
  unanswered: number;
  unansweredFamilies: string[];
  rows: { familyId: number; familyName: string; answer: Answer | null; memo: string }[];
};

/** 家庭ごとに聞くときの集計。対象は、対象の区分の在籍中の部員が 1 人でもいる家庭（コーチの家庭は子どもがいないので入らない） */
export function summarizeFamilyGame(
  game: Game,
  families: Pick<Family, "id" | "displayName">[],
  children: Child[],
  familyAnswers: FamilyAnswer[],
): FamilySummary {
  const answerOf = new Map(familyAnswers.filter((a) => a.answer !== null).map((a) => [a.familyId, a]));
  const fams = families.filter((f) => children.some((ch) => ch.familyId === f.id && isTargetChild(game, ch)));
  const count = (x: Answer) => fams.filter((f) => answerOf.get(f.id)?.answer === x).length;
  const answered = fams.filter((f) => answerOf.has(f.id)).length;
  return {
    targetCount: fams.length,
    answeredCount: answered,
    yes: count("yes"),
    maybe: count("maybe"),
    no: count("no"),
    unanswered: fams.length - answered,
    unansweredFamilies: fams.filter((f) => !answerOf.has(f.id)).map((f) => f.displayName),
    rows: fams.map((f) => ({ familyId: f.id, familyName: f.displayName, answer: answerOf.get(f.id)?.answer ?? null, memo: answerOf.get(f.id)?.memo ?? "" })),
  };
}

/** subject は催促する回答（子どもごとの試合は「出欠の回答」、家庭ごとは「可否の回答」） */
export function buildReminderText(input: {
  title: string;
  date: string;
  deadline: string;
  familyNames: string[];
  url: string;
  subject?: string;
}): string {
  return [
    `【${formatJpDate(input.date)} ${input.title}】${input.subject ?? "出欠の回答"}がまだのご家庭があります。`,
    `締め切りは ${formatJpDateTime(input.deadline)} です。こちらから回答をお願いします。`,
    `（未回答）${input.familyNames.map((n) => `${n}さん`).join("、")}`,
    input.url,
  ].join("\n");
}

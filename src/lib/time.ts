import { WEEKDAY_LABEL } from "../types";

const JST_OFFSET_MS = 9 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** UTC の Date を、日本時間の日付・時刻に分ける */
export function jstParts(d: Date): { date: string; time: string; dateTime: string; weekday: number } {
  const j = new Date(d.getTime() + JST_OFFSET_MS);
  const date = `${j.getUTCFullYear()}-${pad(j.getUTCMonth() + 1)}-${pad(j.getUTCDate())}`;
  const time = `${pad(j.getUTCHours())}:${pad(j.getUTCMinutes())}`;
  return { date, time, dateTime: `${date}T${time}`, weekday: j.getUTCDay() };
}

/** "YYYY-MM-DD" または "YYYY-MM-DDTHH:MM"（日本時間）を、その瞬間を表す Date にする */
export function parseJst(s: string): Date {
  const [date, time = "00:00"] = s.split("T");
  return new Date(`${date}T${time}:00+09:00`);
}

/** 4 月始まりの年度 */
export function schoolYear(date: string): number {
  const [y, m] = date.split("-").map(Number);
  return m >= 4 ? y : y - 1;
}

export function gradeOf(graduationYear: number, date: string): number {
  return 6 - (graduationYear - schoolYear(date));
}

export function graduationYearFromGrade(grade: number, date: string): number {
  return schoolYear(date) + (6 - grade);
}

export function weekdayOf(date: string): number {
  return jstParts(parseJst(date)).weekday;
}

export function formatJpDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}(${WEEKDAY_LABEL[weekdayOf(date)]})`;
}

export function formatJpDateTime(dateTime: string): string {
  const [date, time] = dateTime.split("T");
  return `${formatJpDate(date)} ${time}`;
}

/** "2026/12/3(木) 09:05" の形。年をまたいでも読み違えないよう、年も出す */
export function formatJpDateTimeWithYear(dateTime: string): string {
  return `${dateTime.slice(0, 4)}/${formatJpDateTime(dateTime)}`;
}

export function addMinutes(dateTime: string, minutes: number): string {
  return jstParts(new Date(parseJst(dateTime).getTime() + minutes * 60_000)).dateTime;
}

export function addDays(date: string, days: number): string {
  return jstParts(new Date(parseJst(date).getTime() + days * 86_400_000)).date;
}

/** "YYYY-MM" の形か */
export function isMonth(s: string): boolean {
  const m = s.match(/^(\d{4})-(\d{2})$/);
  return m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** 月の初日と末日（"-31" で止めても文字列の比較で正しく絞れる） */
export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-31` };
}

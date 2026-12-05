import type { Bag, Division } from "../../types";
import type { Family } from "../families/repo";
import type { NewPractice } from "./repo";

export type PasteError = { line: number; message: string };

const pad = (n: number) => String(n).padStart(2, "0");

function validDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** "M/D"（年は defaultYear）・"YYYY/M/D"・"YYYY-MM-DD"・"M月D日" を "YYYY-MM-DD" に。後ろの曜日 "(土)" は無視する。読めなければ null */
export function parseDate(raw: string, defaultYear: number): string | null {
  const s = raw.replace(/\s*[(（][^)）]*[)）]\s*$/, "").trim();
  const kanji = s.match(/^(\d{1,2})月(\d{1,2})日$/);
  if (kanji) return validDate(defaultYear, Number(kanji[1]), Number(kanji[2]));
  const full = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (full) return validDate(Number(full[1]), Number(full[2]), Number(full[3]));
  const short = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (short) return validDate(defaultYear, Number(short[1]), Number(short[2]));
  return null;
}

/** "9:00" を "09:00" に。読めなければ null */
export function parseTime(s: string): string | null {
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

const DIVISIONS: Record<string, Division> = { 合同: "all", 男子: "boys", 女子: "girls" };
const BAGS: Record<string, Bag> = {
  "": "none",
  なし: "none",
  土: "sat",
  土バッグ: "sat",
  土バック: "sat",
  月: "mon",
  月バッグ: "mon",
  月バック: "mon",
};

/** 当番表で「なし」を表す線（－ ー - — ―）は空として扱う */
const blankIfDash = (s: string) => (/^[－ー\-—―]+$/.test(s) ? "" : s);

/** 家庭名の照合用。全角・半角のかっこや空白の違いをなくす */
const nameKey = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

/** "12:00 ～ 14:45" のように 1 つのセルにまとまった時間 */
const TIME_RANGE = /^(\d{1,2}:\d{2})\s*[～〜~\-－]\s*(\d{1,2}:\d{2})$/;

export type SkippedRow = { line: number; text: string };

/** 11 列の並び: 日付・開始・終了・場所・区分・当番1・当番2・バッグ・受取場所・受取日・メモ */
type Cells = [string, string, string, string, string, string, string, string, string, string, string];

/**
 * 世話人が作っている当番表（8 列: 日にち・区分・場所・時間・当番者・受取場所・受取日・バッグ）の行を、11 列の並びに直す。
 * 結合セルをコピーすると空になるので、日付・区分・場所が空なら上の行と同じとみなす。
 * 時間も当番もない大会の行は "skip"、練習の行として読めない行は誤りの文を返す。
 */
function fromDutySheet(
  cells: string[],
  carry: { dateS: string; divS: string; place: string },
): Cells | "skip" | "ignore" | string {
  const [dateS = "", divS = "", place = "", timeS = "", dutyS = "", pickupPlace = "", pickupS = "", bagS = ""] = cells;
  if (dateS && /\d/.test(dateS)) {
    carry.dateS = dateS;
    carry.divS = "";
    carry.place = "";
  }
  // 区分のセルは、大会の行と下の練習の行で結合されていることがあるので、大会の行でも引き継ぐ
  if (divS) carry.divS = divS;
  const time = timeS.match(TIME_RANGE);
  if (!time) {
    if (dutyS) return `時間「${timeS}」が読めません（例: 12:00 ～ 14:45）。`;
    // 日付か区分があって、場所の列に大会の名前だけがある行
    if ((dateS || divS) && place && !timeS) return "skip";
    return "ignore";
  }
  if (place) carry.place = place;

  const memo: string[] = [];
  let division = carry.divS;
  if (division && !DIVISIONS[division]) {
    memo.push(division);
    division = "合同";
  }
  const [duty1 = "", duty2 = ""] = dutyS.split(/[・･]/).map((n) => n.trim());
  return [
    carry.dateS,
    time[1],
    time[2],
    carry.place,
    division,
    duty1,
    duty2,
    blankIfDash(bagS),
    blankIfDash(pickupPlace),
    blankIfDash(pickupS),
    memo.join(" / "),
  ];
}

/**
 * Excel や Google スプレッドシートからコピーした当番表の行を読む（タブ区切りかカンマ区切り）。
 * 次の 2 つの形を読める。
 * - 世話人が作っている当番表そのまま（時間が「12:00 ～ 14:45」の 8 列）
 * - 11 列の並び: 日付・開始・終了・場所・区分・当番1・当番2・バッグ・受取場所・受取日・メモ
 * 1 行でも誤りがあれば rows は空で返す。大会だけの行は登録せず skipped に入れる。
 */
export function parsePracticeRows(
  text: string,
  defaultYear: number,
  families: Pick<Family, "id" | "displayName">[],
): { rows: NewPractice[]; rowLines: number[]; errors: PasteError[]; skipped: SkippedRow[] } {
  const byName = new Map(families.map((f) => [nameKey(f.displayName), f.id]));
  const rows: NewPractice[] = [];
  const rowLines: number[] = [];
  const errors: PasteError[] = [];
  const skipped: SkippedRow[] = [];

  const lines = text.split(/\r?\n/).map((raw) => raw.split(raw.includes("\t") ? "\t" : ",").map((s) => s.trim()));
  const isDutySheet = lines.some((cells) => TIME_RANGE.test(cells[3] ?? ""));
  const carry = { dateS: "", divS: "", place: "" };

  lines.forEach((raw, i) => {
    const line = i + 1;
    const err = (message: string) => errors.push({ line, message });
    if (raw.every((c) => c === "") || /^(日付|日にち)/.test(raw[0])) return;

    let cells: string[];
    if (isDutySheet) {
      const r = fromDutySheet(raw, carry);
      if (r === "ignore") return;
      if (r === "skip") {
        skipped.push({ line, text: raw.filter((c) => c !== "").join(" ") });
        return;
      }
      if (typeof r === "string") {
        err(r);
        return;
      }
      cells = r;
    } else {
      cells = [...raw];
      while (cells.length < 11) cells.push("");
    }
    const [dateS, startS, endS, place, divS, duty1S, duty2S, bagS, pickupPlace, pickupS, memo] = cells;

    const date = parseDate(dateS, defaultYear);
    if (!date) err(`日付「${dateS}」が読めません（例: 12/5）。`);
    const startTime = parseTime(startS);
    const endTime = parseTime(endS);
    if (!startTime) err(`開始「${startS}」が読めません（例: 9:00）。`);
    if (!endTime) err(`終了「${endS}」が読めません（例: 11:30）。`);
    if (startTime && endTime && endTime <= startTime) err("終了が開始より前になっています。");
    if (!place) err("場所が空です。");
    const division = DIVISIONS[divS];
    if (!division) err(`区分「${divS}」は 合同・男子・女子 のどれかにしてください。`);

    const duty = (name: string): number | null => {
      if (!name) return null;
      const id = byName.get(nameKey(name));
      if (id === undefined) {
        err(`当番「${name}」という家庭がありません。家庭の表示名と同じにしてください。`);
        return null;
      }
      return id;
    };
    // 名前の前の ○ は、バッグを受け取る当番の印
    const receiver = (name: string) => /^[○〇]/.test(name);
    const bagReceiverSlot = receiver(duty1S) ? 1 : receiver(duty2S) ? 2 : null;
    const withoutMark = (name: string) => name.replace(/^[○〇]\s*/, "");
    const duty1FamilyId = duty(withoutMark(duty1S));
    const duty2FamilyId = duty(withoutMark(duty2S));
    if (duty1FamilyId !== null && duty1FamilyId === duty2FamilyId) err("当番 1 と当番 2 に同じ家庭が入っています。");

    const bag = BAGS[bagS];
    if (!bag) err(`バッグ「${bagS}」は 土・月・空欄 のどれかにしてください。`);

    let bagPickupDate = "";
    if (pickupS && date) {
      const year = Number(date.slice(0, 4));
      let d = parseDate(pickupS, year);
      // 受取日は枠の日付より前のはずなので、後ろになったら前の年として読む
      if (d && !/^\d{4}/.test(pickupS) && d > date) d = parseDate(pickupS, year - 1);
      if (!d) err(`受取日「${pickupS}」が読めません（例: 11/29）。`);
      bagPickupDate = d ?? "";
    }

    if (date && startTime && endTime && division && bag) {
      rowLines.push(line);
      rows.push({
        date,
        startTime,
        endTime,
        place,
        division,
        duty1FamilyId,
        duty2FamilyId,
        bag,
        bagPickupPlace: pickupPlace,
        bagPickupDate,
        memo,
        bagReceiverSlot,
      });
    }
  });

  return errors.length > 0 ? { rows: [], rowLines: [], errors, skipped } : { rows, rowLines, errors, skipped };
}

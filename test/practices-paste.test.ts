import { describe, expect, it } from "vitest";
import { parsePracticeRows } from "../src/features/practices/paste";

const fams = [
  { id: 1, displayName: "平" },
  { id: 2, displayName: "鈴木" },
  { id: 3, displayName: "鈴木（茉）" },
];

describe("parsePracticeRows", () => {
  it("見出しつきのタブ区切りの行を読み取る", () => {
    const text =
      "日付\t開始\t終了\t場所\t区分\t当番1\t当番2\tバッグ\t受取場所\t受取日\tメモ\n" +
      "12/5\t12:00\t14:45\tみなみ小\t合同\t平\t鈴木\t土\tみなみ小\t11/29\t";
    const { rows, errors } = parsePracticeRows(text, 2026, fams);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        startTime: "12:00",
        endTime: "14:45",
        place: "みなみ小",
        division: "all",
        duty1FamilyId: 1,
        duty2FamilyId: 2,
        bag: "sat",
        bagPickupPlace: "みなみ小",
        bagPickupDate: "2026-11-29",
        memo: "",
        bagReceiverSlot: null,
      },
    ]);
  });

  it("9:00 を 09:00 にし、当番とバッグの空欄は未定・なしにする", () => {
    const { rows, errors } = parsePracticeRows("12/6,9:00,11:30,みなみ小,女子,鈴木（茉）,,,,,鍵は職員室", 2026, fams);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      date: "2026-12-06",
      startTime: "09:00",
      division: "girls",
      duty1FamilyId: 3,
      duty2FamilyId: null,
      bag: "none",
      bagPickupDate: "",
      memo: "鍵は職員室",
    });
  });

  it("YYYY/M/D と YYYY-MM-DD の日付も読む。空行は飛ばす", () => {
    const { rows } = parsePracticeRows("2027/1/9,9:00,12:00,みなみ小,男子,,,,,,\n\n2027-01-10,9:00,12:00,みなみ小,合同,,,月,,,", 2026, fams);
    expect(rows.map((r) => [r.date, r.division, r.bag])).toEqual([
      ["2027-01-09", "boys", "none"],
      ["2027-01-10", "all", "mon"],
    ]);
  });

  it("知らない家庭名・ありえない区分・壊れた日付は行番号つきで返し、1 行も返さない", () => {
    const { rows, errors } = parsePracticeRows(
      "12/5,12:00,14:45,みなみ小,合同,平,佐藤,,,,\n12/40,12:00,14:45,みなみ小,男女,平,鈴木,,,,",
      2026,
      fams,
    );
    expect(rows).toEqual([]);
    expect(errors.map((e) => e.line)).toEqual([1, 2, 2]);
    expect(errors[0].message).toContain("佐藤");
  });

  it("終了が開始より前なら誤りにする", () => {
    const { errors } = parsePracticeRows("12/5,14:45,12:00,みなみ小,合同,,,,,,", 2026, fams);
    expect(errors[0].message).toContain("終了");
  });

  it("受取日の月が枠の月より後なら前の年として読む（1 月の枠で受取日 12/27）", () => {
    const { rows } = parsePracticeRows("1/9,9:00,12:00,みなみ小,合同,,,土,みなみ小,12/27,", 2027, fams);
    expect(rows[0].bagPickupDate).toBe("2026-12-27");
  });

  it("同じ家庭を当番 2 枠に入れたら誤りにする", () => {
    const { errors } = parsePracticeRows("12/5,12:00,14:45,みなみ小,合同,平,平,,,,", 2026, fams);
    expect(errors[0].message).toContain("同じ家庭");
  });
});

/** 世話人が作っている当番表（8 列・結合セルあり）をそのままコピーした形。名前は架空 */
const SHEET = [
  "12/5(土)\t合同\tみなみ小\t12:00 ～ 14:45\t平 ・ 鈴木\tみなみ小\t11/29(日)\t土バック",
  "12/6(日)\t女子\tみなみ小\t9:00 ～ 11:30\t大野 ・ 中島\tみなみ小\t12/5(土)\t土バック",
  "\t男子\t\t11:30 ～ 13:45\t佐藤 ・ 高橋",
  "12/7(月)\t合同\tみなみ小\t16:00 ～ 18:15\t○田中 ・ 伊藤\tみなみ小\t11/30(月)\t月バック",
  "12/13(日)\t男子\tみなみ小\t9:00 ～ 11:30\t山田 ・ 平\tみなみ小\t12月12日\t土バック",
  "\t女子\t\t11:30 ～ 13:45\t大野 ・ 鈴木\t－\t－\t－",
  "12/19(土)\t対象者\t区民大会U10＠〇〇区総合体育館（詳細別途）",
  "\t合同\tみなみ小\t12:00 ～ 14:45\t中島 ・ 佐藤\tみなみ小\t12/13(日)\t土バック",
  "12/21(月)\t合同\tみなみ小\t16:00 ～ 18:15\t○高橋 ・ 鈴木(茉)\tみなみ小\t12/14(月)\t月バック",
  "12/27(日)\t勝ち上がり時\t〇〇区民体育大会＠中央体育館",
  "\t敗退時\tみなみ小\t10:00 ～ 12:00\t田中 ・ 伊藤\tみなみ小\t12/26(土)\t土バック",
  "\t\t\t12:00 ～ 13:45\t山田 ・ 大野\t－\t－\t－",
].join("\n");

const sheetFams = ["平", "鈴木", "大野", "中島", "佐藤", "高橋", "田中", "伊藤", "山田", "鈴木（茉）"].map((displayName, i) => ({
  id: i + 1,
  displayName,
}));
const idOf = (name: string) => sheetFams.find((f) => f.displayName === name)!.id;

describe("当番表をそのまま貼った形", () => {
  const { rows, errors, skipped } = parsePracticeRows(SHEET, 2026, sheetFams);

  it("誤りなく、練習の行だけを登録する", () => {
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(10);
  });

  it("曜日つきの日付と、1 つのセルにまとまった時間を読む", () => {
    expect(rows[0]).toMatchObject({ date: "2026-12-05", startTime: "12:00", endTime: "14:45", place: "みなみ小", division: "all" });
  });

  it("「A ・ B」の当番を 2 家庭に分ける", () => {
    expect(rows[0]).toMatchObject({ duty1FamilyId: idOf("平"), duty2FamilyId: idOf("鈴木") });
  });

  it("受取場所・受取日・「土バック」を読み、受取日は前の月でも前の日付として読む", () => {
    expect(rows[0]).toMatchObject({ bag: "sat", bagPickupPlace: "みなみ小", bagPickupDate: "2026-11-29" });
    expect(rows[3]).toMatchObject({ bag: "mon", bagPickupDate: "2026-11-30" });
  });

  it("「12月12日」の書き方の受取日を読む", () => {
    expect(rows[4]).toMatchObject({ date: "2026-12-13", bagPickupDate: "2026-12-12" });
  });

  it("日付・場所が空の行は、上の行と同じとみなす", () => {
    expect(rows[2]).toMatchObject({ date: "2026-12-06", place: "みなみ小", division: "boys", startTime: "11:30", endTime: "13:45" });
  });

  it("「－」のバッグと受取欄は、なし・空にする", () => {
    expect(rows[5]).toMatchObject({ date: "2026-12-13", division: "girls", bag: "none", bagPickupPlace: "", bagPickupDate: "" });
  });

  it("名前の前の ○ は外して、バッグを受け取る当番にする", () => {
    expect(rows[3]).toMatchObject({ duty1FamilyId: idOf("田中"), duty2FamilyId: idOf("伊藤"), memo: "", bagReceiverSlot: 1 });
  });

  it("半角のかっこの名前も、全角のかっこの表示名と同じ家庭とみなす", () => {
    expect(rows[7]).toMatchObject({ date: "2026-12-21", duty2FamilyId: idOf("鈴木（茉）") });
  });

  it("「敗退時」のような区分は合同にして、メモに残す。空の区分は上の行と同じ", () => {
    expect(rows[7 + 1]).toMatchObject({ date: "2026-12-27", division: "all", startTime: "10:00", memo: "敗退時" });
  });

  it("大会だけの行は登録せず、飛ばした行として返す", () => {
    expect(skipped.map((s) => s.line)).toEqual([7, 10]);
    expect(skipped[0].text).toContain("区民大会U10");
    expect(rows.some((r) => r.date === "2026-12-19" && r.place.includes("区民大会"))).toBe(false);
    expect(rows.find((r) => r.date === "2026-12-19")).toMatchObject({ division: "all", place: "みなみ小" });
  });

  it("表のタイトルや見出しの行が混ざっていても飛ばす", () => {
    const withHeader = `〇〇ミニバス練習計画／当番表 2026年12月\n\n日にち\t区分\t場所\t時間\t当番者\t当番バック受取\n\t\t\t\t\t場所\t日にち\tバック\n${SHEET}`;
    const r = parsePracticeRows(withHeader, 2026, sheetFams);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(10);
    expect(r.skipped).toHaveLength(2);
  });

  it("当番はあるのに時間が読めない行は、飛ばさずに誤りにする", () => {
    const r = parsePracticeRows("12/5(土)\t合同\tみなみ小\t12:00 ～\t平 ・ 鈴木\tみなみ小\t11/29(日)\t土バック\n12/6(日)\t女子\tみなみ小\t9:00 ～ 11:30\t大野 ・ 中島\t\t\t", 2026, sheetFams);
    expect(r.rows).toEqual([]);
    expect(r.errors[0]).toMatchObject({ line: 1 });
    expect(r.errors[0].message).toContain("時間");
  });

  it("登録されていない家庭の名前は、行番号つきで誤りにする", () => {
    const r = parsePracticeRows("12/5(土)\t合同\tみなみ小\t12:00 ～ 14:45\t平 ・ 小川\t\t\t", 2026, sheetFams);
    expect(r.errors[0].message).toContain("小川");
  });

  it("大会や練習試合の行の区分は、下の空の区分の行に引き継ぐ（結合セル）。祝日つきの日付も読む", () => {
    const r = parsePracticeRows(
      [
        "11/15(日)\t合同\t練習試合予定（詳細別途）",
        "\t\tみなみ小\t9:00 ～ 11:30\t平 ・ 鈴木\tみなみ小\t11/14(土)\t土バック",
        "\t\t\t11:30 ～ 13:45\t大野 ・ 中島\t－\t－\t－",
        "11/23(月祝)\t女子\t練習試合予定（詳細別途）",
        "\t\tみなみ小\t9:00 ～ 12:00\t佐藤 ・ 高橋\t駅前\t11/21(土)\t土バック",
      ].join("\n"),
      2026,
      sheetFams,
    );
    expect(r.errors).toEqual([]);
    expect(r.skipped.map((x) => x.line)).toEqual([1, 4]);
    expect(r.rows.map((x) => [x.date, x.division, x.place, x.startTime])).toEqual([
      ["2026-11-15", "all", "みなみ小", "09:00"],
      ["2026-11-15", "all", "みなみ小", "11:30"],
      ["2026-11-23", "girls", "みなみ小", "09:00"],
    ]);
    expect(r.rows[2].bagPickupPlace).toBe("駅前");
  });
});

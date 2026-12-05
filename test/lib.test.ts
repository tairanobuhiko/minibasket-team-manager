import { describe, expect, it } from "vitest";
import { randomToken, sha256Hex } from "../src/lib/crypto";
import { isKanaName } from "../src/lib/names";
import {
  addDays,
  addMinutes,
  formatJpDate,
  formatJpDateTime,
  formatJpDateTimeWithYear,
  gradeOf,
  graduationYearFromGrade,
  isMonth,
  jstParts,
  monthRange,
  schoolYear,
  shiftMonth,
  weekdayOf,
} from "../src/lib/time";

describe("time", () => {
  it("UTC の時刻を日本時間の日付・時刻・曜日に分ける", () => {
    expect(jstParts(new Date("2026-11-22T11:00:00Z"))).toEqual({
      date: "2026-11-22",
      time: "20:00",
      dateTime: "2026-11-22T20:00",
      weekday: 0,
    });
  });
  it("UTC では前日でも日本時間では翌日になる", () => {
    expect(jstParts(new Date("2026-11-22T15:30:00Z")).date).toBe("2026-11-23");
  });
  it("年度は 4 月始まり", () => {
    expect(schoolYear("2027-03-31")).toBe(2026);
    expect(schoolYear("2027-04-01")).toBe(2027);
  });
  it("学年は卒団予定の年度から計算し、4 月に上がる", () => {
    expect(gradeOf(2028, "2026-11-27")).toBe(4);
    expect(gradeOf(2028, "2027-04-01")).toBe(5);
    expect(graduationYearFromGrade(4, "2026-11-27")).toBe(2028);
  });
  it("曜日と日本語の日付表示", () => {
    expect(weekdayOf("2026-12-05")).toBe(6);
    expect(formatJpDate("2027-01-10")).toBe("1/10(日)");
    expect(formatJpDateTime("2026-11-22T20:00")).toBe("11/22(日) 20:00");
    expect(formatJpDateTimeWithYear("2026-12-03T09:05")).toBe("2026/12/3(木) 09:05");
    expect(formatJpDateTimeWithYear("2027-01-10T00:00")).toBe("2027/1/10(日) 00:00");
  });
  it("月をずらし、月の範囲を返す", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(isMonth("2026-12")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
  });
  it("分と日を足し引きする", () => {
    expect(addMinutes("2026-12-06T09:00", -30)).toBe("2026-12-06T08:30");
    expect(addMinutes("2026-12-06T00:10", -30)).toBe("2026-12-05T23:40");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("names", () => {
  it("ひらがな・カタカナ・混在の名前を受け付ける", () => {
    expect(isKanaName("たいら もり")).toBe(true);
    expect(isKanaName("たなか トキョー")).toBe(true);
    expect(isKanaName("ヴィクトリア・すずき")).toBe(true);
  });
  it("漢字・英字・空白だけの名前は受け付けない", () => {
    expect(isKanaName("平 もり")).toBe(false);
    expect(isKanaName("mori")).toBe(false);
    expect(isKanaName("　 ")).toBe(false);
  });
});

describe("crypto", () => {
  it("SHA-256 を 16 進で返す", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("32 バイトの base64url トークンを作る", () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(randomToken());
  });
});

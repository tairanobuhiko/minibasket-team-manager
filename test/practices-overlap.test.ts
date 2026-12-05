import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { findOverlaps, overlaps } from "../src/features/practices/overlap";
import type { NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

const p = (date: string, startTime: string, endTime: string, division: NewPractice["division"] = "all"): NewPractice => ({
  date,
  startTime,
  endTime,
  place: "みなみ小",
  division,
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
});

describe("練習の重なりの判定", () => {
  it("同じ日で時間が重なり、区分がぶつかると重なる", () => {
    expect(overlaps(p("2026-12-05", "12:00", "14:45"), p("2026-12-05", "13:00", "14:00", "girls"))).toBe(true);
    expect(overlaps(p("2026-12-05", "09:00", "11:30", "boys"), p("2026-12-05", "10:00", "12:00", "boys"))).toBe(true);
  });

  it("終わりと始まりが同じ時刻なだけなら重ならない", () => {
    expect(overlaps(p("2026-12-06", "09:00", "11:30", "girls"), p("2026-12-06", "11:30", "13:45", "girls"))).toBe(false);
  });

  it("男子と女子は同じ時間でも重ならない", () => {
    expect(overlaps(p("2026-12-06", "09:00", "11:30", "girls"), p("2026-12-06", "09:00", "11:30", "boys"))).toBe(false);
  });

  it("日付が違えば重ならない", () => {
    expect(overlaps(p("2026-12-05", "12:00", "14:45"), p("2026-12-06", "12:00", "14:45"))).toBe(false);
  });

  it("登録済みの枠と、新しい行どうしの重なりを見つける", () => {
    const existing = [{ ...p("2026-12-05", "12:00", "14:45"), id: 1 }];
    const rows = [p("2026-12-05", "12:00", "14:45"), p("2026-12-07", "16:00", "18:15"), p("2026-12-07", "17:00", "18:00", "boys")];
    expect(findOverlaps(rows, existing)).toEqual([
      { index: 0, other: existing[0], otherIndex: null },
      { index: 2, other: rows[1], otherIndex: 1 },
    ]);
  });
});

describe("登録の画面", () => {
  beforeEach(clearDb);

  const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM practices").first<{ n: number }>())!.n;
  const SHEET = "12/5(土)\t合同\tみなみ小\t12:00 ～ 14:45\t\tみなみ小\t11/29(日)\t土バック\n12/7(月)\t合同\tみなみ小\t16:00 ～ 18:15\t\t\t\t";

  it("同じ当番表を 2 回貼ると、2 回目は重なりを警告して 1 件も増えない", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平"), "sewanin"));
    const app = testApp();
    await postForm(app, "/admin/practices/paste", { year: "2026", rows: SHEET }, cookie);
    expect(await count()).toBe(2);
    const page = await (await postForm(app, "/admin/practices/paste", { year: "2026", rows: SHEET }, cookie)).text();
    expect(page).toContain("1 行目（12/5(土) 12:00〜14:45 合同）は、登録済みの 12/5(土) 12:00〜14:45 合同の練習と重なっています。");
    expect(page).toContain("2 行目");
    expect(page).toContain('name="allow_overlap"');
    expect(page).toContain("12/7(月)\t合同");
    expect(await count()).toBe(2);
  });

  it("貼った行どうしで重なっていても警告する", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平"), "sewanin"));
    const rows = "12/5,12:00,14:45,みなみ小,合同,,,,,,\n12/5,13:00,14:00,駅前,女子,,,,,,";
    const page = await (await postForm(testApp(), "/admin/practices/paste", { year: "2026", rows }, cookie)).text();
    expect(page).toContain("2 行目（12/5(土) 13:00〜14:00 女子）は、1 行目と重なっています。");
    expect(await count()).toBe(0);
  });

  it("「重なっていても登録する」にチェックを入れると登録できる", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平"), "sewanin"));
    const app = testApp();
    await postForm(app, "/admin/practices/paste", { year: "2026", rows: SHEET }, cookie);
    const page = await (await postForm(app, "/admin/practices/paste", { year: "2026", rows: SHEET, allow_overlap: "1" }, cookie)).text();
    expect(page).toContain("2 件登録しました");
    expect(await count()).toBe(4);
  });

  it("1 枠ずつ追加するときも重なりを警告し、入力した内容を残す", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("平"), "sewanin"));
    const app = testApp();
    await postForm(app, "/admin/practices/paste", { year: "2026", rows: SHEET }, cookie);
    const fields = { date: "2026-12-05", start_time: "13:00", end_time: "14:00", place: "駅前", division: "girls", duty1_family_id: "", duty2_family_id: "", bag: "none", bag_pickup_place: "", bag_pickup_date: "", memo: "" };
    const page = await (await postForm(app, "/admin/practices", fields, cookie)).text();
    expect(page).toContain("登録済みの 12/5(土) 12:00〜14:45 合同の練習と重なっています。");
    expect(page).toContain('value="駅前"');
    expect(page).toContain('name="allow_overlap"');
    expect(await count()).toBe(2);
    const res = await postForm(app, "/admin/practices", { ...fields, allow_overlap: "1" }, cookie);
    expect(res.status).toBe(302);
    expect(await count()).toBe(3);
  });
});

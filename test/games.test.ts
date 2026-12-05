import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Child } from "../src/features/families/repo";
import { isPastDeadline, isTargetChild } from "../src/features/games/logic";
import { createGame, type Game } from "../src/features/games/repo";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const BASE: Omit<Game, "id"> = {
  title: "練習試合",
  date: "2027-01-10",
  meetTime: "08:45",
  endTime: "17:30",
  place: "〇〇市立第一小学校",
  dress: "白ユニフォーム",
  items: "緑ユニフォーム、水筒",
  notes: "引率の方は会場準備をお願いします。\n途中で抜ける方は世話人に声をかけてください。",
  targetDivision: "girls",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-11-22T20:00",
  askCar: true,
  answerBy: "child",
  extraChildIds: [],
};
const BEFORE_DEADLINE = new Date("2026-11-21T03:00:00Z");
const AFTER_DEADLINE = new Date("2026-11-22T11:00:00Z"); // JST 20:00

describe("対象と締め切り", () => {
  it("U10（1〜4 年）の女子の試合の対象を判定する", () => {
    const g = { ...BASE, id: 1, gradeMax: 4 };
    expect(isTargetChild(g, { gender: "girl", graduationYear: 2028 } as Child)).toBe(true);
    expect(isTargetChild(g, { gender: "girl", graduationYear: 2027 } as Child)).toBe(false);
    expect(isTargetChild(g, { gender: "boy", graduationYear: 2028 } as Child)).toBe(false);
  });
  it("全員対象なら男女とも対象、卒団済みは対象外", () => {
    const g = { ...BASE, id: 1, targetDivision: "all" as const };
    expect(isTargetChild(g, { gender: "boy", graduationYear: 2027 } as Child)).toBe(true);
    expect(isTargetChild(g, { gender: "girl", graduationYear: 2026 } as Child)).toBe(true); // 2027-01 時点で卒団年度 2026 は 6 年
    expect(isTargetChild(g, { gender: "girl", graduationYear: 2025 } as Child)).toBe(false);
  });
  it("締め切り 20:00（日本時間）は日本時間の 20:00 に閉じる", () => {
    const g = { ...BASE, id: 1 };
    expect(isPastDeadline(g, new Date("2026-11-22T10:59:00Z"))).toBe(false);
    expect(isPastDeadline(g, new Date("2026-11-22T11:00:00Z"))).toBe(true);
  });
});

async function setup() {
  const gameId = await createGame(env.DB, BASE);
  const taira = await makeFamily("たいら");
  const mori = await makeChild(taira, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const sora = await makeChild(taira, { nameKana: "たいら そら", gender: "boy", graduationYear: 2029 });
  const oono = await makeFamily("おおの");
  const natsu = await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
  const parent = await makeGuardian(taira);
  return { gameId, taira, mori, sora, oono, natsu, parent };
}

const ANSWER = (childId: number, a = "yes") => ({
  [`answer_${childId}`]: a,
  escort: "mother",
  car: "yes",
  seats: "5",
  memo: "8人乗りです",
});

describe("回答", () => {
  it("案内ページに集合時刻・会場・服装・持ち物・注意事項と、対象の子の回答欄が出る", async () => {
    const s = await setup();
    const page = await (await testApp(BEFORE_DEADLINE).request(`/games/${s.gameId}`, { headers: { cookie: await loginCookie(s.parent) } }, env)).text();
    for (const t of ["1/10(日)", "08:45", "〇〇市立第一小学校", "白ユニフォーム", "緑ユニフォーム、水筒", "途中で抜ける方", "11/22(日) 20:00", "たいら もり"]) {
      expect(page).toContain(t);
    }
    expect(page).not.toContain("たいら そら"); // 女子の試合なので男子は出ない
  });

  it("保護者は自分の家庭の対象の子に回答でき、何度でも変えられる", async () => {
    const s = await setup();
    const cookie = await loginCookie(s.parent);
    const app = testApp(BEFORE_DEADLINE);
    const res = await postForm(app, `/games/${s.gameId}/answer`, ANSWER(s.mori), cookie);
    expect(res.status).toBe(302);
    await postForm(app, `/games/${s.gameId}/answer`, { ...ANSWER(s.mori, "no"), escort: "none", car: "no", seats: "0" }, cookie);
    const child = await env.DB.prepare("SELECT answer FROM game_child_answers WHERE child_id = ?").bind(s.mori).first();
    expect(child!.answer).toBe("no");
    const fam = await env.DB.prepare("SELECT escort, car, seats FROM game_family_answers WHERE family_id = ?").bind(s.taira).first();
    expect(fam).toEqual({ escort: "none", car: "no", seats: 0 });
  });

  it("ほかの家庭の子や対象外の子の回答を混ぜて送っても保存されない", async () => {
    const s = await setup();
    await postForm(
      testApp(BEFORE_DEADLINE),
      `/games/${s.gameId}/answer`,
      { ...ANSWER(s.mori), [`answer_${s.natsu}`]: "yes", [`answer_${s.sora}`]: "yes" },
      await loginCookie(s.parent),
    );
    const rows = await env.DB.prepare("SELECT child_id FROM game_child_answers").all<{ child_id: number }>();
    expect(rows.results.map((r) => r.child_id)).toEqual([s.mori]);
  });

  it("締め切り後の保護者の回答は 403 で、案内ページに理由が出る", async () => {
    const s = await setup();
    const cookie = await loginCookie(s.parent);
    const app = testApp(AFTER_DEADLINE);
    const res = await postForm(app, `/games/${s.gameId}/answer`, ANSWER(s.mori), cookie);
    expect(res.status).toBe(403);
    const page = await (await app.request(`/games/${s.gameId}`, { headers: { cookie } }, env)).text();
    expect(page).toContain("締め切りを過ぎました。変更は世話人に LINE で連絡してください");
  });

  it("世話人は締め切り後でも代わりに回答を入れられる", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const res = await postForm(testApp(AFTER_DEADLINE), `/games/${s.gameId}/answer?family_id=${s.oono}`, ANSWER(s.natsu), sewanin);
    expect(res.status).toBe(302);
    const row = await env.DB.prepare("SELECT answer FROM game_child_answers WHERE child_id = ?").bind(s.natsu).first();
    expect(row!.answer).toBe("yes");
  });

  it("保護者は family_id を付けてもほかの家庭の代わりに回答できない", async () => {
    const s = await setup();
    await postForm(testApp(BEFORE_DEADLINE), `/games/${s.gameId}/answer?family_id=${s.oono}`, ANSWER(s.natsu), await loginCookie(s.parent));
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM game_child_answers").first<{ n: number }>())!.n).toBe(0);
  });
});

describe("登録と予定一覧", () => {
  it("世話人が試合を登録できる", async () => {
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const res = await postForm(
      testApp(),
      "/admin/games",
      {
        title: "〇〇区民大会",
        date: "2026-12-19",
        meet_time: "8:30",
        end_time: "",
        place: "〇〇区総合体育館",
        dress: "",
        items: "",
        notes: "",
        target_division: "all",
        grade_min: "1",
        grade_max: "4",
        deadline: "2026-12-12T20:00",
      },
      sewanin,
    );
    expect(res.status).toBe(302);
    const row = await env.DB.prepare("SELECT title, meet_time, grade_max, deadline FROM games").first();
    expect(row).toEqual({ title: "〇〇区民大会", meet_time: "08:30", grade_max: 4, deadline: "2026-12-12T20:00" });
  });

  it("予定一覧に試合が日付順で混ざる", async () => {
    await createGame(env.DB, { ...BASE, date: "2026-12-06", title: "ホーム練習試合" });
    await insertPractices(env.DB, [
      { date: "2026-12-05", startTime: "12:00", endTime: "14:45", place: "みなみ小", division: "all", duty1FamilyId: null, duty2FamilyId: null, bag: "none", bagPickupPlace: "", bagPickupDate: "", memo: "" },
      { date: "2026-12-07", startTime: "16:00", endTime: "18:15", place: "みなみ小", division: "all", duty1FamilyId: null, duty2FamilyId: null, bag: "none", bagPickupPlace: "", bagPickupDate: "", memo: "" },
    ]);
    const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    const page = await (await testApp().request("/schedule?m=2026-12", { headers: { cookie } }, env)).text();
    const i5 = page.indexOf("12/5(土)");
    const i6 = page.indexOf("ホーム練習試合");
    const i7 = page.indexOf("12/7(月)");
    expect(i5).toBeGreaterThan(-1);
    expect(i5).toBeLessThan(i6);
    expect(i6).toBeLessThan(i7);
  });
});

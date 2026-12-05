import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type NewGame } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const GAME: NewGame = {
  title: "練習試合",
  date: "2027-01-10",
  meetTime: "08:45",
  endTime: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "girls",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-12-20T20:00",
  askCar: false,
  answerBy: "child",
  extraChildIds: [],
};

const FORM = {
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
};

async function setup(askCar: boolean) {
  const gameId = await createGame(env.DB, { ...GAME, askCar });
  const f = await makeFamily("たいら");
  const mori = await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const parent = await loginCookie(await makeGuardian(f));
  const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
  return { gameId, f, mori, parent, sewanin };
}

describe("車出しを聞くかどうか", () => {
  it("新しい試合の登録画面では「車出しを聞く」のチェックが外れている", async () => {
    const { sewanin } = await setup(false);
    const page = await (await testApp().request("/admin/games/new", { headers: { cookie: sewanin } }, env)).text();
    expect(page).toMatch(/<input type="checkbox" name="ask_car" value="1"\/>/);
  });

  it("チェックを入れて登録した試合だけ、車出しを聞く", async () => {
    const { sewanin } = await setup(false);
    await postForm(testApp(), "/admin/games", { ...FORM, title: "聞く試合", ask_car: "1" }, sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, title: "聞かない試合" }, sewanin);
    const rows = (await env.DB.prepare("SELECT title, ask_car FROM games WHERE title LIKE '%試合' AND title != '練習試合' ORDER BY title").all()).results;
    expect(rows).toEqual([
      { title: "聞かない試合", ask_car: 0 },
      { title: "聞く試合", ask_car: 1 },
    ]);
  });

  it("直す画面では、今の設定のとおりにチェックが入る", async () => {
    const { gameId, sewanin } = await setup(true);
    const page = await (await testApp().request(`/admin/games/${gameId}/edit`, { headers: { cookie: sewanin } }, env)).text();
    expect(page).toMatch(/<input type="checkbox" name="ask_car" value="1" checked=""\/>/);
  });

  it("聞く試合の回答画面には車出しの欄が出て、聞かない試合には出ない", async () => {
    const ask = await setup(true);
    const askPage = await (await testApp().request(`/games/${ask.gameId}`, { headers: { cookie: ask.parent } }, env)).text();
    expect(askPage).toContain('name="car"');
    expect(askPage).toContain('name="seats"');
    await clearDb();
    const no = await setup(false);
    const noPage = await (await testApp().request(`/games/${no.gameId}`, { headers: { cookie: no.parent } }, env)).text();
    expect(noPage).toContain('name="escort"');
    expect(noPage).not.toContain('name="car"');
    expect(noPage).not.toContain('name="seats"');
  });

  it("聞かない試合の回答は、車出しの欄なしで保存できる", async () => {
    const { gameId, mori, parent } = await setup(false);
    const res = await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${mori}`]: "yes", escort: "mother", memo: "" }, parent);
    expect(res.status).toBe(302);
    const row = await env.DB.prepare("SELECT escort, car, seats FROM game_family_answers").first();
    expect(row).toEqual({ escort: "mother", car: "undecided", seats: 0 });
  });

  it("聞かない試合でも、引率は選ばないと保存できない", async () => {
    const { gameId, mori, parent } = await setup(false);
    const page = await (await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${mori}`]: "yes", memo: "" }, parent)).text();
    expect(page).toContain("引率を選んでください");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM game_family_answers").first<{ n: number }>())!.n).toBe(0);
  });

  it("聞かない試合の回答状況と集計には、車の列と席の過不足が出ない", async () => {
    const { gameId, mori, parent, sewanin } = await setup(false);
    await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${mori}`]: "yes", escort: "mother", memo: "" }, parent);
    const summary = await (await testApp().request(`/admin/games/${gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(summary).toContain("引率");
    expect(summary).not.toContain("車の空き席");
    expect(summary).not.toContain("<th>車</th>");
    const status = await (await testApp().request(`/games/${gameId}`, { headers: { cookie: parent } }, env)).text();
    expect(status).not.toContain("車出し");
    expect(status).not.toContain("<th>車</th>");
  });

  it("聞く試合の集計には、車の列と席の過不足が出る", async () => {
    const { gameId, mori, parent, sewanin } = await setup(true);
    await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${mori}`]: "yes", escort: "mother", car: "yes", seats: "2", memo: "" }, parent);
    const summary = await (await testApp().request(`/admin/games/${gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(summary).toContain('<span class="num">2</span><span class="label">車の空き席</span>');
    expect(summary).toContain("<th>車</th>");
  });

  it("移行より前に登録した試合（ask_car を指定しない行）は、車出しを聞く", async () => {
    await env.DB.prepare(
      "INSERT INTO games (title, date, meet_time, place, target_division, deadline) VALUES ('前からある試合', '2026-12-19', '08:30', 'みなみ小', 'all', '2026-12-12T20:00')",
    ).run();
    expect(await env.DB.prepare("SELECT ask_car FROM games").first()).toEqual({ ask_car: 1 });
  });
});

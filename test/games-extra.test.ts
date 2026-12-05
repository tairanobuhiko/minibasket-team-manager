import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Child } from "../src/features/families/repo";
import { isTargetChild, summarizeGame } from "../src/features/games/logic";
import { createGame, type Game, getGame } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// 2026 年度（2026-12 時点）: 卒団年度 2027 は 5 年、2028 は 4 年
const GAME: Omit<Game, "id"> = {
  title: "練習試合",
  date: "2026-12-13",
  meetTime: "08:45",
  endTime: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "girls",
  gradeMin: 5,
  gradeMax: 6,
  deadline: "2026-12-10T20:00",
  askCar: false,
  answerBy: "child",
  extraChildIds: [],
};

const FORM = {
  title: "練習試合",
  date: "2026-12-13",
  meet_time: "8:45",
  end_time: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  target_division: "girls",
  grade_min: "5",
  grade_max: "6",
  deadline: "2026-12-10T20:00",
};

const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const extras = async () =>
  (await env.DB.prepare("SELECT child_id FROM game_extra_children ORDER BY child_id").all<{ child_id: number }>()).results.map((r) => r.child_id);

async function setup() {
  const sakurai = await makeFamily("桜井");
  const sho = await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2028 }); // 4 年（追加する）
  const oono = await makeFamily("おおの");
  const natsu = await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2028 }); // 4 年（追加しない）
  const taira = await makeFamily("たいら");
  const umi = await makeChild(taira, { nameKana: "たいら うみ", gender: "girl", graduationYear: 2027 }); // 5 年（範囲の中）
  const nakajima = await makeFamily("なかじま");
  const sora = await makeChild(nakajima, { nameKana: "なかじま そら", gender: "boy", graduationYear: 2028 }); // 4 年の男子（追加する）
  const sewanin = await loginCookie(await makeGuardian(taira, "sewanin"));
  return {
    sho,
    natsu,
    umi,
    sora,
    sewanin,
    sakuraiCookie: await loginCookie(await makeGuardian(sakurai)),
    oonoCookie: await loginCookie(await makeGuardian(oono)),
  };
}

describe("対象の判定", () => {
  it("学年の範囲の外でも、個別に追加した子は対象になり、追加していない同じ学年の子は対象にならない", () => {
    const g: Game = { ...GAME, id: 1, extraChildIds: [10] };
    expect(isTargetChild(g, { id: 10, gender: "girl", graduationYear: 2028 })).toBe(true);
    expect(isTargetChild(g, { id: 11, gender: "girl", graduationYear: 2028 })).toBe(false);
    expect(isTargetChild(g, { id: 12, gender: "girl", graduationYear: 2027 })).toBe(true);
  });

  it("区分が女子の試合に男子を追加すると、男子の区分も集計に出る", () => {
    const g: Game = { ...GAME, id: 1, extraChildIds: [20] };
    const children = [
      { id: 10, familyId: 1, nameKana: "a", gender: "girl", graduationYear: 2027, offWeekdays: [], iconVersion: null },
      { id: 20, familyId: 2, nameKana: "b", gender: "boy", graduationYear: 2028, offWeekdays: [], iconVersion: null },
    ] as Child[];
    const families = [
      { id: 1, displayName: "たいら" },
      { id: 2, displayName: "なかじま" },
    ];
    const s = summarizeGame(g, families as never, children, [], []);
    expect(s.map((d) => [d.division, d.targetCount])).toEqual([
      ["boys", 1],
      ["girls", 1],
    ]);
  });
});

describe("試合の登録と直す画面", () => {
  it("開閉できる欄に、在籍中の子どもを学年ごとにチェックボックスで並べる（はじめは閉じている）", async () => {
    const s = await setup();
    const page = await get("/admin/games/new", s.sewanin);
    expect(page).toContain("<details><summary>追加で対象にする子ども（ユニフォームメンバーなど）</summary>");
    expect(page).toMatch(/<div class="extra-grade"><div class="label">4年<\/div>/);
    expect(page).toContain(`<input type="checkbox" name="extra_child_ids" value="${s.sho}"/>`);
    expect(page).toContain(`<input type="checkbox" name="extra_child_ids" value="${s.sora}"/>`);
  });

  it("登録すると、範囲の外の子だけを追加として保存する（範囲の中の子は保存しない）", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/admin/games", { ...FORM, extra_child_ids: [String(s.sho), String(s.umi), String(s.sora)] }, s.sewanin);
    expect(res.status).toBe(302);
    expect(await extras()).toEqual([s.sho, s.sora].sort((a, b) => a - b));
  });

  it("直す画面では、追加した子にチェックが付き、欄が開いている。外して保存すると追加から消える", async () => {
    const s = await setup();
    const id = await createGame(env.DB, { ...GAME, extraChildIds: [s.sho, s.sora] });
    const page = await get(`/admin/games/${id}/edit`, s.sewanin);
    expect(page).toContain("<details open=\"\"><summary>追加で対象にする子ども（ユニフォームメンバーなど）（2人）</summary>");
    expect(page).toContain(`<input type="checkbox" name="extra_child_ids" value="${s.sho}" checked=""/>`);
    await postForm(testApp(), `/admin/games/${id}`, { ...FORM, extra_child_ids: String(s.sho) }, s.sewanin);
    expect(await extras()).toEqual([s.sho]);
  });
});

describe("追加した子の家庭", () => {
  it("ホームに「回答してください」が出て、追加していない同じ学年の家庭には出ない", async () => {
    const s = await setup();
    await createGame(env.DB, { ...GAME, extraChildIds: [s.sho] });
    expect(await get("/", s.sakuraiCookie)).toContain("回答してください");
    expect(await get("/", s.oonoCookie)).not.toContain("回答してください");
  });

  it("案内ページで回答でき、追加していない家庭は回答できない", async () => {
    const s = await setup();
    const id = await createGame(env.DB, { ...GAME, extraChildIds: [s.sho] });
    const ok = await postForm(testApp(), `/games/${id}/answer`, { [`answer_${s.sho}`]: "yes", escort: "mother" }, s.sakuraiCookie);
    expect(ok.status).toBe(302);
    const ng = await postForm(testApp(), `/games/${id}/answer`, { [`answer_${s.natsu}`]: "yes", escort: "mother" }, s.oonoCookie);
    expect(await ng.text()).toContain("この試合の対象の子どもがいません。");
  });

  it("集計で、追加した子も対象の人数に数え、男子を追加した試合は男子の欄も出し、催促文の未回答に入る", async () => {
    const s = await setup();
    const id = await createGame(env.DB, { ...GAME, extraChildIds: [s.sho, s.sora] });
    const page = await get(`/admin/games/${id}/summary`, s.sewanin);
    expect(page).toContain("<h2>女子</h2><p class=\"muted\">対象 2人のうち 0人が回答</p>");
    expect(page).toContain("<h2>男子</h2><p class=\"muted\">対象 1人のうち 0人が回答</p>");
    const reminder = page.slice(page.indexOf("<textarea"), page.indexOf("</textarea>"));
    expect(reminder).toContain("桜井");
    expect(reminder).toContain("なかじま");
    expect(reminder).not.toContain("おおの");
  });
});

describe("対象の表示", () => {
  it("案内ページの対象の下に、追加した子を学年ごとに 1 行ずつ名前で出す", async () => {
    const s = await setup();
    const id = await createGame(env.DB, { ...GAME, extraChildIds: [s.sho, s.sora] });
    const page = await get(`/games/${id}`, s.sakuraiCookie);
    expect(page).toContain("<dt>追加</dt><dd><div>4年 さくらい ショー、なかじま そら</div></dd>");
  });

  it("予定の一覧では、追加した人数のチップだけを出す", async () => {
    const s = await setup();
    await createGame(env.DB, { ...GAME, extraChildIds: [s.sho, s.sora] });
    const page = await get("/schedule?m=2026-12", s.sakuraiCookie);
    expect(page).toContain('<span class="chip">追加 2人</span>');
    expect(page).not.toContain("さくらい ショー、");
  });
});

describe("データの片付け", () => {
  it("子どもを消すとその子の追加の記録が消え、試合を消すと追加の記録が全部消える", async () => {
    const s = await setup();
    const id = await createGame(env.DB, { ...GAME, extraChildIds: [s.sho, s.sora] });
    await env.DB.prepare("DELETE FROM children WHERE id = ?").bind(s.sora).run();
    expect(await extras()).toEqual([s.sho]);
    expect((await getGame(env.DB, id))!.extraChildIds).toEqual([s.sho]);
    await env.DB.prepare("DELETE FROM games WHERE id = ?").bind(id).run();
    expect(await extras()).toEqual([]);
  });
});

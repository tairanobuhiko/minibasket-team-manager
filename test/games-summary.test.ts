import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Child, Family } from "../src/features/families/repo";
import { buildReminderText, summarizeGame } from "../src/features/games/logic";
import { createGame, type FamilyAnswer, type Game } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const game: Game = {
  id: 3,
  title: "練習試合",
  date: "2027-01-10",
  meetTime: "08:45",
  endTime: "",
  place: "第一小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "girls",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-11-22T20:00",
  askCar: true,
  answerBy: "child",
  extraChildIds: [],
};
const fams: Family[] = [
  { id: 1, displayName: "A", kind: "member", mainContactId: null },
  { id: 2, displayName: "B", kind: "member", mainContactId: null },
  { id: 3, displayName: "C", kind: "member", mainContactId: null },
];
const girl = (id: number, familyId: number, graduationYear = 2028): Child => ({
  id,
  familyId,
  nameKana: `こ${id}`,
  gender: "girl",
  graduationYear,
  offWeekdays: [],
  iconVersion: null,
});
const boy = (id: number, familyId: number): Child => ({ ...girl(id, familyId), gender: "boy" });
const fa = (familyId: number, over: Partial<FamilyAnswer> = {}): FamilyAnswer => ({
  familyId,
  escort: "none",
  car: "no",
  seats: 0,
  memo: "",
  answer: null,
  ...over,
});

describe("summarizeGame", () => {
  it("○△×・未回答・引率・空き席を数える", () => {
    const [s] = summarizeGame(
      game,
      fams,
      [girl(10, 1), girl(11, 2), girl(12, 3)],
      [
        { childId: 10, answer: "yes" },
        { childId: 11, answer: "yes" },
      ],
      [fa(1, { escort: "mother", car: "yes", seats: 5 }), fa(2)],
    );
    expect(s).toMatchObject({
      division: "girls",
      targetCount: 3,
      answeredCount: 2,
      yes: 2,
      maybe: 0,
      no: 0,
      unanswered: 1,
      escorts: 1,
      escortsUndecided: 0,
      seats: 5,
      seatsNeeded: 1,
      seatShortage: 0,
      unansweredFamilies: ["C"],
    });
  });

  it("空き席が足りないと不足数を出す", () => {
    const [s] = summarizeGame(
      game,
      fams,
      [girl(10, 1), girl(11, 2)],
      [
        { childId: 10, answer: "yes" },
        { childId: 11, answer: "yes" },
      ],
      [fa(1, { escort: "both" }), fa(2, { escort: "undecided", car: "undecided" })],
    );
    expect(s).toMatchObject({ seats: 0, seatsNeeded: 2, seatShortage: 2, escorts: 2, escortsUndecided: 1 });
  });

  it("全員対象の試合は男子と女子に分け、男女のきょうだいの家庭は両方に入る", () => {
    const all = { ...game, targetDivision: "all" as const };
    const result = summarizeGame(
      all,
      fams,
      [girl(10, 1), boy(11, 1), boy(12, 2)],
      [
        { childId: 10, answer: "yes" },
        { childId: 11, answer: "no" },
      ],
      [fa(1, { escort: "father", car: "yes", seats: 3 })],
    );
    expect(result.map((r) => r.division)).toEqual(["boys", "girls"]);
    const [boys, girls] = result;
    expect(boys).toMatchObject({ targetCount: 2, no: 1, unanswered: 1, escorts: 1, seats: 3, unansweredFamilies: ["B"] });
    expect(girls).toMatchObject({ targetCount: 1, yes: 1, escorts: 1, seats: 3, unansweredFamilies: [] });
  });

  it("卒団済みの子は対象にも未回答にも入らない", () => {
    const [s] = summarizeGame(game, fams, [girl(10, 1), girl(11, 2, 2025)], [], []);
    expect(s.targetCount).toBe(1);
    expect(s.unansweredFamilies).toEqual(["A"]);
  });

  it("家庭ごとの行に子どもの回答と引率・車が入る", () => {
    const [s] = summarizeGame(game, fams, [girl(10, 1)], [{ childId: 10, answer: "maybe" }], [fa(1, { memo: "午後から" })]);
    expect(s.rows).toEqual([
      { familyId: 1, familyName: "A", children: [{ nameKana: "こ10", answer: "maybe" }], family: fa(1, { memo: "午後から" }) },
    ]);
  });
});

describe("buildReminderText", () => {
  it("設計書どおりの催促文を作る", () => {
    expect(
      buildReminderText({
        title: "練習試合",
        date: "2027-01-10",
        deadline: "2026-11-22T20:00",
        familyNames: ["たいら", "おおの"],
        url: "https://minibasket.example/games/3",
      }),
    ).toBe(
      "【1/10(日) 練習試合】出欠の回答がまだのご家庭があります。\n締め切りは 11/22(日) 20:00 です。こちらから回答をお願いします。\n（未回答）たいらさん、おおのさん\nhttps://minibasket.example/games/3",
    );
  });
});

describe("集計画面", () => {
  const BEFORE = new Date("2026-11-21T03:00:00Z");

  async function setup() {
    const gameId = await createGame(env.DB, { ...game });
    const taira = await makeFamily("たいら");
    const mori = await makeChild(taira, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const oono = await makeFamily("おおの");
    await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
    return { gameId, taira, mori, oono };
  }

  it("同じ家庭の 2 人目の保護者が回答し直しても子どもは 1 回だけ数え、後の回答が残る", async () => {
    const s = await setup();
    const app = testApp(BEFORE);
    const mom = await loginCookie(await makeGuardian(s.taira));
    const dad = await loginCookie(await makeGuardian(s.taira));
    await postForm(app, `/games/${s.gameId}/answer`, { [`answer_${s.mori}`]: "yes", escort: "mother", car: "no", seats: "0", memo: "" }, mom);
    await postForm(app, `/games/${s.gameId}/answer`, { [`answer_${s.mori}`]: "maybe", escort: "father", car: "no", seats: "0", memo: "" }, dad);
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const page = await (await app.request(`/admin/games/${s.gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(page).toContain("対象 2人のうち 1人が回答");
    expect(page).toContain('<span class="num">0</span><span class="label">○</span></div><div class="stat"><span class="num">1</span><span class="label">△</span></div><div class="stat"><span class="num">0</span><span class="label">×</span></div><div class="stat"><span class="num">1</span><span class="label">未回答</span>');
    expect(page).toContain('<span class="num">1</span><span class="label">引率</span>');
  });

  it("集計画面は世話人だけが開け、催促文が入っている", async () => {
    const s = await setup();
    const app = testApp(BEFORE);
    const parent = await loginCookie(await makeGuardian(s.taira));
    expect((await app.request(`/admin/games/${s.gameId}/summary`, { headers: { cookie: parent } }, env)).status).toBe(403);
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const page = await (await app.request(`/admin/games/${s.gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(page).toContain("（未回答）おおのさん、たいらさん");
    expect(page).toContain(`https://minibasket.example/games/${s.gameId}`);
    expect(page).toContain("催促文をコピー");
  });
});

describe("回答状況の公開ときょうだいの注記", () => {
  const BEFORE = new Date("2026-11-21T03:00:00Z");

  it("保護者も案内ページで、ほかの家庭を含む回答状況を見られる（催促文は出ない）", async () => {
    const gameId = await createGame(env.DB, { ...game });
    const taira = await makeFamily("たいら");
    const mori = await makeChild(taira, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const oono = await makeFamily("おおの");
    const natsu = await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
    const app = testApp(BEFORE);
    await postForm(app, `/games/${gameId}/answer`, { [`answer_${natsu}`]: "yes", escort: "mother", car: "yes", seats: "3", memo: "" }, await loginCookie(await makeGuardian(oono)));
    const page = await (await app.request(`/games/${gameId}`, { headers: { cookie: await loginCookie(await makeGuardian(taira)) } }, env)).text();
    expect(page).toContain("回答状況");
    expect(page).toContain("対象 2人のうち 1人が回答");
    expect(page).toContain('<span class="nw">おおの</span> <span class="nw">なつ</span></span><span class="chip">○</span>');
    expect(page).toContain('<span class="nw">たいら</span> <span class="nw">もり</span></span><span class="chip alert">未回答</span>');
    expect(page).not.toContain("催促文をコピー");
    expect(mori).toBeGreaterThan(0);
  });

  it("回答のチップは、○ は緑、△ は黄色、× はグレー、未回答は赤系にする", async () => {
    const gameId = await createGame(env.DB, { ...game });
    const sakurai = await makeFamily("桜井");
    const sho = await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2028 });
    const umi = await makeChild(sakurai, { nameKana: "さくらい うみ", gender: "girl", graduationYear: 2027 });
    const oono = await makeFamily("おおの");
    const natsu = await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
    const app = testApp(BEFORE);
    await postForm(app, `/games/${gameId}/answer`, { [`answer_${sho}`]: "no", [`answer_${umi}`]: "maybe", escort: "none", car: "no" }, await loginCookie(await makeGuardian(sakurai)));
    await postForm(app, `/games/${gameId}/answer`, { [`answer_${natsu}`]: "yes", escort: "mother", car: "no" }, await loginCookie(await makeGuardian(oono)));
    const page = await (await app.request(`/games/${gameId}`, { headers: { cookie: await loginCookie(await makeGuardian(sakurai)) } }, env)).text();
    expect(page).toContain('<span class="nw">ショー</span></span><span class="chip gray">×</span>');
    expect(page).toContain('<span class="nw">うみ</span></span><span class="chip maybe">△</span>');
    expect(page).toContain('<span class="nw">なつ</span></span><span class="chip">○</span>');
    // 黄色は色の変数で、ライトとダークの両方に定義する（文字の読みやすさ: ライト 6.0、ダーク 8.3）
    expect(page).toContain(".chip.maybe { background: var(--maybe-pale); color: var(--maybe); }");
    expect(page).toContain("--maybe: #7a5600; --maybe-pale: #fff3c4;");
    expect(page.split("--maybe: #f2cc5c; --maybe-pale: #3a3115;").length - 1).toBe(2);
  });

  it("男女のきょうだいがいる家庭は、両方の区分に数えていると注記する", async () => {
    const gameId = await createGame(env.DB, { ...game, targetDivision: "all" });
    const taira = await makeFamily("たいら");
    await makeChild(taira, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    await makeChild(taira, { nameKana: "たいら そら", gender: "boy", graduationYear: 2029 });
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const page = await (await testApp(BEFORE).request(`/admin/games/${gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(page).toContain('<span class="chip gray">男女両方</span>');
    expect(page).toContain("「男女両方」の印がある家庭は、男子と女子の両方に");
  });

  it("スマホ幅で、名前や「未回答」の途中で折り返さない（苗字、名前、回答のあいだでだけ折り返す）", async () => {
    const gameId = await createGame(env.DB, { ...game, targetDivision: "all" });
    const sakurai = await makeFamily("桜井");
    await makeChild(sakurai, { nameKana: "さくらい こうたろう", gender: "girl", graduationYear: 2028 });
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    const page = await (await testApp(BEFORE).request(`/admin/games/${gameId}/summary`, { headers: { cookie: sewanin } }, env)).text();
    expect(page).toContain(
      '<div class="answer-row"><span class="answer-name"><span class="nw">さくらい</span> <span class="nw">こうたろう</span></span><span class="chip alert">未回答</span></div>',
    );
    expect(page).toContain(".nw { white-space: nowrap; }");
    // 名前は左、チップは欄の右端にそろえる（名前の長さでチップの位置がずれないように）
    expect(page).toContain(".answer-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }");
    expect(page).toContain(".answer-row .chip { flex: none; }");
    // チップを右端に置いても、長い名前の子がいる表がスマホ幅からはみ出さないよう、欄の左右の余白を詰める
    expect(page).toContain("table.answers th, table.answers td { padding: 8px 4px; }");
    // 家庭の名前と、表の見出し（引率、メモなど）も途中で折り返さない
    expect(page).toContain('<a href="/games/' + gameId + '?family_id=' + sakurai + '" class="proxy-link nw">桜井</a>');
    expect(page).toContain('<table class="answers">');
    expect(page).toContain("table.answers th { white-space: nowrap; }");
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game } from "../src/features/games/repo";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const PRACTICE: NewPractice = {
  date: "2026-12-05",
  startTime: "12:00",
  endTime: "14:45",
  place: "みなみ小",
  division: "all",
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
};

const GAME: Omit<Game, "id"> = {
  title: "練習試合",
  date: "2026-12-13",
  meetTime: "08:45",
  endTime: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "all",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-12-10T20:00",
  askCar: false,
  answerBy: "child",
  extraChildIds: [],
};

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const ids = async (table: string) =>
  (await env.DB.prepare(`SELECT id FROM ${table} ORDER BY date, id`).all<{ id: number }>()).results.map((r) => r.id);

async function setup() {
  const f = await makeFamily("桜井");
  const child = await makeChild(f, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  const sewanin = await loginCookie(await makeGuardian(f, "sewanin"));
  const parent = await loginCookie(await makeGuardian(await makeFamily("おおの")));
  await insertPractices(env.DB, [
    { ...PRACTICE, date: "2026-12-05" },
    { ...PRACTICE, date: "2026-12-06" },
    { ...PRACTICE, date: "2026-12-07" },
  ]);
  const [p1, p2] = await ids("practices");
  await env.DB.prepare("INSERT INTO absences (practice_id, child_id, kind, created_at) VALUES (?, ?, 'absent', 'x')").bind(p1, child).run();
  await env.DB.prepare("INSERT INTO duty_changes (practice_id, from_name, to_name, changed_by_name, changed_at) VALUES (?, 'a', 'b', 'c', 'x')")
    .bind(p2)
    .run();
  await createGame(env.DB, { ...GAME, title: "練習試合 A" });
  await createGame(env.DB, { ...GAME, title: "練習試合 B", date: "2026-12-20" });
  await createGame(env.DB, { ...GAME, title: "練習試合 C", date: "2026-12-27" });
  const [g1] = await ids("games");
  await env.DB.prepare("INSERT INTO game_child_answers (game_id, child_id, answer, updated_at) VALUES (?, ?, 'yes', 'x')").bind(g1, child).run();
  await env.DB.prepare("INSERT INTO game_family_answers (game_id, family_id, escort, car, updated_at) VALUES (?, ?, 'mother', 'no', 'x')")
    .bind(g1, f)
    .run();
  return { sewanin, parent };
}

describe("練習をまとめて削除する", () => {
  it("練習の一覧の各枠に選ぶ欄があり、一覧の下に「選んだ予定を削除する」ボタンがある", async () => {
    const { sewanin } = await setup();
    const page = await (await get("/admin/practices?m=2026-12", sewanin)).text();
    expect(page).toContain('<form method="post" action="/admin/practices/bulk-delete#bulk-error">');
    for (const id of await ids("practices")) {
      expect(page).toContain(`<input type="checkbox" name="ids" value="${id}" aria-label=`);
    }
    expect(page).toContain('<input type="hidden" name="m" value="2026-12"/>');
    expect(page).toContain("選んだ予定を削除する");
  });

  it("選んで押すと、まだ消さずに確認の画面を出し、一緒に消える欠席の連絡と交代の記録の件数を出す", async () => {
    const { sewanin } = await setup();
    const [p1, p2] = await ids("practices");
    const res = await postForm(testApp(), "/admin/practices/bulk-delete", { ids: [String(p1), String(p2)], m: "2026-12" }, sewanin);
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(page).toContain("2 件の練習を削除します");
    expect(page).toContain("12/5(土)");
    expect(page).toContain("12/6(日)");
    expect(page).not.toContain("12/7(月)");
    expect(page).toContain("欠席の連絡 1 件");
    expect(page).toContain("当番の交代の記録 1 件");
    expect(page).toContain('<form method="post" action="/admin/practices/bulk-delete/confirm">');
    expect(page).toContain('<a href="/admin/practices?m=2026-12" class="button back">');
    expect(await count("practices")).toBe(3);
  });

  it("確認の画面の各枠に、その枠の欠席の連絡と交代の記録の件数を印で出す（記録がない枠には出さない）", async () => {
    const { sewanin } = await setup();
    const [p1, p2, p3] = await ids("practices");
    const res = await postForm(testApp(), "/admin/practices/bulk-delete", { ids: [String(p1), String(p2), String(p3)], m: "2026-12" }, sewanin);
    const page = await res.text();
    const cards = page.split('<div class="card">').slice(1);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toContain("12/5(土)");
    expect(cards[0]).toContain('<span class="chip alert">欠席の連絡 1 件</span>');
    expect(cards[0]).not.toContain("当番の交代の記録");
    expect(cards[1]).toContain("12/6(日)");
    expect(cards[1]).toContain('<span class="chip alert">当番の交代の記録 1 件</span>');
    expect(cards[1]).not.toContain("欠席の連絡");
    expect(cards[2]).toContain("12/7(月)");
    expect(cards[2]).not.toContain("chip alert");
  });

  it("印のチップは、要注意の赤系の色にする", async () => {
    const page = await (await get("/login", "")).text();
    expect(page).toContain(".chip.alert { background: var(--warn-pale); color: var(--warn); }");
  });

  it("確認の画面で「削除する」を押すと、選んだ練習だけを消し、欠席の連絡と交代の記録も消える", async () => {
    const { sewanin } = await setup();
    const [p1, p2, p3] = await ids("practices");
    const res = await postForm(testApp(), "/admin/practices/bulk-delete/confirm", { ids: [String(p1), String(p2)], m: "2026-12" }, sewanin);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/admin/practices?m=2026-12");
    expect(await ids("practices")).toEqual([p3]);
    expect(await count("absences")).toBe(0);
    expect(await count("duty_changes")).toBe(0);
  });

  it("1 件も選ばずに押すと、エラーの文を出して何も消さない", async () => {
    const { sewanin } = await setup();
    const res = await postForm(testApp(), "/admin/practices/bulk-delete", { m: "2026-12" }, sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('<p class="error" id="bulk-error">削除する予定を選んでください。</p>');
    expect(await count("practices")).toBe(3);
  });
});

describe("試合をまとめて削除する", () => {
  it("試合の一覧の各試合に選ぶ欄があり、一覧の下に「選んだ予定を削除する」ボタンがある", async () => {
    const { sewanin } = await setup();
    const page = await (await get("/admin/games", sewanin)).text();
    expect(page).toContain('<form method="post" action="/admin/games/bulk-delete#bulk-error">');
    for (const id of await ids("games")) {
      expect(page).toContain(`<input type="checkbox" name="ids" value="${id}" aria-label=`);
    }
    expect(page).toContain("選んだ予定を削除する");
  });

  it("確認の画面の各試合に、その試合の回答の件数を印で出す（回答がない試合には出さない）", async () => {
    const { sewanin } = await setup();
    const [g1, g2] = await ids("games");
    const res = await postForm(testApp(), "/admin/games/bulk-delete", { ids: [String(g1), String(g2)] }, sewanin);
    const cards = (await res.text()).split('<div class="card">').slice(1);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain("練習試合 A");
    expect(cards[0]).toContain('<span class="chip alert">子どもの出欠の回答 1 件</span>');
    expect(cards[0]).toContain('<span class="chip alert">家庭の回答 1 件</span>');
    expect(cards[1]).toContain("練習試合 B");
    expect(cards[1]).not.toContain("chip alert");
  });

  it("選んで押すと、まだ消さずに確認の画面を出し、一緒に消える出欠の回答の件数を出す", async () => {
    const { sewanin } = await setup();
    const [g1, g2] = await ids("games");
    const res = await postForm(testApp(), "/admin/games/bulk-delete", { ids: [String(g1), String(g2)] }, sewanin);
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(page).toContain("2 件の試合を削除します");
    expect(page).toContain("練習試合 A");
    expect(page).toContain("練習試合 B");
    expect(page).not.toContain("練習試合 C");
    expect(page).toContain("子どもの出欠の回答 1 件");
    expect(page).toContain("家庭の回答（引率、車、メモ）1 件");
    expect(page).toContain('<form method="post" action="/admin/games/bulk-delete/confirm">');
    expect(await count("games")).toBe(3);
  });

  it("確認の画面で「削除する」を押すと、選んだ試合と回答を消す", async () => {
    const { sewanin } = await setup();
    const [g1, g2, g3] = await ids("games");
    const res = await postForm(testApp(), "/admin/games/bulk-delete/confirm", { ids: [String(g1), String(g2)] }, sewanin);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/admin/games");
    expect(await ids("games")).toEqual([g3]);
    expect(await count("game_child_answers")).toBe(0);
    expect(await count("game_family_answers")).toBe(0);
  });

  it("1 件も選ばずに押すと、エラーの文を出して何も消さない", async () => {
    const { sewanin } = await setup();
    const res = await postForm(testApp(), "/admin/games/bulk-delete", {}, sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('<p class="error" id="bulk-error">削除する予定を選んでください。</p>');
    expect(await count("games")).toBe(3);
  });
});

describe("保護者はまとめて削除できない", () => {
  it("確認の画面も削除も、保護者は使えない", async () => {
    const { parent } = await setup();
    const [p1] = await ids("practices");
    const [g1] = await ids("games");
    for (const [path, id] of [
      ["/admin/practices/bulk-delete", p1],
      ["/admin/practices/bulk-delete/confirm", p1],
      ["/admin/games/bulk-delete", g1],
      ["/admin/games/bulk-delete/confirm", g1],
    ] as const) {
      const res = await postForm(testApp(), path, { ids: String(id), m: "2026-12" }, parent);
      expect(res.status, path).toBe(403);
    }
    expect(await count("practices")).toBe(3);
    expect(await count("games")).toBe(3);
  });
});

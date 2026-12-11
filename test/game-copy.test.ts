import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game, saveAnswers } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// 大会の 1 回戦。勝ったら次の試合の出欠を聞くために複製する
const FIRST: Omit<Game, "id"> = {
  title: "冬季大会",
  date: "2026-12-12",
  meetTime: "08:45",
  endTime: "15:00",
  place: "みなみ小",
  dress: "ユニフォーム（白）",
  items: "水筒、タオル",
  notes: "保護者の応援は 2 名まで",
  targetDivision: "girls",
  gradeMin: 3,
  gradeMax: 6,
  deadline: "2026-12-10T20:00",
  askCar: true,
  answerBy: "child",
  extraChildIds: [],
};

async function sewaninCookie() {
  return loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
}

async function get(path: string, cookie: string) {
  return testApp().request(path, { headers: { cookie } }, env);
}

describe("試合の複製のボタン", () => {
  it("世話人には、試合の案内の画面の「編集」の横と、試合を直す画面に出す", async () => {
    const id = await createGame(env.DB, FIRST);
    const cookie = await sewaninCookie();
    const link = `<a href="/admin/games/${id}/copy" class="button secondary small">この試合を複製する</a>`;
    expect(await (await get(`/games/${id}`, cookie)).text()).toContain(link);
    expect(await (await get(`/admin/games/${id}/edit`, cookie)).text()).toContain(`href="/admin/games/${id}/copy"`);
  });

  it("保護者と、試合の管理を使えない係（当番表係）には出さず、複製の画面も開けない", async () => {
    const id = await createGame(env.DB, FIRST);
    const parent = await loginCookie(await makeGuardian(await makeFamily("おおの")));
    const roster = await makeGuardian(await makeFamily("桜井"));
    await env.DB.prepare("UPDATE guardians SET job = 'roster' WHERE id = ?").bind(roster).run();
    for (const cookie of [parent, await loginCookie(roster)]) {
      expect(await (await get(`/games/${id}`, cookie)).text()).not.toContain(`/admin/games/${id}/copy`);
      expect((await get(`/admin/games/${id}/copy`, cookie)).status).not.toBe(200);
    }
  });
});

describe("試合を複製する画面", () => {
  it("元の試合の内容が入った「試合を登録する」の画面を開く。日付と回答の締め切りは空にする", async () => {
    const id = await createGame(env.DB, FIRST);
    const res = await get(`/admin/games/${id}/copy`, await sewaninCookie());
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>試合を登録する</h1>");
    // 保存すると新しい試合になる（元の試合を上書きしない）。消すボタンも出さない
    expect(html).toContain('action="/admin/games#game-error"');
    expect(html).not.toContain(`action="/admin/games/${id}`);
    expect(html).toContain('name="title" value="冬季大会"');
    expect(html).toContain('name="place" value="みなみ小"');
    expect(html).toContain('name="meet_time" value="08:45"');
    expect(html).toContain('name="end_time" value="15:00"');
    expect(html).toContain("ユニフォーム（白）</textarea>");
    expect(html).toContain("水筒、タオル</textarea>");
    expect(html).toContain("保護者の応援は 2 名まで</textarea>");
    expect(html).toContain('<option value="girls" selected="">');
    expect(html).toContain('<option value="3" selected="">');
    expect(html).toContain('name="ask_car" value="1" checked=""');
    expect(html).toContain('<input type="date" name="date" value="" required=""');
    expect(html).toContain('<input type="datetime-local" name="deadline" value="" required=""');
    expect(html).toContain("「冬季大会」（12/12(土)）の内容を写しました。日付と回答の締め切りを入れて、保存してください。回答は写していません。");
  });

  it("個別に加えた子（ユニフォームメンバーなど）も写す", async () => {
    const sakurai = await makeFamily("桜井");
    const sora = await makeChild(sakurai, { nameKana: "さくらい そら", gender: "girl", graduationYear: 2031 });
    const id = await createGame(env.DB, { ...FIRST, extraChildIds: [sora] });
    const html = await (await get(`/admin/games/${id}/copy`, await sewaninCookie())).text();
    expect(html).toContain(`name="extra_child_ids" value="${sora}" checked=""`);
  });

  it("家庭ごとに聞く募集も、回答のしかたを写す。元に回答が付いていても、回答のしかたは選び直せる", async () => {
    const id = await createGame(env.DB, { ...FIRST, answerBy: "family", askCar: false, gradeMin: 1, gradeMax: 6 });
    const nakajima = await makeFamily("緑");
    await env.DB.prepare("INSERT INTO game_family_answers (game_id, family_id, escort, car, seats, memo, answer, updated_at) VALUES (?, ?, 'none', 'no', 0, '', 'yes', 'x')")
      .bind(id, nakajima)
      .run();
    const html = await (await get(`/admin/games/${id}/copy`, await sewaninCookie())).text();
    expect(html).toContain('name="answer_by" value="family" checked=""');
    expect(html).not.toContain("回答のしかたは変えられません");
  });

  it("ない試合は開けない", async () => {
    expect((await get("/admin/games/999/copy", await sewaninCookie())).status).toBe(404);
  });
});

describe("複製して保存する", () => {
  it("新しい試合ができ、回答は 1 件も付いていない。元の試合と、その回答は変わらない", async () => {
    const sakurai = await makeFamily("桜井");
    const umi = await makeChild(sakurai, { nameKana: "さくらい うみ", gender: "girl", graduationYear: 2028 });
    const id = await createGame(env.DB, FIRST);
    await saveAnswers(env.DB, id, sakurai, [{ childId: umi, answer: "yes" }], { escort: "mother", car: "yes", seats: 2, memo: "" }, NOW);
    const cookie = await sewaninCookie();
    const res = await postForm(
      testApp(),
      "/admin/games",
      {
        answer_by: "child",
        title: "冬季大会",
        date: "2026-12-13",
        meet_time: "08:45",
        end_time: "15:00",
        place: "みなみ小",
        dress: "ユニフォーム（白）",
        items: "水筒、タオル",
        notes: "保護者の応援は 2 名まで",
        target_division: "girls",
        grade_min: "3",
        grade_max: "6",
        deadline: "2026-12-12T20:00",
        ask_car: "1",
      },
      cookie,
    );
    expect(res.status).toBe(302);
    const games = await env.DB.prepare("SELECT id, date FROM games ORDER BY id").all<{ id: number; date: string }>();
    expect(games.results.map((g) => g.date)).toEqual(["2026-12-12", "2026-12-13"]);
    const count = (gameId: number) => env.DB.prepare("SELECT COUNT(*) AS n FROM game_child_answers WHERE game_id = ?").bind(gameId).first<{ n: number }>();
    expect((await count(id))!.n).toBe(1);
    expect((await count(games.results[1].id))!.n).toBe(0);
  });
});

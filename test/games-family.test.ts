import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { gamesNeedingAnswer } from "../src/features/games/needs";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// お手伝いの募集（家庭ごとに可否を聞く）。時間帯は注意事項に書くので、集合時刻は空
const HELP = {
  answer_by: "family",
  title: "イベントのお手伝い",
  date: "2026-12-19",
  meet_time: "",
  end_time: "",
  place: "〇〇区総合体育館",
  dress: "",
  items: "",
  notes: "可能な時間をメモに書いてください。①8:00〜12:00 ②12:00〜16:00",
  target_division: "girls",
  deadline: "2026-12-12T20:00",
};
const CHILD_GAME = { ...HELP, answer_by: "child", title: "練習試合", meet_time: "8:30", grade_min: "1", grade_max: "6" };
const NOW = new Date("2026-12-01T03:00:00Z");

async function setup() {
  const sewaninFamily = await makeFamily("たいら");
  const sakurai = await makeFamily("桜井"); // 女子がいる
  const nakajima = await makeFamily("中島"); // 女子がいる
  const higashino = await makeFamily("東野"); // 男子だけ
  await makeChild(sakurai, { nameKana: "さくらい はな", gender: "girl", graduationYear: 2028 });
  await makeChild(nakajima, { nameKana: "なかじま そら", gender: "girl", graduationYear: 2029 });
  await makeChild(higashino, { nameKana: "ひがしの たろう", gender: "boy", graduationYear: 2028 });
  return {
    sakurai,
    nakajima,
    higashino,
    sewanin: await loginCookie(await makeGuardian(sewaninFamily, "sewanin")),
    sakuraiParent: await loginCookie(await makeGuardian(sakurai)),
    nakajimaParent: await loginCookie(await makeGuardian(nakajima)),
    higashinoParent: await loginCookie(await makeGuardian(higashino)),
  };
}

const app = () => testApp(NOW);
const get = async (path: string, cookie: string) => (await app().request(path, { headers: { cookie } }, env)).text();
const lastGameId = async () => (await env.DB.prepare("SELECT MAX(id) AS id FROM games").first<{ id: number }>())!.id;
async function makeHelp(s: Awaited<ReturnType<typeof setup>>) {
  await postForm(app(), "/admin/games", HELP, s.sewanin);
  return lastGameId();
}

describe("登録の画面", () => {
  it("回答のしかたを選べる（はじめは子どもごと）。家庭ごとのときは名前の欄の見出しを「名前」に切り替える", async () => {
    const s = await setup();
    const page = await get("/admin/games/new", s.sewanin);
    expect(page).toContain("回答のしかた");
    expect(page).toContain('<input type="radio" name="answer_by" value="child" checked=""/>子どもごとに出欠を聞く（試合）');
    expect(page).toContain('<input type="radio" name="answer_by" value="family"/>家庭ごとに可否を聞く（お手伝いなど）');
    expect(page).toContain('data-label-child="試合の名前" data-label-family="名前"');
  });

  it("家庭ごとのときは、学年、個別に加える子ども、車出しを聞くかの欄を隠す", async () => {
    const s = await setup();
    await postForm(app(), "/admin/games", HELP, s.sewanin);
    const page = await get(`/admin/games/${await lastGameId()}/edit`, s.sewanin);
    expect(page.match(/data-child-only="" hidden=""/g)?.length).toBe(3);
  });

  it("家庭ごとなら、集合時刻が空でも保存できる。学年は全学年、個別の子どもと車出しはなしで保存する", async () => {
    const s = await setup();
    const res = await postForm(app(), "/admin/games", { ...HELP, grade_min: "3", grade_max: "4", ask_car: "1" }, s.sewanin);
    expect(res.status).toBe(302);
    const row = await env.DB.prepare("SELECT answer_by, meet_time, grade_min, grade_max, ask_car FROM games").first();
    expect(row).toEqual({ answer_by: "family", meet_time: "", grade_min: 1, grade_max: 6, ask_car: 0 });
  });

  it("家庭ごとで集合時刻が空のときは、締め切りを試合の日の終わりまでにする", async () => {
    const s = await setup();
    const late = await postForm(app(), "/admin/games", { ...HELP, deadline: "2026-12-20T00:00" }, s.sewanin);
    expect(late.status).toBe(400);
    expect(await late.text()).toContain("回答の締め切りは、試合の日までにしてください。");
    const ok = await postForm(app(), "/admin/games", { ...HELP, deadline: "2026-12-19T23:59" }, s.sewanin);
    expect(ok.status).toBe(302);
  });

  it("子どもごとの試合は、今までどおり集合時刻が要る", async () => {
    const s = await setup();
    const res = await postForm(app(), "/admin/games", { ...CHILD_GAME, meet_time: "" }, s.sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("集合時刻を入れてください");
  });

  it("回答が付いたら、回答のしかたは変えられない（画面では選べず、送っても元のまま）", async () => {
    const s = await setup();
    const id = await makeHelp(s);
    await postForm(app(), `/games/${id}/answer`, { answer: "yes", memo: "" }, s.sakuraiParent);
    const page = await get(`/admin/games/${id}/edit`, s.sewanin);
    expect(page).not.toContain('name="answer_by" value="child"');
    expect(page).toContain('<input type="hidden" name="answer_by" value="family"/>');
    expect(page).toContain("回答が付いたので、回答のしかたは変えられません。");
    await postForm(app(), `/admin/games/${id}`, { ...HELP, answer_by: "child", meet_time: "8:30" }, s.sewanin);
    expect((await env.DB.prepare("SELECT answer_by FROM games").first<{ answer_by: string }>())!.answer_by).toBe("family");
  });
});

describe("保護者の回答", () => {
  it("対象の家庭には、家庭の名前で ○△× とメモを聞く（子どもの名前、引率、車出しは聞かない）", async () => {
    const s = await setup();
    const page = await get(`/games/${await makeHelp(s)}`, s.sakuraiParent);
    expect(page).toContain("<h2>可否の回答</h2>");
    expect(page).toContain("<strong>桜井</strong>");
    expect(page).toContain('<input type="radio" name="answer" value="yes" required=""/>');
    expect(page).toContain('name="memo"');
    expect(page).not.toContain('name="escort"');
    expect(page).not.toContain("さくらい はな");
  });

  it("対象の区分の部員がいない家庭には、対象でないことを出す", async () => {
    const s = await setup();
    const page = await get(`/games/${await makeHelp(s)}`, s.higashinoParent);
    expect(page).toContain("あなたの家庭は、この募集の対象ではありません。");
    expect(page).not.toContain('name="answer"');
  });

  it("回答すると、家庭の ○△× とメモを保存する。○△× を選ばないとエラー", async () => {
    const s = await setup();
    const id = await makeHelp(s);
    const ng = await postForm(app(), `/games/${id}/answer`, { memo: "①" }, s.sakuraiParent);
    expect(ng.status).toBe(400);
    expect(await ng.text()).toContain("○△× を選んでください。");
    const ok = await postForm(app(), `/games/${id}/answer`, { answer: "maybe", memo: "①と②ができます" }, s.sakuraiParent);
    expect(ok.status).toBe(302);
    const row = await env.DB.prepare("SELECT family_id, answer, memo FROM game_family_answers").first();
    expect(row).toEqual({ family_id: s.sakurai, answer: "maybe", memo: "①と②ができます" });
  });

  it("回答が必要なものに、家庭として未回答のお手伝いも入り、回答すると外れる", async () => {
    const s = await setup();
    const id = await makeHelp(s);
    expect((await gamesNeedingAnswer(env.DB, s.sakurai, NOW)).map((g) => g.id)).toEqual([id]);
    expect(await gamesNeedingAnswer(env.DB, s.higashino, NOW)).toEqual([]);
    await postForm(app(), `/games/${id}/answer`, { answer: "no", memo: "" }, s.sakuraiParent);
    expect(await gamesNeedingAnswer(env.DB, s.sakurai, NOW)).toEqual([]);
  });
});

describe("集計", () => {
  it("家庭の数で ○△× と未回答を数え、家庭ごとの回答とメモを並べる", async () => {
    const s = await setup();
    const id = await makeHelp(s);
    await postForm(app(), `/games/${id}/answer`, { answer: "yes", memo: "①ができます" }, s.sakuraiParent);
    const page = await get(`/admin/games/${id}/summary`, s.sewanin);
    expect(page).toContain("対象 2家庭のうち 1家庭が回答");
    expect(page).toMatch(/<span class="num">1<\/span><span class="label">○<\/span>/);
    expect(page).toMatch(/<span class="num">1<\/span><span class="label">未回答<\/span>/);
    expect(page).toContain("①ができます");
    expect(page).not.toContain("東野");
    expect(page).not.toContain("<th>引率</th>");
  });

  it("催促文は、可否の回答がまだの家庭の名前で作る", async () => {
    const s = await setup();
    const id = await makeHelp(s);
    await postForm(app(), `/games/${id}/answer`, { answer: "yes", memo: "" }, s.sakuraiParent);
    const page = await get(`/admin/games/${id}/summary`, s.sewanin);
    expect(page).toContain("可否の回答がまだのご家庭があります。");
    expect(page).toContain("（未回答）中島さん");
  });
});

describe("一覧での見せ方", () => {
  it("予定タブでは、試合と同じ並びにオレンジの帯と「お手伝い」のチップで出し、集合時刻が空なら集合を出さない", async () => {
    const s = await setup();
    await makeHelp(s);
    const page = await get("/schedule?m=2026-12", s.sakuraiParent);
    expect(page).toContain('<div class="card help">');
    expect(page).toContain('<span class="chip kind help">お手伝い</span>');
    expect(page).not.toMatch(/<span class="label">集合<\/span><span><\/span>/);
  });

  it("ホームの「回答してください」とお知らせの「回答が必要な試合」でも、試合は青の帯と「試合」、お手伝いはオレンジの帯と「お手伝い」にそろえる", async () => {
    const s = await setup();
    await makeHelp(s);
    await postForm(app(), "/admin/games", CHILD_GAME, s.sewanin);
    for (const path of ["/", "/notices"]) {
      const page = await get(path, s.sakuraiParent);
      expect(page).toMatch(/<div class="card[^"]* help">\s*<strong>イベントのお手伝い<\/strong>/);
      expect(page).toMatch(/<div class="card[^"]* game">\s*<strong>練習試合<\/strong>/);
      expect(page).toContain('<span class="chip kind help">お手伝い</span>');
      expect(page).toContain('<span class="chip kind game">試合</span>');
    }
  });

  it("お手伝いの色は、ライトとダークの両方で決めてある", async () => {
    const s = await setup();
    const page = await get("/schedule?m=2026-12", s.sakuraiParent);
    expect(page.match(/--help: #[0-9a-f]{6};/g)?.length).toBe(3);
    expect(page).toMatch(/\.card\.help \{[^}]*var\(--help\)/);
    expect(page).toMatch(/\.chip\.kind\.help \{[^}]*background: var\(--help\)/);
  });
});

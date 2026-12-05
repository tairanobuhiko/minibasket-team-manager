import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup } from "../src/cron/cleanup";
import { createGame, type Game } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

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
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const navOf = (page: string) => page.slice(page.indexOf('<nav class="tabs"'), page.indexOf("</nav>"));
const hasDot = (page: string) => /<a href="\/notices">(?:(?!<\/a>)[\s\S])*<span class="badge" aria-label="未読 \d+ 件">/.test(navOf(page));

async function addNotice(fields: { title: string; body?: string; pinned?: boolean; lineNote?: boolean; at?: string }) {
  const at = fields.at ?? "2026-11-26T00:00:00.000Z";
  const r = await env.DB.prepare(
    "INSERT INTO notices (title, body, pinned, line_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
  )
    .bind(fields.title, fields.body ?? "", fields.pinned ? 1 : 0, fields.lineNote ? 1 : 0, at, at)
    .first<{ id: number }>();
  return r!.id;
}

async function setup() {
  const sakurai = await makeFamily("桜井");
  const child = await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  const mother = await makeGuardian(sakurai);
  const father = await makeGuardian(sakurai);
  const oono = await makeFamily("おおの");
  await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
  const oonoParent = await makeGuardian(oono);
  const taira = await makeFamily("たいら");
  const sewaninId = await makeGuardian(taira, "sewanin");
  return {
    sakurai,
    child,
    mother: await loginCookie(mother),
    father: await loginCookie(father),
    oono: await loginCookie(oonoParent),
    sewanin: await loginCookie(sewaninId),
  };
}

describe("下のタブ", () => {
  it("ホームの右に「お知らせ」のタブがあり、世話人は 6 つのタブになる", async () => {
    const s = await setup();
    const hrefs = (page: string) => [...navOf(page).matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs(await text("/", s.sewanin))).toEqual(["/", "/notices", "/schedule", "/videos", "/family", "/admin"]);
    expect(hrefs(await text("/", s.mother))).toEqual(["/", "/notices", "/schedule", "/videos", "/family"]);
    expect(navOf(await text("/", s.mother))).toContain("お知らせ");
  });

  it("未読のお知らせも回答が必要な試合もなければ、赤い点を付けない", async () => {
    const s = await setup();
    expect(hasDot(await text("/", s.mother))).toBe(false);
  });

  it("未読のお知らせがあると赤い点を付け、開いた人の画面でだけ消える（同じ家庭のほかの人には残る）", async () => {
    const s = await setup();
    const id = await addNotice({ title: "体育館の使い方" });
    expect(hasDot(await text("/", s.mother))).toBe(true);
    await get(`/notices/${id}`, s.mother);
    expect(hasDot(await text("/", s.mother))).toBe(false);
    expect(hasDot(await text("/", s.father))).toBe(true);
  });

  it("回答が必要な試合があると赤い点を付け、回答すると消える", async () => {
    const s = await setup();
    const gameId = await createGame(env.DB, GAME);
    expect(hasDot(await text("/", s.mother))).toBe(true);
    await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${s.child}`]: "yes", escort: "mother" }, s.mother);
    expect(hasDot(await text("/", s.mother))).toBe(false);
  });
});

describe("お知らせ画面", () => {
  it("自分の家庭の未回答の試合を、締め切りの赤い文字つきで出す", async () => {
    const s = await setup();
    const gameId = await createGame(env.DB, GAME);
    const page = mainOf(await text("/notices", s.mother));
    expect(page).toContain("<h2>回答が必要な試合</h2>");
    expect(page).toContain(`<a href="/games/${gameId}" class="card-link">`);
    expect(page).toContain('<div class="deadline">締め切り 12/10(木) 20:00</div>');
    expect(await text("/login", "")).toContain(".deadline { color: var(--warn); font-weight: 700; }");
  });

  it("回答した試合と、締め切りを過ぎた試合は出さない", async () => {
    const s = await setup();
    const gameId = await createGame(env.DB, GAME);
    await createGame(env.DB, { ...GAME, title: "締め切った試合", deadline: "2026-11-26T20:00" });
    await postForm(testApp(), `/games/${gameId}/answer`, { [`answer_${s.child}`]: "yes", escort: "mother" }, s.mother);
    const page = mainOf(await text("/notices", s.mother));
    expect(page).toContain("回答が必要な試合はありません。");
    expect(page).not.toContain("締め切った試合");
  });

  it("常設のお知らせを上に、ほかは新しい順に並べ、未読と常設と LINE のノートの印を出す", async () => {
    const s = await setup();
    const old = await addNotice({ title: "古いお知らせ", at: "2026-11-01T00:00:00.000Z" });
    const pinned = await addNotice({ title: "常設のお知らせ", pinned: true, at: "2026-10-01T00:00:00.000Z" });
    const fresh = await addNotice({ title: "新しいお知らせ", lineNote: true, at: "2026-11-20T00:00:00.000Z" });
    await get(`/notices/${old}`, s.mother);
    const page = mainOf(await text("/notices", s.mother));
    const order = [pinned, fresh, old].map((id) => page.indexOf(`<a href="/notices/${id}" class="list-row">`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const row = (id: number) => page.slice(page.indexOf(`<a href="/notices/${id}"`), page.indexOf("</a>", page.indexOf(`<a href="/notices/${id}"`)));
    expect(row(pinned)).toContain('<span class="chip">常設</span>');
    expect(row(fresh)).toContain('<span class="chip gray">LINE のノートに詳細あり</span>');
    expect(row(fresh)).toContain('<span class="dot" aria-label="未読"></span>');
    expect(row(old)).not.toContain('class="dot"');
  });

  it("お知らせを開くと本文と LINE のノートの案内が出て、既読になる", async () => {
    const s = await setup();
    const id = await addNotice({ title: "体育館の使い方", body: "上履きを持ってきてください。\n2 階は使えません。", lineNote: true });
    const page = mainOf(await text(`/notices/${id}`, s.mother));
    expect(page).toContain("<h1>体育館の使い方</h1>");
    // 改行だけの本文は、マークダウンにしても今までどおり改行で出る
    expect(page).toContain('<div class="md"><p>上履きを持ってきてください。<br>2 階は使えません。</p>');
    expect(page).toContain('<p class="notice">LINE のノートにも詳しく書いています。</p>');
    expect(page).toContain('<a href="/notices" class="button back">');
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM notice_reads").first<{ n: number }>())!.n).toBe(1);
  });

  it("お知らせがないときは、ないことを伝える", async () => {
    const s = await setup();
    expect(mainOf(await text("/notices", s.mother))).toContain("お知らせはまだありません。");
  });
});

describe("お知らせの投稿と編集", () => {
  it("お知らせの画面から投稿でき、投稿すると本文の画面に移る", async () => {
    const s = await setup();
    expect(mainOf(await text("/notices", s.sewanin))).toContain('<a class="button" href="/notices/new">');
    const res = await postForm(testApp(), "/notices", { title: "体育館の使い方", body: "本文", pinned: "1", line_note: "1" }, s.sewanin);
    expect(res.status).toBe(302);
    const id = (await env.DB.prepare("SELECT id FROM notices").first<{ id: number }>())!.id;
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    const row = await env.DB.prepare("SELECT title, body, pinned, line_note, draft, published_at, created_at, updated_at FROM notices").first();
    expect(row).toEqual({
      title: "体育館の使い方",
      body: "本文",
      pinned: 1,
      line_note: 1,
      draft: 0,
      published_at: NOW.toISOString(),
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
  });

  it("タイトルがないと投稿できない", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/notices", { title: " ", body: "本文" }, s.sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("タイトルを入れてください。");
  });

  it("直すと既読の記録が消え（全員が未読に戻る）、更新日時が変わる。削除もできる", async () => {
    const s = await setup();
    const id = await addNotice({ title: "体育館の使い方" });
    await get(`/notices/${id}`, s.mother);
    const edit = mainOf(await text(`/notices/${id}/edit`, s.sewanin));
    expect(edit).toContain('value="体育館の使い方"');
    await postForm(testApp(), `/notices/${id}`, { title: "体育館の使い方（直し）", body: "" }, s.sewanin);
    const row = await env.DB.prepare("SELECT title, updated_at FROM notices").first<{ title: string; updated_at: string }>();
    expect(row).toEqual({ title: "体育館の使い方（直し）", updated_at: NOW.toISOString() });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM notice_reads").first<{ n: number }>())!.n).toBe(0);
    const del = await postForm(testApp(), `/notices/${id}/delete`, {}, s.sewanin);
    expect(del.headers.get("location")).toBe("/notices");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM notices").first<{ n: number }>())!.n).toBe(0);
  });

  it("保護者は、投稿した家庭の記録がないお知らせを直せない", async () => {
    const s = await setup();
    const id = await addNotice({ title: "体育館の使い方" });
    expect((await get(`/notices/${id}/edit`, s.mother)).status).toBe(403);
    expect((await postForm(testApp(), `/notices/${id}`, { title: "x" }, s.mother)).status).toBe(403);
  });
});

describe("家庭単位の既読状況", () => {
  it("家庭のだれか 1 人が開けば既読とし、既読の家庭の数と、世話人には未読の家庭の名前を出す", async () => {
    const s = await setup();
    const id = await addNotice({ title: "体育館の使い方" });
    await get(`/notices/${id}`, s.father);
    // LINE アカウントがつながっている家庭（桜井、おおの、たいら）のうち、桜井と、開いた世話人のたいらが既読
    const page = mainOf(await text(`/notices/${id}`, s.sewanin));
    expect(page).toContain("既読 2 / 3 家庭");
    const unread = page.slice(page.indexOf("<h2>未読の家庭</h2>"), page.indexOf("<h2>既読の家庭</h2>"));
    expect(unread).toContain("おおの");
    expect(unread).not.toContain("桜井");
    expect(unread).not.toContain("たいら");
  });
});

describe("自動で消す", () => {
  it("最後に直してから 365 日たったお知らせを消し、常設のお知らせと 365 日たっていないものは残す", async () => {
    const s = await setup();
    const now = new Date("2026-11-27T03:00:00.000Z");
    const old = await addNotice({ title: "古い", at: "2025-11-26T03:00:00.000Z" });
    await addNotice({ title: "まだ新しい", at: "2025-11-28T03:00:00.000Z" });
    await addNotice({ title: "常設", pinned: true, at: "2024-01-01T00:00:00.000Z" });
    await get(`/notices/${old}`, s.mother);
    const result = await cleanup(env.DB, now);
    expect(result).toMatchObject({ notices: 1 });
    const left = await env.DB.prepare("SELECT title FROM notices ORDER BY title").all<{ title: string }>();
    expect(left.results.map((r) => r.title).sort()).toEqual(["まだ新しい", "常設"].sort());
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM notice_reads").first<{ n: number }>())!.n).toBe(0);
  });
});

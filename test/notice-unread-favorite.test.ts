import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0010_notice_favorites.sql?raw";
import { cleanup } from "../src/cron/cleanup";
import { removeGuardian } from "../src/features/families/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie = "") => testApp().request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const navOf = (page: string) => page.slice(page.indexOf('<nav class="tabs"'), page.indexOf("</nav>"));
const hasTabDot = (page: string) => /<a href="\/notices">(?:(?!<\/a>)[\s\S])*<span class="badge" aria-label="未読 \d+ 件">/.test(navOf(page));
const rowOf = (page: string, id: number) => {
  const start = page.indexOf(`<a href="/notices/${id}" class="list-row">`);
  return start < 0 ? "" : page.slice(start, page.indexOf("</a>", start));
};
/** 一覧の「お気に入り」の見出しから「お知らせ」の見出しまで */
const favoritesOf = (page: string) => {
  const start = page.indexOf("<h2>お気に入り</h2>");
  return start < 0 ? "" : page.slice(start, page.indexOf("<h2>お知らせ</h2>"));
};
const othersOf = (page: string) => page.slice(page.indexOf("<h2>お知らせ</h2>"));
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;

async function addNotice(title: string, opts: { pinned?: boolean; at?: string } = {}) {
  const at = opts.at ?? "2026-11-26T00:00:00.000Z";
  const r = await env.DB.prepare("INSERT INTO notices (title, body, pinned, line_note, created_at, updated_at) VALUES (?, '', ?, 0, ?, ?) RETURNING id")
    .bind(title, opts.pinned ? 1 : 0, at, at)
    .first<{ id: number }>();
  return r!.id;
}

/** 桜井（母と父）、おおの、世話人のたいら */
async function setup() {
  const sakurai = await makeFamily("桜井");
  const motherId = await makeGuardian(sakurai);
  const fatherId = await makeGuardian(sakurai);
  await makeGuardian(await makeFamily("おおの"));
  return {
    motherId,
    mother: await loginCookie(motherId),
    father: await loginCookie(fatherId),
    sewanin: await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin")),
  };
}

const UNREAD_FORM = (id: number) => `<form method="post" action="/notices/${id}/unread"><button type="submit" class="secondary">未読に戻す</button></form>`;
const FAVORITE_FORM = (id: number) => `<form method="post" action="/notices/${id}/favorite"><button type="submit" class="secondary">お気に入りにする</button></form>`;
const UNFAVORITE_FORM = (id: number) =>
  `<form method="post" action="/notices/${id}/favorite/delete"><button type="submit" class="secondary">お気に入りから外す</button></form>`;

describe("未読に戻す", () => {
  it("お知らせの本文の画面に「未読に戻す」のボタンがある", async () => {
    const s = await setup();
    const id = await addNotice("体育館の使い方");
    expect(mainOf(await text(`/notices/${id}`, s.mother))).toContain(UNREAD_FORM(id));
  });

  it("押すとお知らせの一覧に戻り、一覧の赤い丸と下のタブの赤い点がまた付く", async () => {
    const s = await setup();
    const id = await addNotice("体育館の使い方");
    await get(`/notices/${id}`, s.mother);
    expect(rowOf(await text("/notices", s.mother), id)).not.toContain('class="dot"');
    const res = await postForm(testApp(), `/notices/${id}/unread`, {}, s.mother);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/notices");
    const page = await text("/notices", s.mother);
    expect(rowOf(page, id)).toContain('<span class="dot" aria-label="未読"></span>');
    expect(hasTabDot(page)).toBe(true);
  });

  it("同じ家庭のほかの人の既読はそのまま残る", async () => {
    const s = await setup();
    const id = await addNotice("体育館の使い方");
    await get(`/notices/${id}`, s.mother);
    await get(`/notices/${id}`, s.father);
    await postForm(testApp(), `/notices/${id}/unread`, {}, s.mother);
    expect(rowOf(await text("/notices", s.father), id)).not.toContain('class="dot"');
  });

  // 既読状況は本文の画面に出るので、開いた世話人の家庭（たいら）も既読に数える
  it("既読状況からも外れ、家庭の全員が未読なら未読の家庭に戻る", async () => {
    const s = await setup();
    const id = await addNotice("体育館の使い方");
    await get(`/notices/${id}`, s.mother);
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain("既読 2 / 3 家庭");
    await postForm(testApp(), `/notices/${id}/unread`, {}, s.mother);
    const unread = mainOf(await text(`/notices/${id}`, s.sewanin));
    expect(unread).toContain("既読 1 / 3 家庭");
    expect(unread.slice(unread.indexOf("<h2>未読の家庭</h2>"), unread.indexOf("<h2>既読の家庭</h2>"))).toContain("桜井");
  });

  it("家庭のほかの人が開いていれば、既読状況では既読のまま", async () => {
    const s = await setup();
    const id = await addNotice("体育館の使い方");
    await get(`/notices/${id}`, s.mother);
    await get(`/notices/${id}`, s.father);
    await postForm(testApp(), `/notices/${id}/unread`, {}, s.mother);
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain("既読 2 / 3 家庭");
  });
});

describe("お気に入り", () => {
  it("本文の画面に「お気に入りにする」があり、押すと本文の画面に戻って「お気に入りから外す」に変わる", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    expect(mainOf(await text(`/notices/${id}`, s.mother))).toContain(FAVORITE_FORM(id));
    const res = await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    const page = mainOf(await text(`/notices/${id}`, s.mother));
    expect(page).toContain(UNFAVORITE_FORM(id));
    expect(page).not.toContain(FAVORITE_FORM(id));
  });

  it("2 回押しても 1 つだけ記録する", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    expect(await count("SELECT COUNT(*) AS n FROM notice_favorites")).toBe(1);
  });

  it("お気に入りは一覧の上の「お気に入り」にまとめ、下の一覧からは外す（未読の丸と常設の印はそのまま）", async () => {
    const s = await setup();
    const plan = await addNotice("年間の予定", { pinned: true, at: "2026-10-01T00:00:00.000Z" });
    const gym = await addNotice("体育館の使い方", { at: "2026-11-20T00:00:00.000Z" });
    const other = await addNotice("集金のお知らせ");
    await postForm(testApp(), `/notices/${plan}/favorite`, {}, s.mother);
    await postForm(testApp(), `/notices/${gym}/favorite`, {}, s.mother);
    await postForm(testApp(), `/notices/${gym}/unread`, {}, s.mother);
    const page = mainOf(await text("/notices", s.mother));
    expect(page.indexOf("<h2>お気に入り</h2>")).toBeLessThan(page.indexOf("<h2>お知らせ</h2>"));
    const favs = favoritesOf(page);
    // 並び順は下の一覧と同じ（常設を上に、ほかは新しい順）
    expect(favs.indexOf(`/notices/${plan}"`)).toBeLessThan(favs.indexOf(`/notices/${gym}"`));
    expect(favs.indexOf(`/notices/${plan}"`)).toBeGreaterThan(0);
    expect(rowOf(favs, plan)).toContain('<span class="chip">常設</span>');
    expect(rowOf(favs, gym)).toContain('<span class="dot" aria-label="未読"></span>');
    expect(favs).not.toContain(`/notices/${other}"`);
    const others = othersOf(page);
    expect(others).toContain(`/notices/${other}"`);
    expect(others).not.toContain(`/notices/${plan}"`);
    expect(others).not.toContain(`/notices/${gym}"`);
  });

  it("お気に入りの下に、お気に入りでも 1 年たつと消えることを書く", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    expect(favoritesOf(mainOf(await text("/notices", s.mother)))).toContain(
      '<p class="muted">お気に入りでも、常設でないお知らせは、最後に直してから 1 年たつと消えます。</p>',
    );
  });

  it("お気に入りがないときは「お気に入り」の見出しを出さない", async () => {
    const s = await setup();
    await addNotice("年間の予定");
    expect(mainOf(await text("/notices", s.mother))).not.toContain("お気に入り</h2>");
  });

  it("お気に入りは人ごとで、同じ家庭のほかの人の画面には出ない", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    expect(mainOf(await text("/notices", s.father))).not.toContain("<h2>お気に入り</h2>");
    expect(mainOf(await text(`/notices/${id}`, s.father))).toContain(FAVORITE_FORM(id));
  });

  it("外すと、一覧の「お気に入り」から下の一覧に戻る", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    const res = await postForm(testApp(), `/notices/${id}/favorite/delete`, {}, s.mother);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    const page = mainOf(await text("/notices", s.mother));
    expect(page).not.toContain("<h2>お気に入り</h2>");
    expect(othersOf(page)).toContain(`/notices/${id}"`);
  });
});

describe("ボタンの守り", () => {
  it("ないお知らせには 404 を返し、何も記録しない", async () => {
    const s = await setup();
    for (const path of ["/notices/999/unread", "/notices/999/favorite", "/notices/999/favorite/delete"]) {
      expect((await postForm(testApp(), path, {}, s.mother)).status, path).toBe(404);
    }
    expect(await count("SELECT COUNT(*) AS n FROM notice_favorites")).toBe(0);
  });

  it("ログインしていないとログイン画面に戻す", async () => {
    await setup();
    const id = await addNotice("年間の予定");
    for (const path of [`/notices/${id}/unread`, `/notices/${id}/favorite`, `/notices/${id}/favorite/delete`]) {
      const res = await postForm(testApp(), path, {});
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe("/login");
    }
  });
});

describe("お気に入りの記録が消えるとき", () => {
  it("移行: お知らせと保護者の組を記録する表を作る", () => {
    expect(migrationSql).toContain("CREATE TABLE notice_favorites");
    expect(migrationSql).toContain("REFERENCES notices(id) ON DELETE CASCADE");
    expect(migrationSql).toContain("REFERENCES guardians(id) ON DELETE CASCADE");
  });

  it("お知らせを消すと、お気に入りの記録も消える", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    await postForm(testApp(), `/notices/${id}/delete`, {}, s.sewanin);
    expect(await count("SELECT COUNT(*) AS n FROM notice_favorites")).toBe(0);
  });

  it("お気に入りでも、常設でないお知らせは 1 年たつと毎日の掃除で消える", async () => {
    const s = await setup();
    const id = await addNotice("去年の予定", { at: "2025-11-01T00:00:00.000Z" });
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    await cleanup(env.DB, NOW);
    expect(await count("SELECT COUNT(*) AS n FROM notices")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM notice_favorites")).toBe(0);
  });

  it("保護者を外すと、その人のお気に入りの記録も消える", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    await removeGuardian(env.DB, s.motherId);
    expect(await count("SELECT COUNT(*) AS n FROM notice_favorites")).toBe(0);
  });
});

describe("星の印でお気に入りを付け外しする", () => {
  /** 一覧の行の、リンクのあとに置いた星のフォーム */
  const starOfRow = (page: string, id: number) => {
    const start = page.indexOf(`<a href="/notices/${id}" class="list-row">`);
    const end = page.indexOf("</div>", start);
    return page.slice(page.indexOf("</a>", start), end);
  };
  const STAR_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.8l2.8 5.8 6.4.8-4.7 4.4 1.2 6.3L12 17l-5.7 3.1 1.2-6.3-4.7-4.4 6.4-.8z"></path></svg>';
  const starButton = (on: boolean) =>
    `<button type="submit" class="star" aria-pressed="${on}" aria-label="${on ? "お気に入りから外す" : "お気に入りにする"}">${STAR_SVG}</button>`;

  it("一覧のどの行にも右上に星があり、お気に入りなら塗った星（押すと外す）、ほかは枠だけの星（押すと付ける）", async () => {
    const s = await setup();
    const fav = await addNotice("年間の予定");
    const other = await addNotice("集金のお知らせ");
    await postForm(testApp(), `/notices/${fav}/favorite`, {}, s.mother);
    const page = mainOf(await text("/notices", s.mother));
    expect(starOfRow(page, fav)).toContain(
      `<form method="post" action="/notices/${fav}/favorite/delete" class="star-form"><input type="hidden" name="back" value="list"/>${starButton(true)}</form>`,
    );
    expect(starOfRow(page, other)).toContain(
      `<form method="post" action="/notices/${other}/favorite" class="star-form"><input type="hidden" name="back" value="list"/>${starButton(false)}</form>`,
    );
  });

  it("星のフォームは、行のリンクの中に入れない（リンクの中のボタンは押し分けられないため）", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    expect(rowOf(mainOf(await text("/notices", s.mother)), id)).not.toContain("<form");
  });

  it("一覧の星を押すと一覧に戻り、未読のお知らせは未読のまま", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    const on = await postForm(testApp(), `/notices/${id}/favorite`, { back: "list" }, s.mother);
    expect(on.headers.get("location")).toBe("/notices");
    expect(rowOf(favoritesOf(mainOf(await text("/notices", s.mother))), id)).toContain('<span class="dot" aria-label="未読"></span>');
    const off = await postForm(testApp(), `/notices/${id}/favorite/delete`, { back: "list" }, s.mother);
    expect(off.headers.get("location")).toBe("/notices");
    expect(mainOf(await text("/notices", s.mother))).not.toContain("<h2>お気に入り</h2>");
  });

  it("戻り先は一覧か本文の画面だけで、ほかの値は本文の画面に戻す", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    const res = await postForm(testApp(), `/notices/${id}/favorite`, { back: "https://example.com" }, s.mother);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
  });

  it("本文の画面のタイトルの右に星があり、押すと本文の画面に戻る", async () => {
    const s = await setup();
    const id = await addNotice("年間の予定");
    const before = mainOf(await text(`/notices/${id}`, s.mother));
    expect(before).toContain(
      `<div class="title-row"><h1>年間の予定</h1><form method="post" action="/notices/${id}/favorite" class="star-form">${starButton(false)}</form></div>`,
    );
    await postForm(testApp(), `/notices/${id}/favorite`, {}, s.mother);
    const after = mainOf(await text(`/notices/${id}`, s.mother));
    expect(after).toContain(`<form method="post" action="/notices/${id}/favorite/delete" class="star-form">${starButton(true)}</form></div>`);
  });

  it("星の色は色の変数で、ライトとダークの両方に定義する。お気に入りでない星は枠だけ", async () => {
    const s = await setup();
    const page = await text("/notices", s.mother);
    expect(page.match(/--star: #[0-9a-f]{6};/g)?.length).toBe(3);
    expect(page).toMatch(/button\.star\[aria-pressed="true"\] svg \{[^}]*fill: var\(--star\);[^}]*stroke: var\(--star\);/);
    expect(page).toMatch(/button\.star svg \{[^}]*fill: none;[^}]*stroke: var\(--sub\);/);
  });
});

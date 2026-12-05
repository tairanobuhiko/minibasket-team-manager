import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0011_notices_draft.sql?raw";
import { cleanup } from "../src/cron/cleanup";
import { saveNoticeImage } from "../src/features/notices/images";
import { clearDb, loginCookie, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const navOf = (page: string) => page.slice(page.indexOf('<nav class="tabs"'), page.indexOf("</nav>"));
const hasTabDot = (page: string) => /<a href="\/notices">(?:(?!<\/a>)[\s\S])*<span class="badge" aria-label="未読 \d+ 件">/.test(navOf(page));
const rowOf = (page: string, id: number) => {
  const start = page.indexOf(`<a href="/notices/${id}" class="list-row">`);
  return start < 0 ? "" : page.slice(start, page.indexOf("</a>", start));
};
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;

/** 桜井（母と父）、おおの、世話人のたいら */
async function setup() {
  const sakurai = await makeFamily("桜井");
  await makeGuardian(await makeFamily("おおの"));
  return {
    mother: await loginCookie(await makeGuardian(sakurai)),
    father: await loginCookie(await makeGuardian(sakurai)),
    sewanin: await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin")),
  };
}

const post = (path: string, fields: Record<string, string>, cookie: string) => postForm(testApp(), path, fields, cookie);

const postAt = (iso: string, path: string, fields: Record<string, string>, cookie: string) => postForm(testApp(new Date(iso)), path, fields, cookie);

describe("下書きで保存する", () => {
  it("新しいお知らせの入力画面に「投稿する」と「下書きで保存」がある", async () => {
    const s = await setup();
    const page = mainOf(await text("/notices/new", s.sewanin));
    expect(page).toContain('<button type="submit" name="action" value="publish">投稿する</button>');
    expect(page).toContain('<button type="submit" name="action" value="draft" class="secondary">下書きで保存</button>');
  });

  it("下書きで保存すると、お知らせの画面の「下書きと予約中」に「下書き」の印つきで出し、本文の画面に既読状況は出さない", async () => {
    const s = await setup();
    const res = await post("/notices", { title: "冬休みの練習", body: "書きかけ", action: "draft" }, s.sewanin);
    const id = await noticeId("冬休みの練習");
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    expect(rowOf(mainOf(await text("/notices", s.sewanin)), id)).toContain('<span class="chip maybe">下書き</span>');
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).not.toContain("既読状況");
  });

  it("「下書きと予約中」の欄は、常設のお知らせよりも上に出す", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish", pinned: "1" }, s.sewanin);
    await post("/notices", { title: "冬休みの練習", body: "", action: "draft" }, s.sewanin);
    const page = mainOf(await text("/notices", s.sewanin));
    expect(page.indexOf("<h2>下書きと予約中</h2>")).toBeLessThan(page.indexOf("冬休みの練習"));
    expect(page.indexOf("冬休みの練習")).toBeLessThan(page.indexOf("集金のお知らせ"));
  });

  it("下書きは保護者に出さない（一覧、タブの赤い点、URL を直接開いたとき、未読とお気に入りのボタン）", async () => {
    const s = await setup();
    await post("/notices", { title: "冬休みの練習", body: "書きかけ", action: "draft" }, s.sewanin);
    const id = await noticeId("冬休みの練習");
    const page = await text("/notices", s.mother);
    expect(mainOf(page)).not.toContain("冬休みの練習");
    expect(mainOf(page)).toContain("お知らせはまだありません。");
    expect(hasTabDot(page)).toBe(false);
    expect((await get(`/notices/${id}`, s.mother)).status).toBe(404);
    for (const path of [`/notices/${id}/unread`, `/notices/${id}/favorite`]) {
      expect((await post(path, {}, s.mother)).status, path).toBe(404);
    }
    expect(await count("SELECT COUNT(*) AS n FROM notice_reads")).toBe(0);
  });

  it("世話人は下書きを本文の画面で確かめられ、開いても既読にならない", async () => {
    const s = await setup();
    await post("/notices", { title: "冬休みの練習", body: "書きかけ", action: "draft" }, s.sewanin);
    const page = mainOf(await text(`/notices/${await noticeId("冬休みの練習")}`, s.sewanin));
    expect(page).toContain("<h1>冬休みの練習</h1>");
    expect(page).toContain('<p class="notice">下書きです。保護者にはまだ出ていません。</p>');
    expect(page).not.toContain("未読に戻す");
    expect(page).not.toContain('class="star-form"');
    expect(await count("SELECT COUNT(*) AS n FROM notice_reads")).toBe(0);
  });

  it("下書きの本文の画像は、保護者は開けず、世話人は開ける", async () => {
    const s = await setup();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const img = await saveNoticeImage(env.DB, jpeg, NOW);
    await post("/notices", { title: "会場の地図", body: `![](/notices/images/${img})`, action: "draft" }, s.sewanin);
    expect((await get(`/notices/images/${img}`, s.mother)).status).toBe(404);
    expect((await get(`/notices/images/${img}`, s.sewanin)).status).toBe(200);
    await post(`/notices/${await noticeId("会場の地図")}`, { title: "会場の地図", body: `![](/notices/images/${img})`, action: "publish" }, s.sewanin);
    expect((await get(`/notices/images/${img}`, s.mother)).status).toBe(200);
  });

  it("まだ投稿していない下書きの入力画面には「投稿する」と「下書きのまま保存」だけがあり、未読に戻る案内は出さない", async () => {
    const s = await setup();
    await post("/notices", { title: "冬休みの練習", body: "", action: "draft" }, s.sewanin);
    const page = mainOf(await text(`/notices/${await noticeId("冬休みの練習")}/edit`, s.sewanin));
    expect(page).toContain('<button type="submit" name="action" value="publish">投稿する</button>');
    expect(page).toContain('<button type="submit" name="action" value="draft" class="secondary">下書きのまま保存</button>');
    expect(page).not.toContain("全員が未読に戻ります");
    expect(page).not.toContain("publish_keep");
  });

  it("タイトルがないと、下書きでも保存できない（書いた本文は残す）", async () => {
    const s = await setup();
    const res = await post("/notices", { title: "", body: "書きかけ", action: "draft" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("タイトルを入れてください。");
    expect(page).toContain("書きかけ");
  });
});

describe("下書きを投稿する", () => {
  it("下書きを投稿すると保護者に出て、投稿した日時（作った日時ではない）の順に並ぶ", async () => {
    const s = await setup();
    await postAt("2026-11-10T00:00:00Z", "/notices", { title: "冬休みの練習", body: "", action: "draft" }, s.sewanin);
    await postAt("2026-11-20T00:00:00Z", "/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const draft = await noticeId("冬休みの練習");
    await postAt("2026-11-25T00:00:00Z", `/notices/${draft}`, { title: "冬休みの練習", body: "", action: "publish" }, s.sewanin);
    const page = mainOf(await text("/notices", s.mother));
    expect(page.indexOf("冬休みの練習")).toBeGreaterThan(0);
    expect(page.indexOf("冬休みの練習")).toBeLessThan(page.indexOf("集金のお知らせ"));
    // 出す日付も、投稿した日（11/25）
    expect(rowOf(page, draft)).toContain("11/25(水)");
    expect(rowOf(page, draft)).toContain('<span class="dot" aria-label="未読"></span>');
  });
});

describe("下書きに戻す", () => {
  it("公開したお知らせの入力画面には「保存する」「未読に戻さずに保存」「下書きに戻す」と、未読に戻るかの案内がある", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const page = mainOf(await text(`/notices/${await noticeId("集金のお知らせ")}/edit`, s.sewanin));
    expect(page).toContain(
      '<button type="submit" name="action" value="publish">保存する</button><button type="submit" name="action" value="publish_keep" class="secondary">未読に戻さずに保存</button><button type="submit" name="action" value="draft" class="secondary">下書きに戻す</button>',
    );
    expect(page).toContain(
      '<p class="notice">「保存する」を押すと、全員が未読に戻ります。誤字の直しなど、もう一度読んでもらうほどではないときは「未読に戻さずに保存」を押します。</p>',
    );
  });

  it("一度投稿してから下書きに戻したお知らせの入力画面には「投稿する」「未読に戻さずに投稿」「下書きのまま保存」がある", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await post(`/notices/${id}`, { title: "集金のお知らせ", body: "", action: "draft" }, s.sewanin);
    const page = mainOf(await text(`/notices/${id}/edit`, s.sewanin));
    expect(page).toContain(
      '<button type="submit" name="action" value="publish">投稿する</button><button type="submit" name="action" value="publish_keep" class="secondary">未読に戻さずに投稿</button><button type="submit" name="action" value="draft" class="secondary">下書きのまま保存</button>',
    );
    expect(page).toContain(
      '<p class="notice">前に投稿したお知らせです。「投稿する」を押すと、全員が未読に戻ります。誤字の直しなど、もう一度読んでもらうほどではないときは「未読に戻さずに投稿」を押します。</p>',
    );
  });

  it("下書きに戻すと保護者に出なくなり、もう一度投稿すると全員が未読で、最初の投稿日のまま並ぶ", async () => {
    const s = await setup();
    await postAt("2026-11-10T00:00:00Z", "/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    await postAt("2026-11-20T00:00:00Z", "/notices", { title: "冬休みの練習", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await get(`/notices/${id}`, s.mother);
    await get(`/notices/${id}`, s.father);
    await postAt("2026-11-26T00:00:00Z", `/notices/${id}`, { title: "集金のお知らせ", body: "", action: "draft" }, s.sewanin);
    expect(mainOf(await text("/notices", s.mother))).not.toContain("集金のお知らせ");
    expect((await get(`/notices/${id}`, s.mother)).status).toBe(404);
    expect(rowOf(mainOf(await text("/notices", s.sewanin)), id)).toContain('<span class="chip maybe">下書き</span>');

    await postAt("2026-11-27T00:00:00Z", `/notices/${id}`, { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    for (const cookie of [s.mother, s.father]) {
      const page = mainOf(await text("/notices", cookie));
      expect(rowOf(page, id)).toContain('<span class="dot" aria-label="未読"></span>');
      expect(rowOf(page, id)).toContain("11/10(火)");
      expect(page.indexOf("冬休みの練習")).toBeLessThan(page.indexOf("集金のお知らせ"));
    }
  });
});

describe("未読に戻さずに保存する", () => {
  it("公開したお知らせを「未読に戻さずに保存」すると、中身は変わり、保護者の既読と既読状況はそのまま", async () => {
    const s = await setup();
    await postAt("2026-11-10T00:00:00Z", "/notices", { title: "集金のお知らせ", body: "12/6", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await get(`/notices/${id}`, s.mother);
    const res = await post(`/notices/${id}`, { title: "集金のお知らせ", body: "12/6(日)", action: "publish_keep" }, s.sewanin);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    expect(await env.DB.prepare("SELECT body, draft, published_at, updated_at FROM notices").first()).toEqual({
      body: "12/6(日)",
      draft: 0,
      published_at: "2026-11-10T00:00:00.000Z",
      updated_at: NOW.toISOString(),
    });
    const page = await text("/notices", s.mother);
    expect(rowOf(mainOf(page), id)).not.toContain('class="dot"');
    expect(hasTabDot(page)).toBe(false);
    // 桜井と、本文の画面を開いた世話人のたいら
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain("既読 2 / 3 家庭");
  });

  it("下書きに戻してから「未読に戻さずに投稿」すると、前に開いた人は既読のまま（開いていない人は未読）", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await get(`/notices/${id}`, s.mother);
    await post(`/notices/${id}`, { title: "集金のお知らせ", body: "", action: "draft" }, s.sewanin);
    await post(`/notices/${id}`, { title: "集金のお知らせ", body: "直し", action: "draft" }, s.sewanin);
    await post(`/notices/${id}`, { title: "集金のお知らせ", body: "直し", action: "publish_keep" }, s.sewanin);
    expect(rowOf(mainOf(await text("/notices", s.mother)), id)).not.toContain('class="dot"');
    expect(rowOf(mainOf(await text("/notices", s.father)), id)).toContain('<span class="dot" aria-label="未読"></span>');
    // 桜井と、本文の画面を開いた世話人のたいら
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain("既読 2 / 3 家庭");
  });
});

describe("公開したお知らせを直すと、全員が未読に戻る", () => {
  it("直して保存すると、保護者の一覧の赤い丸とタブの赤い点がまた付き、既読状況も全家庭が未読に戻る", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await get(`/notices/${id}`, s.mother);
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain("既読 2 / 3 家庭");
    await post(`/notices/${id}`, { title: "集金のお知らせ（直し）", body: "", action: "publish" }, s.sewanin);
    const page = await text("/notices", s.mother);
    expect(rowOf(mainOf(page), id)).toContain('<span class="dot" aria-label="未読"></span>');
    expect(hasTabDot(page)).toBe(true);
    // 直したあとに本文の画面を開いた世話人のたいらだけが既読
    const after = mainOf(await text(`/notices/${id}`, s.sewanin));
    expect(after).toContain("既読 1 / 3 家庭");
    expect(after.slice(after.indexOf("<h2>未読の家庭</h2>"), after.indexOf("<h2>既読の家庭</h2>"))).toContain("桜井");
  });

  it("直しても投稿日と並びは変えない", async () => {
    const s = await setup();
    await postAt("2026-11-10T00:00:00Z", "/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    await postAt("2026-11-20T00:00:00Z", "/notices", { title: "冬休みの練習", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    await postAt("2026-11-26T00:00:00Z", `/notices/${id}`, { title: "集金のお知らせ", body: "直し", action: "publish" }, s.sewanin);
    const page = mainOf(await text("/notices", s.mother));
    expect(rowOf(page, id)).toContain("11/10(火)");
    expect(page.indexOf("冬休みの練習")).toBeLessThan(page.indexOf("集金のお知らせ"));
  });

  it("お気に入りの記録は、直しても下書きに戻しても残る", async () => {
    const s = await setup();
    await post("/notices", { title: "年間の予定", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("年間の予定");
    await post(`/notices/${id}/favorite`, {}, s.mother);
    await post(`/notices/${id}`, { title: "年間の予定", body: "直し", action: "draft" }, s.sewanin);
    await post(`/notices/${id}`, { title: "年間の予定", body: "直し", action: "publish" }, s.sewanin);
    expect(mainOf(await text("/notices", s.mother))).toContain("<h2>お気に入り</h2>");
  });
});

describe("移行と自動で消す", () => {
  it("移行: 下書きの印と投稿した日時の列を足し、今あるお知らせは作った日時を投稿した日時にする", () => {
    expect(migrationSql).toContain("ALTER TABLE notices ADD COLUMN draft INTEGER NOT NULL DEFAULT 0");
    expect(migrationSql).toContain("ALTER TABLE notices ADD COLUMN published_at TEXT");
    expect(migrationSql).toContain("UPDATE notices SET published_at = created_at");
  });

  it("下書きも、最後に直してから 1 年たつと毎日の掃除で消える", async () => {
    const s = await setup();
    await postAt("2025-11-01T00:00:00Z", "/notices", { title: "去年の下書き", body: "", action: "draft" }, s.sewanin);
    await postAt("2026-11-01T00:00:00Z", "/notices", { title: "今年の下書き", body: "", action: "draft" }, s.sewanin);
    await cleanup(env.DB, NOW);
    expect((await env.DB.prepare("SELECT title FROM notices").all<{ title: string }>()).results.map((r) => r.title)).toEqual(["今年の下書き"]);
  });
});

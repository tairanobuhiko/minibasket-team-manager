import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { saveNoticeImage } from "../src/features/notices/images";
import { clearDb, loginCookie, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// テストの「今」は 2026-11-27 12:00（日本時間）
const LATER = new Date("2026-11-28T00:00:00Z"); // 2026-11-28 9:00（日本時間）。予約の日時（11/28 7:00）を過ぎている

const get = async (path: string, cookie: string, now: Date = NOW) => testApp(now).request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string, now: Date = NOW) => (await get(path, cookie, now)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const navOf = (page: string) => page.slice(page.indexOf('<nav class="tabs"'), page.indexOf("</nav>"));
const hasTabDot = (page: string) => /<a href="\/notices">(?:(?!<\/a>)[\s\S])*<span class="badge" aria-label="未読 \d+ 件">/.test(navOf(page));
const rowOf = (page: string, id: number) => {
  const start = page.indexOf(`<a href="/notices/${id}" class="list-row">`);
  return start < 0 ? "" : page.slice(start, page.indexOf("</a>", start));
};
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;
const post = (path: string, fields: Record<string, string>, cookie: string, now: Date = NOW) => postForm(testApp(now), path, fields, cookie);

async function setup() {
  const sakurai = await makeFamily("桜井");
  await makeGuardian(await makeFamily("おおの"));
  return {
    mother: await loginCookie(await makeGuardian(sakurai)),
    sewanin: await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin")),
  };
}

/** 11/28 7:00（日本時間）に予約する */
async function schedule(s: Awaited<ReturnType<typeof setup>>, title = "冬休みの練習") {
  const res = await post("/notices", { title, body: "練習日です。", action: "schedule", publish_at: "2026-11-28T07:00" }, s.sewanin);
  const id = await noticeId(title);
  expect(res.headers.get("location")).toBe(`/notices/${id}`);
  return id;
}

const SCHEDULE_FIELD = '<input type="datetime-local" name="publish_at" value=""/>';
const SCHEDULE_BUTTON = '<button type="submit" name="action" value="schedule" class="secondary">日時を決めて投稿する</button>';

describe("日時を決めて投稿する", () => {
  it("新しいお知らせの入力画面に、予約する日時の欄と「日時を決めて投稿する」がある", async () => {
    const s = await setup();
    const page = mainOf(await text("/notices/new", s.sewanin));
    expect(page).toContain("<label>予約する日時（日本時間）</label>");
    expect(page).toContain(SCHEDULE_FIELD);
    expect(page).toContain(SCHEDULE_BUTTON);
  });

  it("まだ投稿していない下書きにも出し、公開したお知らせと、下書きに戻したお知らせには出さない", async () => {
    const s = await setup();
    await post("/notices", { title: "下書き", body: "", action: "draft" }, s.sewanin);
    await post("/notices", { title: "公開", body: "", action: "publish" }, s.sewanin);
    await post("/notices", { title: "戻した", body: "", action: "publish" }, s.sewanin);
    await post(`/notices/${await noticeId("戻した")}`, { title: "戻した", body: "", action: "draft" }, s.sewanin);
    expect(mainOf(await text(`/notices/${await noticeId("下書き")}/edit`, s.sewanin))).toContain(SCHEDULE_BUTTON);
    for (const title of ["公開", "戻した"]) {
      const page = mainOf(await text(`/notices/${await noticeId(title)}/edit`, s.sewanin));
      expect(page, title).not.toContain('name="publish_at"');
      expect(page, title).not.toContain('value="schedule"');
    }
  });

  it("予約すると、日時が来るまで保護者に出さない（一覧、タブの赤い点、URL を直接開いたとき、ボタン）", async () => {
    const s = await setup();
    const id = await schedule(s);
    const page = await text("/notices", s.mother);
    expect(mainOf(page)).not.toContain("冬休みの練習");
    expect(hasTabDot(page)).toBe(false);
    expect((await get(`/notices/${id}`, s.mother)).status).toBe(404);
    for (const path of [`/notices/${id}/unread`, `/notices/${id}/favorite`]) {
      expect((await post(path, {}, s.mother)).status, path).toBe(404);
    }
  });

  it("日時を過ぎると、何もしなくても保護者の一覧に、予約した日付で未読の印つきで出て、タブにも赤い点が付く", async () => {
    const s = await setup();
    const id = await schedule(s);
    const page = await text("/notices", s.mother, LATER);
    expect(rowOf(mainOf(page), id)).toContain('<span class="dot" aria-label="未読"></span>');
    expect(rowOf(mainOf(page), id)).toContain("11/28(土)");
    expect(hasTabDot(page)).toBe(true);
    expect((await get(`/notices/${id}`, s.mother, LATER)).status).toBe(200);
  });

  it("「下書きと予約中」の欄では、予約中のものに「予約」の印と出る日時を付け、下書きの次に出す", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish", pinned: "1" }, s.sewanin);
    const id = await schedule(s);
    await post("/notices", { title: "書きかけ", body: "", action: "draft" }, s.sewanin);
    const page = mainOf(await text("/notices", s.sewanin));
    expect(rowOf(page, id)).toContain('<span class="chip game">予約</span>');
    expect(rowOf(page, id)).toContain("11/28(土) 07:00 に保護者に出ます");
    const order = ["書きかけ", "冬休みの練習", "集金のお知らせ"].map((t) => page.indexOf(t));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("日時を過ぎると、「下書きと予約中」の欄から外れ、本文の画面に既読状況を出す", async () => {
    const s = await setup();
    const id = await schedule(s);
    const page = mainOf(await text("/notices", s.sewanin, LATER));
    expect(page).not.toContain("下書きと予約中");
    expect(rowOf(page, id)).not.toContain("予約");
    // 本文の画面を開いた世話人のたいらだけが既読
    expect(mainOf(await text(`/notices/${id}`, s.sewanin, LATER))).toContain("既読 1 / 3 家庭");
  });

  it("世話人は予約中のお知らせを本文の画面で確かめられ、開いても既読にならない", async () => {
    const s = await setup();
    const id = await schedule(s);
    const page = mainOf(await text(`/notices/${id}`, s.sewanin));
    expect(page).toContain('<p class="notice">予約中です。11/28(土) 07:00 に保護者に出ます。</p>');
    expect(page).not.toContain("未読に戻す");
    expect(await count("SELECT COUNT(*) AS n FROM notice_reads")).toBe(0);
  });

  it("予約中のお知らせの本文の画像は、日時が来るまで保護者は開けない", async () => {
    const s = await setup();
    const img = await saveNoticeImage(env.DB, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]), NOW);
    await post("/notices", { title: "会場の地図", body: `![](/notices/images/${img})`, action: "schedule", publish_at: "2026-11-28T07:00" }, s.sewanin);
    expect((await get(`/notices/images/${img}`, s.mother)).status).toBe(404);
    expect((await get(`/notices/images/${img}`, s.sewanin)).status).toBe(200);
    expect((await get(`/notices/images/${img}`, s.mother, LATER)).status).toBe(200);
  });

  it("下書きを予約できる", async () => {
    const s = await setup();
    await post("/notices", { title: "冬休みの練習", body: "", action: "draft" }, s.sewanin);
    const id = await noticeId("冬休みの練習");
    await post(`/notices/${id}`, { title: "冬休みの練習", body: "", action: "schedule", publish_at: "2026-11-28T07:00" }, s.sewanin);
    expect(mainOf(await text("/notices", s.mother))).not.toContain("冬休みの練習");
    expect(rowOf(mainOf(await text("/notices", s.mother, LATER)), id)).toContain("11/28(土)");
  });
});

describe("予約の日時の誤り", () => {
  it("日時がないと「予約する日時を入れてください。」と出し、書いた内容は残す", async () => {
    const s = await setup();
    const res = await post("/notices", { title: "冬休みの練習", body: "書いた本文", action: "schedule", publish_at: "" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("予約する日時を入れてください。");
    expect(page).toContain("書いた本文");
    expect(await count("SELECT COUNT(*) AS n FROM notices")).toBe(0);
  });

  it("今より前の日時だと「今より後の日時を入れてください。」と出し、入れた日時を残す", async () => {
    const s = await setup();
    const res = await post("/notices", { title: "冬休みの練習", body: "", action: "schedule", publish_at: "2026-11-27T11:59" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("今より後の日時を入れてください。");
    expect(page).toContain('<input type="datetime-local" name="publish_at" value="2026-11-27T11:59"/>');
    expect(await count("SELECT COUNT(*) AS n FROM notices")).toBe(0);
  });

  it("公開したお知らせは予約できない（ボタンを出していないが、送られてきても断る）", async () => {
    const s = await setup();
    await post("/notices", { title: "集金のお知らせ", body: "", action: "publish" }, s.sewanin);
    const id = await noticeId("集金のお知らせ");
    const res = await post(`/notices/${id}`, { title: "集金のお知らせ", body: "", action: "schedule", publish_at: "2026-11-28T07:00" }, s.sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("このお知らせは、もう保護者に出たので予約できません。");
  });
});

describe("予約中のお知らせを直す", () => {
  it("入力画面には予約中の案内と、入れた日時と、「すぐ投稿する」「予約の日時を保存」「下書きに戻す」がある", async () => {
    const s = await setup();
    const id = await schedule(s);
    const page = mainOf(await text(`/notices/${id}/edit`, s.sewanin));
    expect(page).toContain('<p class="notice">予約中です。11/28(土) 07:00 に保護者に出ます。</p>');
    expect(page).toContain('<input type="datetime-local" name="publish_at" value="2026-11-28T07:00"/>');
    expect(page).toContain(
      '<button type="submit" name="action" value="publish">すぐ投稿する</button><button type="submit" name="action" value="draft" class="secondary">下書きに戻す</button>',
    );
    expect(page).toContain('<button type="submit" name="action" value="schedule" class="secondary">予約の日時を保存</button>');
    expect(page).not.toContain("未読に戻さずに");
  });

  it("日時を変えられる", async () => {
    const s = await setup();
    const id = await schedule(s);
    await post(`/notices/${id}`, { title: "冬休みの練習", body: "", action: "schedule", publish_at: "2026-11-29T07:00" }, s.sewanin);
    expect(mainOf(await text("/notices", s.mother, LATER))).not.toContain("冬休みの練習");
    expect(rowOf(mainOf(await text("/notices", s.sewanin)), id)).toContain("11/29(日) 07:00 に保護者に出ます");
  });

  it("すぐ投稿すると、今の日時で保護者に出る", async () => {
    const s = await setup();
    const id = await schedule(s);
    await post(`/notices/${id}`, { title: "冬休みの練習", body: "", action: "publish" }, s.sewanin);
    const row = rowOf(mainOf(await text("/notices", s.mother)), id);
    expect(row).toContain("11/27(金)");
    expect(row).toContain('<span class="dot" aria-label="未読"></span>');
  });

  it("下書きに戻すと予約を取り消し、まだ投稿していない下書きに戻る（もう一度予約できる）", async () => {
    const s = await setup();
    const id = await schedule(s);
    await post(`/notices/${id}`, { title: "冬休みの練習", body: "", action: "draft" }, s.sewanin);
    expect(mainOf(await text("/notices", s.mother, LATER))).not.toContain("冬休みの練習");
    expect(await env.DB.prepare("SELECT draft, published_at FROM notices").first()).toEqual({ draft: 1, published_at: null });
    expect(mainOf(await text(`/notices/${id}/edit`, s.sewanin))).toContain(SCHEDULE_BUTTON);
  });
});

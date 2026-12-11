import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { searchKey } from "../src/lib/search";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;

/** 世話人のたいらが、公開、下書き、お気に入りのお知らせを 1 件ずつ作る */
async function page() {
  const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
  const post = (fields: Record<string, string>) => postForm(testApp(), "/notices", fields, cookie);
  await post({ title: "冬休みの練習", body: "持ち物は**水筒**とタオル", action: "publish" });
  await post({ title: "集金のお知らせ", body: "ＡＢＣ 体育館", action: "publish" });
  await post({ title: "書きかけ", body: "", action: "draft" });
  await postForm(testApp(), `/notices/${await noticeId("集金のお知らせ")}/favorite`, { back: "list" }, cookie);
  return mainOf(await (await testApp().request("/notices", { headers: { cookie } }, env)).text());
}

describe("お知らせの画面の検索", () => {
  it("一覧の上に検索の入力欄があり、当てはまらないときの案内をはじめは隠しておく", async () => {
    const html = await page();
    expect(html).toMatch(/<input type="search" id="notice-search" class="search"[^>]*placeholder="題名や本文の言葉で探す"/);
    expect(html.indexOf('id="notice-search"')).toBeLessThan(html.indexOf("<h2>下書きと予約中</h2>"));
    expect(html).toMatch(/<p id="notice-empty" class="muted" hidden="">当てはまるお知らせはありません。<\/p>/);
  });

  it("お知らせの行ごとに、題名と本文を正規化した検索用の文字を持たせる", async () => {
    const html = await page();
    expect(html).toContain(`data-search="${searchKey("冬休みの練習 持ち物は**水筒**とタオル")}"`);
    expect(html).toContain(`data-search="${searchKey("集金のお知らせ ＡＢＣ 体育館")}"`);
    expect(html).toContain(`data-search="${searchKey("書きかけ ")}"`);
  });

  it("下書きと予約中、お気に入り、お知らせの 3 つの欄を絞り込みの単位にし、回答が必要な試合の欄は対象にしない", async () => {
    const html = await page();
    expect(html.match(/<section data-notice-section/g)?.length).toBe(3);
    expect(html).not.toMatch(/data-notice-section[^>]*>\s*<h2>回答が必要な試合<\/h2>/);
  });

  it("絞り込みのスクリプトは、サーバーと同じ正規化の関数を使う", async () => {
    const html = await page();
    expect(html).toContain(searchKey.toString());
    expect(html).toContain('getElementById("notice-search")');
  });
});

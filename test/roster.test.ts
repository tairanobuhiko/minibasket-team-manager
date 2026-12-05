import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { setFamilyKind, setLineDisplayName } from "../src/features/families/repo";
import { searchKey } from "../src/lib/search";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const get = (path: string, cookie = "") => testApp().request(path, { headers: { cookie } }, env);
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
/** 家庭の見出しから、次の家庭の見出しまで */
const cardOf = (page: string, family: string) => {
  const start = page.indexOf(`<h2 class="family-name">${family}</h2>`);
  const next = page.indexOf('<h2 class="family-name">', start + 1);
  return page.slice(start, next < 0 ? undefined : next);
};

/** 桜井（子ども 2 人、表示名あり 1 人と、まだない 1 人）、中島（LINE がまだつながっていない）、コーチの東野 */
async function seed() {
  const sakurai = await makeFamily("桜井");
  await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  await makeChild(sakurai, { nameKana: "さくらい うみ", gender: "boy", graduationYear: 2031 });
  await setLineDisplayName(env.DB, await makeGuardian(sakurai), "さくらい母");
  await makeGuardian(sakurai);
  const nakajima = await makeFamily("中島");
  await makeChild(nakajima, { nameKana: "なかじま しょう", gender: "boy", graduationYear: 2028 });
  const higashino = await makeFamily("東野");
  await setFamilyKind(env.DB, higashino, "coach");
  await setLineDisplayName(env.DB, await makeGuardian(higashino), "ひがしのコーチ");
  return { sakurai, nakajima, higashino };
}

describe("連絡先名簿", () => {
  it("家庭タブの画面に、名簿への入口がある", async () => {
    const page = mainOf(await (await get("/family", await loginCookie(await makeGuardian(await makeFamily("桜井"))))).text());
    expect(page).toContain('<a href="/family/roster" class="button secondary">連絡先名簿を見る</a>');
  });

  it("保護者でも開け、部員の家庭ごとに、家庭の名前、子どもの名前と学年、保護者の LINE 表示名を出す", async () => {
    const { nakajima } = await seed();
    const res = await get("/family/roster", await loginCookie(await makeGuardian(nakajima)));
    expect(res.status).toBe(200);
    const page = mainOf(await res.text());
    expect(page).toContain("<h1>連絡先名簿</h1>");
    const sakurai = cardOf(page, "桜井");
    expect(sakurai).toContain("さくらい ショー（3年）");
    expect(sakurai).toContain("さくらい うみ（1年）");
    expect(sakurai).toContain("さくらい母");
    expect(cardOf(page, "中島")).toContain("なかじま しょう（4年）");
  });

  it("コーチの家庭は出さない", async () => {
    const { sakurai } = await seed();
    const page = mainOf(await (await get("/family/roster", await loginCookie(await makeGuardian(sakurai)))).text());
    expect(page).not.toContain("東野");
    expect(page).not.toContain("ひがしのコーチ");
  });

  it("表示名をまだ受け取っていない保護者と、LINE がまだつながっていない家庭は、そのことを書く", async () => {
    const { sakurai } = await seed();
    const page = mainOf(await (await get("/family/roster", await loginCookie(await makeGuardian(sakurai)))).text());
    expect(cardOf(page, "桜井")).toContain("表示名はまだありません（次のログインで出ます）");
    expect(cardOf(page, "中島")).toContain("まだ LINE でつながっていません");
  });

  it("名簿の上に検索の入力欄があり、件数と、当てはまらないときの案内（はじめは隠す）がある", async () => {
    const { sakurai } = await seed();
    const page = mainOf(await (await get("/family/roster", await loginCookie(await makeGuardian(sakurai)))).text());
    expect(page).toMatch(/<input type="search" id="family-search"[^>]*placeholder="家庭、子ども、LINE の表示名で探す"/);
    expect(page.indexOf('id="family-search"')).toBeLessThan(page.indexOf('<h2 class="family-name">'));
    expect(page).toContain('<span id="family-count">2 家庭</span>');
    expect(page).toMatch(/<p id="family-empty" class="muted" hidden="">当てはまる家庭はありません。<\/p>/);
  });

  it("家庭のカードに、家庭の名前、子どもの名前、LINE 表示名を正規化した検索用の文字を持たせる", async () => {
    const { sakurai } = await seed();
    const page = mainOf(await (await get("/family/roster", await loginCookie(await makeGuardian(sakurai)))).text());
    expect(page).toContain(`data-search="${searchKey("桜井 さくらい うみ さくらい ショー さくらい母")}"`);
    expect(page).toContain(`data-search="${searchKey("中島 なかじま しょう")}"`);
  });

  it("絞り込みのスクリプトは、管理の画面と同じ正規化の関数を使う", async () => {
    const { sakurai } = await seed();
    const page = mainOf(await (await get("/family/roster", await loginCookie(await makeGuardian(sakurai)))).text());
    expect(page).toContain(searchKey.toString());
    expect(page).toContain('getElementById("family-search")');
  });

  it("家庭名は今の書体の太字（700）のまま、カードの中のほかの文字より大きく出す", async () => {
    const page = await (await get("/family/roster", await loginCookie(await makeGuardian(await makeFamily("桜井"))))).text();
    const rule = page.match(/h2\.family-name \{[^}]*\}/)?.[0] ?? "";
    expect(rule).not.toContain("font-family");
    expect(rule).toContain("font-weight: 700");
    expect(rule).toContain("font-size: 24px");
  });

  it("ログインしていないと見られない", async () => {
    await seed();
    const res = await get("/family/roster");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { searchKey } from "../src/lib/search";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

describe("検索用の文字の正規化", () => {
  it("カタカナをひらがなに、全角の英数字を半角に、大文字を小文字にし、空白を除く", () => {
    expect(searchKey("ひがし トキョー")).toBe("ひがしときょー");
    expect(searchKey("ヒガシ　ときょー")).toBe("ひがしときょー");
    expect(searchKey("ＡＢＣ abc")).toBe("abcabc");
  });

  it("運用手順書の例のとおり、「しょー」で「なかじま ショー」が見つかる", () => {
    expect(searchKey("なかじま ショー").includes(searchKey("しょー"))).toBe(true);
  });

  it("全角と半角のかっこを同じにする", () => {
    expect(searchKey("鈴木（茉）")).toBe(searchKey("鈴木(茉)"));
  });
});

describe("家庭と子どもの画面の検索", () => {
  async function page() {
    const hira = await makeFamily("平");
    await makeChild(hira, { nameKana: "ひがし トキョー", gender: "girl", graduationYear: 2029 });
    await makeFamily("鈴木（茉）");
    const cookie = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
    return (await testApp().request("/admin/families", { headers: { cookie } }, env)).text();
  }

  it("一覧の上に検索の入力欄があり、件数と、当てはまらないときの案内（はじめは隠す）がある", async () => {
    const html = await page();
    expect(html).toMatch(/<input type="search" id="family-search"[^>]*placeholder="家庭や子どもの名前で探す"/);
    expect(html.indexOf('id="family-search"')).toBeLessThan(html.indexOf('class="list"'));
    expect(html).toContain('<span id="family-count">3 家庭</span>');
    expect(html).toMatch(/<p id="family-empty" class="muted" hidden="">当てはまる家庭はありません。<\/p>/);
  });

  it("各行に、家庭の表示名と子どもの名前を正規化した検索用の文字を持たせる", async () => {
    const html = await page();
    expect(html).toContain(`data-search="${searchKey("平 ひがし トキョー")}"`);
    expect(html).toContain(`data-search="${searchKey("鈴木（茉）")}"`);
  });

  it("絞り込みのスクリプトは、サーバーと同じ正規化の関数を使う", async () => {
    const html = await page();
    expect(html).toContain(searchKey.toString());
    expect(html).toContain('getElementById("family-search")');
  });
});

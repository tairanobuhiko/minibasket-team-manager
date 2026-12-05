import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/lib/markdown";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

describe("お知らせの本文のマークダウン", () => {
  it("見出し、太字、箇条書き、番号つきの箇条書き、区切り線を HTML にする", () => {
    const html = renderMarkdown("## 持ち物\n\n**大事**\n\n- 水筒\n- タオル\n\n1. 集合\n2. 準備\n\n---");
    expect(html).toContain("<h2>持ち物</h2>");
    expect(html).toContain("<strong>大事</strong>");
    expect(html).toContain("<ul>\n<li>水筒</li>\n<li>タオル</li>\n</ul>");
    expect(html).toContain("<ol>\n<li>集合</li>\n<li>準備</li>\n</ol>");
    expect(html).toContain("<hr>");
  });

  it("表を HTML にする", () => {
    const html = renderMarkdown("| 時間 | 内容 |\n|---|---|\n| 9:00 | 集合 |");
    expect(html).toContain("<th>時間</th>");
    expect(html).toContain("<td>集合</td>");
  });

  it("改行は、行の終わりに空白がなくても改行にする（今あるお知らせの見た目を変えない）", () => {
    expect(renderMarkdown("集合は 9 時です。\n水筒を持ってきてください。")).toBe("<p>集合は 9 時です。<br>水筒を持ってきてください。</p>\n");
  });

  it("http と https のリンクは、新しいタブで開くリンクにする", () => {
    expect(renderMarkdown("[大会の案内](https://example.com/taikai)")).toContain(
      '<a href="https://example.com/taikai" target="_blank" rel="noopener noreferrer">大会の案内</a>',
    );
  });

  it("http と https 以外のリンクは、リンクにせず文字だけ出す", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,x", "/admin"]) {
      const html = renderMarkdown(`[押してね](${href})`);
      expect(html).not.toContain("<a");
      expect(html).toContain("押してね");
    }
  });

  it("本文に書かれた HTML は動かさず、文字として出す", () => {
    const block = renderMarkdown("<script>alert(1)</script>");
    expect(block).not.toContain("<script>");
    expect(block).toContain("&lt;script&gt;");
    const inline = renderMarkdown('集合 <img src=x onerror="alert(1)"> です');
    expect(inline).not.toContain("<img");
    expect(inline).toContain("&lt;img");
  });

  it("ほかのサイトの画像は画像にせず、説明の文字だけ出す（載せられるのは、お知らせに載せた画像だけ）", () => {
    for (const src of ["https://example.com/map.png", "/children/1/icon", "/notices/images/1?x=1"]) {
      const html = renderMarkdown(`![体育館の地図](${src})`);
      expect(html).not.toContain("<img");
      expect(html).toContain("体育館の地図");
    }
  });

  it("お知らせに載せた画像（/notices/images/番号）は、画像として出す", () => {
    expect(renderMarkdown('![体育館の "地図"](/notices/images/3)')).toBe(
      '<p><img src="/notices/images/3" alt="体育館の &quot;地図&quot;" loading="lazy"></p>\n',
    );
  });
});

describe("お知らせの画面", () => {
  async function addNotice(body: string) {
    const r = await env.DB.prepare(
      "INSERT INTO notices (title, body, pinned, line_note, created_at, updated_at) VALUES ('練習試合のお知らせ', ?, 0, 0, '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z') RETURNING id",
    )
      .bind(body)
      .first<{ id: number }>();
    return r!.id;
  }

  it("本文をマークダウンとして出す", async () => {
    const id = await addNotice("## 持ち物\n- 水筒");
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const page = await (await testApp().request(`/notices/${id}`, { headers: { cookie } }, env)).text();
    const main = page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
    expect(main).toContain('<div class="md"><h2>持ち物</h2>\n<ul>\n<li>水筒</li>\n</ul>\n</div>');
    expect(main).not.toContain("white-space: pre-wrap");
  });

  it("世話人の入力画面に、使える書き方の見本を添える", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
    const page = await (await testApp().request("/notices/new", { headers: { cookie } }, env)).text();
    expect(page).toContain("マークダウンの書き方が使えます");
    for (const sample of ["## 見出し", "**太字**", "- 箇条書き", "1. 番号つき", "[リンクの文字](https://...)", "---", "| 時間 | 内容 |"]) {
      expect(page).toContain(sample);
    }
  });

  it("本文の表は、スマホの幅で表の中だけ横にスクロールでき、色は色の変数を使う", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const page = await (await testApp().request("/notices", { headers: { cookie } }, env)).text();
    const rule = page.match(/\.md table \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("display: block");
    expect(rule).toContain("overflow-x: auto");
    // カードの overflow-wrap: anywhere のままだと、欄が 1 文字の幅まで縮み「12:00」が「12:0」と「0」に割れる
    expect(rule).toContain("overflow-wrap: normal");
    const md = (page.match(/\.md [^{]*\{[^}]*\}/g) ?? []).join("\n");
    expect(md).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import ops from "../docs/運用手順書.md?raw";
import { renderMarkdown } from "../src/lib/markdown";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

async function page(path: string, role: "sewanin" | "parent" = "parent") {
  const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井"), role));
  return (await testApp().request(path, { headers: { cookie } }, env)).text();
}

/** 本文の中の見た目（.md で始まる CSS のきまり）をまとめて返す */
async function mdRules() {
  const html = await page("/notices");
  return (html.match(/\.md [^{]*\{[^}]*\}/g) ?? []).join("\n");
}

const rule = (css: string, selector: RegExp) => css.match(new RegExp(`${selector.source} \\{[^}]*\\}`))?.[0] ?? "";

describe("本文の中の見出し", () => {
  it("# は 20px、## は 18px、### は 16px の太字にする。#### 以下は ### と同じにして、本文より小さくしない", async () => {
    const css = await mdRules();
    expect(rule(css, /\.md h1/)).toContain("font-size: 20px");
    expect(rule(css, /\.md h2/)).toContain("font-size: 18px");
    expect(rule(css, /\.md h3, \.md h4, \.md h5, \.md h6/)).toContain("font-size: 16px");
    expect(rule(css, /\.md h1, \.md h2, \.md h3, \.md h4, \.md h5, \.md h6/)).toContain("font-weight: 700");
  });
});

describe("引用", () => {
  it("左に色の付いた縦線を引き、少し内側に寄せる", async () => {
    const css = await mdRules();
    const quote = rule(css, /\.md blockquote/);
    expect(quote).toContain("border-left: 4px solid var(--main)");
    expect(quote).toContain("margin: 0 0 10px");
    expect(quote).toContain("padding: 2px 0 2px 12px");
  });

  it("引用の中の改行も、そのまま改行にする", () => {
    expect(renderMarkdown("> 雨天のときは\n> 体育館です")).toBe("<blockquote>\n<p>雨天のときは<br>体育館です</p>\n</blockquote>\n");
  });
});

describe("コードブロック", () => {
  it("背景つきの枠に等幅の字で出し、長い行は折り返さず枠の中だけ横に動かす", async () => {
    const css = await mdRules();
    const pre = rule(css, /\.md pre/);
    expect(pre).toContain("overflow-x: auto");
    expect(pre).toContain("background: var(--press)");
    // 試合の注意事項は枠（カード）の外に出るので、明るい表示でも枠が分かるよう線を引く
    expect(pre).toContain("border: 1px solid var(--line)");
    // カードの overflow-wrap: anywhere のままだと、長い行が 1 文字ずつ折り返されてしまう
    expect(pre).toContain("white-space: pre");
    expect(pre).toContain("overflow-wrap: normal");
    expect(rule(css, /\.md code/)).toContain("font-family: ui-monospace");
    // 行の中のコードにも薄い背景を付ける（枠の中のコードには付けない）
    expect(rule(css, /\.md :not\(pre\) > code/)).toContain("background: var(--press)");
  });

  it("コードブロックの中に書いた HTML も、文字として出す", () => {
    expect(renderMarkdown("```\n<script>alert(1)</script>\n```")).toBe("<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;\n</code></pre>\n");
  });
});

describe("お知らせの入力画面の書き方の見本", () => {
  it("引用を足し、コードブロックは載せない。見出しは今のまま", async () => {
    const html = await page("/notices/new", "sewanin");
    const sample = html.slice(html.indexOf('<pre class="md-sample">'), html.indexOf("</pre>", html.indexOf('<pre class="md-sample">')));
    expect(sample).toContain("&gt; 引用");
    expect(sample).toContain("## 見出し");
    expect(sample).not.toContain("# 見出し 1");
    expect(sample).not.toContain("```");
  });
});

describe("運用手順書の本文の書き方", () => {
  it("引用と、見出しの段階を載せ、コードブロックは載せない", () => {
    const table = ops.slice(ops.indexOf("### 本文の書き方"), ops.indexOf("### 画像を載せる"));
    expect(table).toContain("| 行の頭に `# ` を付ける | いちばん大きい見出し |");
    expect(table).toContain("| 行の頭に `### ` を付ける | 小さい見出し |");
    expect(table).toContain("| 行の頭に `> ` を付ける | 引用（左に縦線が付く） |");
    expect(table).not.toContain("```");
  });

  it("リンクの開き方は、#159 の動きに合わせる（このシステムの中の画面は同じ画面で開く）", () => {
    const table = ops.slice(ops.indexOf("### 本文の書き方"), ops.indexOf("### 画像を載せる"));
    expect(table).not.toContain("押すと新しいタブで開くリンク");
    expect(table).toContain("押すと開くリンク。このシステムの中の画面は同じ画面で、ほかのサイトは新しいタブで開きます");
  });
});

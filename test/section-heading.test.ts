import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const H2 =
  "h2 { font-size: 16px; font-weight: 700; color: var(--text); background: var(--line); border-radius: 6px; padding: 6px 12px; margin: 24px 0 10px; line-height: 1.5; }";

async function homePage() {
  const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
  return (await testApp().request("/", { headers: { cookie } }, env)).text();
}

/** 色の差（WCAG のコントラスト比） */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("セクション見出し", () => {
  it("本文と同じ 16px の太字で、本文と同じ色の文字を灰色の帯に載せて出す", async () => {
    expect(await homePage()).toContain(H2);
  });

  it("文字と背景の色の差が、明るい表示でも暗い表示でも 4.5 以上ある", async () => {
    const page = await homePage();
    const blocks = [...page.matchAll(/--text: (#[0-9a-f]{6}); --sub: #[0-9a-f]{6}; --line: (#[0-9a-f]{6});/g)];
    expect(blocks).toHaveLength(3); // 明るい表示、端末に合わせた暗い表示、暗い表示
    for (const [, text, bg] of blocks) expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("家庭の名前の大きな見出しと、お知らせ本文の中の見出しは、帯を付けない", async () => {
    const page = await homePage();
    expect(page).toMatch(/h2\.family-name \{[^}]*background: none; padding: 0;/);
    expect(page).toMatch(/\.md h1, \.md h2, \.md h3, \.md h4, \.md h5, \.md h6 \{[^}]*background: none; padding: 0;/);
  });
});

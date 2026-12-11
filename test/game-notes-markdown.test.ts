import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import ops from "../docs/運用手順書.md?raw";
import { createGame, type Game } from "../src/features/games/repo";
import { renderMarkdown } from "../src/lib/markdown";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// テストの本番の URL（vitest.config.ts の APP_ORIGIN）
const ORIGIN = "https://minibasket.example";

const GAME: Omit<Game, "id"> = {
  title: "冬季大会",
  date: "2026-12-12",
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

describe("リンクの開き方", () => {
  it("このシステムの中の画面へのリンクは、同じ画面で開く", () => {
    expect(renderMarkdown(`[2 回戦の出欠](${ORIGIN}/games/2)`, ORIGIN)).toContain(`<a href="${ORIGIN}/games/2">2 回戦の出欠</a>`);
  });

  it("貼った URL も、そのままリンクにする", () => {
    expect(renderMarkdown(`勝ったら ${ORIGIN}/games/2 で回答してください。`, ORIGIN)).toBe(
      `<p>勝ったら <a href="${ORIGIN}/games/2">${ORIGIN}/games/2</a> で回答してください。</p>\n`,
    );
    expect(renderMarkdown("大会の案内 https://example.com/taikai", ORIGIN)).toContain(
      '<a href="https://example.com/taikai" target="_blank" rel="noopener noreferrer">https://example.com/taikai</a>',
    );
  });

  it("本番の URL に似たほかのサイトは、外のサイトとして別の画面で開く", () => {
    expect(renderMarkdown(`[案内](${ORIGIN}.evil.example/games/2)`, ORIGIN)).toContain('target="_blank"');
  });
});

describe("試合の案内の注意事項", () => {
  it("マークダウンとして出し、リンクを押せるようにする。改行はそのまま改行にする", async () => {
    const id = await createGame(env.DB, { ...GAME, notes: `雨天決行です。\n勝ったら [2 回戦の出欠](${ORIGIN}/games/2) も回答してください。` });
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const html = await (await testApp().request(`/games/${id}`, { headers: { cookie } }, env)).text();
    expect(html).toContain(
      `<h2>注意事項</h2><div class="md"><p>雨天決行です。<br>勝ったら <a href="${ORIGIN}/games/2">2 回戦の出欠</a> も回答してください。</p>\n</div>`,
    );
  });

  it("注意事項に書かれた HTML は動かさず、文字として出す", async () => {
    const id = await createGame(env.DB, { ...GAME, notes: "<script>alert(1)</script>" });
    const cookie = await loginCookie(await makeGuardian(await makeFamily("桜井")));
    const html = await (await testApp().request(`/games/${id}`, { headers: { cookie } }, env)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("運用手順書に、注意事項にリンクを貼れることを書く", () => {
    expect(ops).toContain("注意事項に URL を貼ると、押せるリンクになります。");
  });
});

describe("お知らせの本文のリンク", () => {
  it("このシステムの中の画面へのリンクは同じ画面で、外のサイトは別の画面で開く", async () => {
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
    await postForm(testApp(), "/notices", { title: "勝ち上がりのお知らせ", body: `${ORIGIN}/games/2\nhttps://example.com/taikai` }, sewanin);
    const { id } = (await env.DB.prepare("SELECT id FROM notices").first<{ id: number }>())!;
    const html = await (await testApp().request(`/notices/${id}`, { headers: { cookie: sewanin } }, env)).text();
    expect(html).toContain(`<a href="${ORIGIN}/games/2">${ORIGIN}/games/2</a>`);
    expect(html).toContain('<a href="https://example.com/taikai" target="_blank" rel="noopener noreferrer">');
  });
});

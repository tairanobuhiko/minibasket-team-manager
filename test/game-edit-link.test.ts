import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game } from "../src/features/games/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// 確かめのために過去の日付で登録した試合（管理の一覧には出ない 60 日より前）
const PAST: Omit<Game, "id"> = {
  title: "確かめの試合",
  date: "2026-10-01",
  meetTime: "08:45",
  endTime: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "all",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-12-01T08:45",
  askCar: false,
  answerBy: "child",
  extraChildIds: [],
};

async function pageOf(gameId: number, cookie: string) {
  return (await testApp().request(`/games/${gameId}`, { headers: { cookie } }, env)).text();
}

describe("試合の案内ページの「編集」ボタン", () => {
  it("世話人には「編集」ボタンを出し、編集の画面へ移れる", async () => {
    const id = await createGame(env.DB, PAST);
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
    expect(await pageOf(id, sewanin)).toContain(`<a href="/admin/games/${id}/edit" class="button secondary small">編集</a>`);
  });

  it("保護者には出さない", async () => {
    const id = await createGame(env.DB, PAST);
    const parent = await loginCookie(await makeGuardian(await makeFamily("おおの")));
    expect(await pageOf(id, parent)).not.toContain(`/admin/games/${id}/edit`);
  });

  it("試合の管理を使えない係（当番表係）には出さない", async () => {
    const id = await createGame(env.DB, PAST);
    const roster = await makeGuardian(await makeFamily("桜井"));
    await env.DB.prepare("UPDATE guardians SET job = 'roster' WHERE id = ?").bind(roster).run();
    expect(await pageOf(id, await loginCookie(roster))).not.toContain(`/admin/games/${id}/edit`);
  });

  it("管理の一覧に出ない過去の試合も、案内ページ → 編集 → 「この試合を消す」で消せる", async () => {
    const id = await createGame(env.DB, PAST);
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
    const edit = await (await testApp().request(`/admin/games/${id}/edit`, { headers: { cookie: sewanin } }, env)).text();
    expect(edit).toContain(`action="/admin/games/${id}/delete"`);
    await postForm(testApp(), `/admin/games/${id}/delete`, {}, sewanin);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM games").first<{ n: number }>())!.n).toBe(0);
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const FORM = {
  title: "〇〇区民大会",
  date: "2026-12-19",
  meet_time: "8:30",
  end_time: "",
  place: "〇〇区総合体育館",
  dress: "",
  items: "",
  notes: "",
  target_division: "all",
  grade_min: "1",
  grade_max: "4",
  deadline: "2026-12-12T20:00",
};

const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const sewaninCookie = async () => loginCookie(await makeGuardian(await makeFamily("平"), "sewanin"));

describe("試合の服装と持ち物の欄", () => {
  it("服装と持ち物は、1 行から始まって改行で広がる複数行の欄にする", async () => {
    const page = await get("/admin/games/new", await sewaninCookie());
    expect(page).toContain('<textarea name="dress" rows="1" class="grow">');
    expect(page).toContain('<textarea name="items" rows="1" class="grow">');
    expect(page).toContain('querySelectorAll("textarea.grow")');
    expect(page).toContain("textarea.grow { resize: none; overflow: hidden; }");
  });

  it("試合の名前と会場は、今までどおり 1 行の欄", async () => {
    const page = await get("/admin/games/new", await sewaninCookie());
    expect(page).toMatch(/<input name="title"[^>]*>/);
    expect(page).toMatch(/<input name="place"[^>]*>/);
  });

  it("改行して入れた服装と持ち物は、試合の画面で改行のとおりに出る", async () => {
    const cookie = await sewaninCookie();
    const res = await postForm(testApp(), "/admin/games", { ...FORM, dress: "白ユニフォーム\n緑のビブス", items: "水筒\nタオル" }, cookie);
    expect(res.status).toBe(302);
    const id = (await env.DB.prepare("SELECT id FROM games").first<{ id: number }>())!.id;
    const page = await get(`/games/${id}`, cookie);
    expect(page).toContain('<dd style="white-space: pre-wrap;">白ユニフォーム\n緑のビブス</dd>');
    expect(page).toContain('<dd style="white-space: pre-wrap;">水筒\nタオル</dd>');
  });

  it("直す画面では、保存した服装と持ち物が改行ごと欄に入る", async () => {
    const cookie = await sewaninCookie();
    await postForm(testApp(), "/admin/games", { ...FORM, dress: "白ユニフォーム\n緑のビブス" }, cookie);
    const id = (await env.DB.prepare("SELECT id FROM games").first<{ id: number }>())!.id;
    const page = await get(`/admin/games/${id}/edit`, cookie);
    expect(page).toContain('<textarea name="dress" rows="1" class="grow">白ユニフォーム\n緑のビブス</textarea>');
  });
});

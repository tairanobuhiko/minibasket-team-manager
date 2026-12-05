import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const FORM = { title: "体育館の使い方", body: "靴をそろえてください。", action: "publish" };
/** 投稿した日時（helpers の NOW）と、そのあとに直した日時 */
const POSTED = "2026/11/27(金) 12:00";
const LATER = new Date("2026-11-28T09:30:00Z");
const EDITED = "2026/11/28(土) 18:30";

async function setup() {
  const sakurai = await makeFamily("桜井");
  const nakajima = await makeFamily("中島");
  return {
    sakurai,
    nakajima,
    poster: await loginCookie(await makeGuardian(sakurai, "sewanin")),
    other: await loginCookie(await makeGuardian(nakajima, "sewanin")),
    parent: await loginCookie(await makeGuardian(await makeFamily("東野"))),
  };
}

const lastNoticeId = async () => (await env.DB.prepare("SELECT MAX(id) AS id FROM notices").first<{ id: number }>())!.id;
const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();

describe("お知らせの投稿者と更新者、その日時", () => {
  it("一覧の見出しは「お知らせ」（「世話人からの」を付けない）", async () => {
    const s = await setup();
    const page = await get("/notices", s.parent);
    expect(page).toContain("<h2>お知らせ</h2>");
    expect(page).not.toContain("世話人からのお知らせ");
  });

  it("投稿すると、本文の画面に投稿した家庭の表示名と投稿日時を出す。一度も直していなければ更新は出さない", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    const id = await lastNoticeId();
    const row = await env.DB.prepare("SELECT created_by_family_id AS c, updated_by_family_id AS u FROM notices").first();
    expect(row).toEqual({ c: s.sakurai, u: null });
    const page = await get(`/notices/${id}`, s.parent);
    expect(page).toContain(`<p class="muted">投稿: 桜井 ${POSTED}</p>`);
    expect(page).not.toContain("更新:");
    // 日付だけの短い形は、本文の画面には出さない（一覧はそのまま）
    expect(page).not.toContain('<p class="muted">11/27(金)');
    expect(await get("/notices", s.parent)).toContain("11/27(金)");
  });

  it("下書きで保存しても、投稿した家庭を記録する", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", { ...FORM, action: "draft" }, s.poster);
    expect(await get(`/notices/${await lastNoticeId()}`, s.poster)).toContain(`<p class="muted">投稿: 桜井 ${POSTED}</p>`);
  });

  it("公開のあとに別の世話人が直すと、更新者としてその家庭の表示名と更新日時を、次の行に出す", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    const id = await lastNoticeId();
    await postForm(testApp(LATER), `/notices/${id}`, { ...FORM, body: "靴をそろえて入ってください。" }, s.other);
    expect(await get(`/notices/${id}`, s.parent)).toContain(`<p class="muted">投稿: 桜井 ${POSTED}<br/>更新: 中島 ${EDITED}</p>`);
  });

  it("投稿した家庭が自分で直しても、更新者を出す", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    const id = await lastNoticeId();
    await postForm(testApp(LATER), `/notices/${id}`, FORM, s.poster);
    expect(await get(`/notices/${id}`, s.parent)).toContain(`<p class="muted">投稿: 桜井 ${POSTED}<br/>更新: 桜井 ${EDITED}</p>`);
  });

  it("「未読に戻さずに保存」でも、更新者を記録する", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    const id = await lastNoticeId();
    await postForm(testApp(LATER), `/notices/${id}`, { ...FORM, action: "publish_keep" }, s.other);
    expect(await get(`/notices/${id}`, s.parent)).toContain(`<p class="muted">投稿: 桜井 ${POSTED}<br/>更新: 中島 ${EDITED}</p>`);
  });

  it("下書きで直してから公開したときは、公開の日時を投稿日時にし、更新は出さない", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", { ...FORM, action: "draft" }, s.poster);
    const id = await lastNoticeId();
    await postForm(testApp(LATER), `/notices/${id}`, FORM, s.other);
    const page = await (await testApp(LATER).request(`/notices/${id}`, { headers: { cookie: s.parent } }, env)).text();
    expect(page).toContain(`<p class="muted">投稿: 桜井 ${EDITED}</p>`);
    expect(page).not.toContain("更新:");
  });

  it("一覧のカードには投稿者を出さない", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    expect(await get("/notices", s.parent)).not.toContain("投稿: ");
  });

  it("記録がない今までのお知らせは、投稿者の名前を出さずに投稿日時だけを出して開ける", async () => {
    const s = await setup();
    await env.DB.prepare("INSERT INTO notices (title, body, created_at, updated_at) VALUES ('前からのお知らせ', '', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')").run();
    const res = await testApp().request(`/notices/${await lastNoticeId()}`, { headers: { cookie: s.parent } }, env);
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(page).toContain('<p class="muted">投稿: 2026/11/1(日) 09:00</p>');
    expect(page).not.toContain("更新:");
  });

  it("家庭を消しても、お知らせは残り、その家庭の名前は出さない", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", FORM, s.poster);
    const id = await lastNoticeId();
    await postForm(testApp(LATER), `/notices/${id}`, FORM, s.other);
    await env.DB.prepare("DELETE FROM families WHERE id = ?").bind(s.nakajima).run();
    const page = await get(`/notices/${id}`, s.parent);
    expect(page).toContain(`<p class="muted">投稿: 桜井 ${POSTED}<br/>更新: ${EDITED}</p>`);
    expect(page).not.toContain("更新: 中島");
    expect((await env.DB.prepare("SELECT updated_by_family_id AS u FROM notices").first())!.u).toBeNull();
  });
});

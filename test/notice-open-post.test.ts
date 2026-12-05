import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const post = (path: string, fields: Record<string, string>, cookie: string) => postForm(testApp(), path, fields, cookie);
const noticeId = async (title: string) => (await env.DB.prepare("SELECT id FROM notices WHERE title = ?").bind(title).first<{ id: number }>())!.id;
const noticeCount = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM notices").first<{ n: number }>())!.n;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]);

/** 桜井（母と父）が投稿する家庭。中島はほかの家庭。世話人はたいら */
async function setup() {
  const sakurai = await makeFamily("桜井");
  const nakajima = await makeFamily("中島");
  return {
    sakurai,
    mother: await loginCookie(await makeGuardian(sakurai)),
    father: await loginCookie(await makeGuardian(sakurai)),
    nakajima: await loginCookie(await makeGuardian(nakajima)),
    sewanin: await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin")),
  };
}

/** 桜井の母が投稿したお知らせ */
async function posted(s: Awaited<ReturnType<typeof setup>>, action = "publish") {
  await post("/notices", { title: "体育館の使い方", body: "靴をそろえてください。", action }, s.mother);
  return noticeId("体育館の使い方");
}

describe("だれでも投稿できる", () => {
  it("お知らせの画面に「新しく投稿する」があり、保護者も入力画面を開ける", async () => {
    const s = await setup();
    expect(mainOf(await text("/notices", s.nakajima))).toContain('<a class="button" href="/notices/new">新しく投稿する</a>');
    const res = await get("/notices/new", s.nakajima);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<form method="post" action="/notices#notice-error">');
  });

  it("保護者が投稿すると、投稿した家庭を記録して本文の画面に移る", async () => {
    const s = await setup();
    const res = await post("/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.mother);
    const id = await noticeId("体育館の使い方");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    const n = await env.DB.prepare("SELECT created_by_family_id AS f FROM notices").first<{ f: number }>();
    expect(n!.f).toBe(s.sakurai);
  });

  it("保護者も画像を載せられる。入力画面の送り先も /notices/images", async () => {
    const s = await setup();
    expect(await text("/notices/new", s.nakajima)).toContain('data-notice-image-upload="/notices/images"');
    const body = new FormData();
    body.append("image", new File([JPEG], "image.jpg", { type: "image/jpeg" }));
    const res = await testApp().request("/notices/images", { method: "POST", headers: { origin: "https://minibasket.example", cookie: s.nakajima }, body }, env);
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^!\[\]\(\/notices\/images\/\d+\)$/);
  });
});

describe("編集と削除は、投稿した家庭の人と世話人だけ", () => {
  it("投稿した家庭の人（同じ家庭のもう 1 人も）には、本文の画面に「編集」が出て、直せる", async () => {
    const s = await setup();
    const id = await posted(s);
    for (const cookie of [s.mother, s.father]) {
      expect(mainOf(await text(`/notices/${id}`, cookie))).toContain(`<a href="/notices/${id}/edit" class="button secondary">編集</a>`);
      expect((await get(`/notices/${id}/edit`, cookie)).status).toBe(200);
    }
    const res = await post(`/notices/${id}`, { title: "体育館の使い方", body: "父が直した", action: "publish_keep" }, s.father);
    expect(res.headers.get("location")).toBe(`/notices/${id}`);
    expect((await env.DB.prepare("SELECT body FROM notices").first<{ body: string }>())!.body).toBe("父が直した");
  });

  it("ほかの家庭には「編集」が出ず、入力画面も、保存も、削除も断る", async () => {
    const s = await setup();
    const id = await posted(s);
    expect(mainOf(await text(`/notices/${id}`, s.nakajima))).not.toContain(`/notices/${id}/edit`);
    expect((await get(`/notices/${id}/edit`, s.nakajima)).status).toBe(403);
    expect((await post(`/notices/${id}`, { title: "書きかえ", body: "", action: "publish" }, s.nakajima)).status).toBe(403);
    expect((await post(`/notices/${id}/delete`, {}, s.nakajima)).status).toBe(403);
    expect((await env.DB.prepare("SELECT title FROM notices").first<{ title: string }>())!.title).toBe("体育館の使い方");
  });

  it("投稿した家庭の人は消せる。消すとお知らせの一覧に戻る", async () => {
    const s = await setup();
    const id = await posted(s);
    const res = await post(`/notices/${id}/delete`, {}, s.father);
    expect(res.headers.get("location")).toBe("/notices");
    expect(await noticeCount()).toBe(0);
  });

  it("世話人は、ほかの家庭のお知らせも直せて、消せる", async () => {
    const s = await setup();
    const id = await posted(s);
    expect(mainOf(await text(`/notices/${id}`, s.sewanin))).toContain(`/notices/${id}/edit`);
    expect((await post(`/notices/${id}`, { title: "世話人が直した", body: "", action: "publish_keep" }, s.sewanin)).status).toBe(302);
    expect((await post(`/notices/${id}/delete`, {}, s.sewanin)).status).toBe(302);
    expect(await noticeCount()).toBe(0);
  });

  it("投稿した家庭の記録がないお知らせは、世話人だけが直せる", async () => {
    const s = await setup();
    await env.DB.prepare("INSERT INTO notices (title, created_at, updated_at) VALUES ('前からあるお知らせ', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z')").run();
    const id = await noticeId("前からあるお知らせ");
    expect((await get(`/notices/${id}/edit`, s.mother)).status).toBe(403);
    expect((await get(`/notices/${id}/edit`, s.sewanin)).status).toBe(200);
  });
});

describe("既読状況は本文の画面に出す", () => {
  it("既読の家庭の数はだれでも見られる。家庭の名前は、投稿した家庭の人と世話人だけに出す", async () => {
    const s = await setup();
    const id = await posted(s);
    // 桜井、中島、たいらの 3 家庭とも開いたあと
    for (const cookie of [s.nakajima, s.mother, s.sewanin]) await get(`/notices/${id}`, cookie);
    for (const cookie of [s.nakajima, s.mother, s.sewanin]) {
      expect(mainOf(await text(`/notices/${id}`, cookie))).toContain("既読 3 / 3 家庭");
    }
    expect(mainOf(await text(`/notices/${id}`, s.nakajima))).not.toContain("既読の家庭</h2>");
    for (const cookie of [s.mother, s.sewanin]) {
      const page = mainOf(await text(`/notices/${id}`, cookie));
      expect(page).toContain("<h2>既読の家庭</h2>");
      expect(page).toContain('<span class="chip">中島</span>');
    }
  });
});

describe("下書きと予約中", () => {
  it("お知らせの画面の「下書きと予約中」の欄には、投稿した家庭の人と世話人にだけ出す", async () => {
    const s = await setup();
    const id = await posted(s, "draft");
    for (const cookie of [s.father, s.sewanin]) {
      const page = mainOf(await text("/notices", cookie));
      expect(page).toContain("<h2>下書きと予約中</h2>");
      expect(page).toContain(`<a href="/notices/${id}" class="list-row">`);
    }
    const other = mainOf(await text("/notices", s.nakajima));
    expect(other).not.toContain("下書きと予約中");
    expect(other).not.toContain("体育館の使い方");
  });

  it("ほかの家庭は、下書きの本文の画面も画像も開けない", async () => {
    const s = await setup();
    const body = new FormData();
    body.append("image", new File([JPEG], "image.jpg", { type: "image/jpeg" }));
    const snippet = await (await testApp().request("/notices/images", { method: "POST", headers: { origin: "https://minibasket.example", cookie: s.mother }, body }, env)).text();
    await post("/notices", { title: "会場の地図", body: snippet, action: "draft" }, s.mother);
    const id = await noticeId("会場の地図");
    const img = snippet.match(/\/notices\/images\/\d+/)![0];
    expect((await get(`/notices/${id}`, s.nakajima)).status).toBe(404);
    expect((await get(img, s.nakajima)).status).toBe(404);
    expect((await get(`/notices/${id}`, s.father)).status).toBe(200);
    expect((await get(img, s.father)).status).toBe(200);
  });
});

describe("管理タブのお知らせの投稿はなくす", () => {
  it("管理のメニューに出さず、前の URL はお知らせの画面に移す", async () => {
    const s = await setup();
    expect(mainOf(await text("/admin", s.sewanin))).not.toContain("/admin/notices");
    const res = await get("/admin/notices", s.sewanin);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/notices");
  });
});

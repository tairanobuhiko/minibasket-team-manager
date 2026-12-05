import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0012_guardians_job.sql?raw";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const jobOf = async (id: number) =>
  (await env.DB.prepare("SELECT job FROM guardians WHERE id = ?").bind(id).first<{ job: string | null }>())!.job;

/** 当番表係の保護者を作る */
async function makeRoster(familyId: number): Promise<number> {
  const id = await makeGuardian(familyId);
  await env.DB.prepare("UPDATE guardians SET job = 'roster' WHERE id = ?").bind(id).run();
  return id;
}

const ROW = "12/5,12:00,14:45,みなみ小,合同,桜井,中島,,,,";
const PRACTICE = {
  date: "2026-12-05",
  start_time: "13:00",
  end_time: "14:45",
  place: "みなみ小",
  division: "all",
  duty1_family_id: "",
  duty2_family_id: "",
  bag: "none",
  bag_pickup_place: "",
  bag_pickup_date: "",
  memo: "",
};

describe("当番表係が使える画面", () => {
  it("管理タブが出て、右上の名前の横に当番表係のバッジが出る", async () => {
    const page = await (await get("/", await loginCookie(await makeRoster(await makeFamily("桜井"))))).text();
    expect(page).toContain('href="/admin"');
    expect(page).toContain('<span class="who-name">桜井 さん</span><span class="chip">当番表係</span>');
  });

  it("管理のメニューには「練習と当番の登録」だけを出す", async () => {
    const res = await get("/admin", await loginCookie(await makeRoster(await makeFamily("桜井"))));
    expect(res.status).toBe(200);
    const page = mainOf(await res.text());
    expect(page).toContain("<h1>管理（当番表係）</h1>");
    expect(page).toContain('href="/admin/practices"');
    for (const href of ["/admin/families", "/admin/games", "/admin/videos", "/admin/notices"]) {
      expect(page).not.toContain(`href="${href}"`);
    }
  });

  it("当番表の貼り付け、1 枠ずつの追加、1 枠の直しができる", async () => {
    const cookie = await loginCookie(await makeRoster(await makeFamily("桜井")));
    await makeFamily("中島");
    const app = testApp();
    const pasted = await postForm(app, "/admin/practices/paste", { year: "2026", rows: ROW }, cookie);
    expect(await pasted.text()).toContain("1 件登録しました");
    const added = await postForm(app, "/admin/practices", { ...PRACTICE, date: "2026-12-12" }, cookie);
    expect(added.status).toBe(302);
    const id = (await env.DB.prepare("SELECT id FROM practices WHERE date = '2026-12-05'").first<{ id: number }>())!.id;
    expect((await app.request(`/admin/practices/${id}`, { headers: { cookie } }, env)).status).toBe(200);
    await postForm(app, `/admin/practices/${id}`, { ...PRACTICE, memo: "時間変更" }, cookie);
    const row = await env.DB.prepare("SELECT start_time, memo FROM practices WHERE id = ?").bind(id).first();
    expect(row).toEqual({ start_time: "13:00", memo: "時間変更" });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM practices").first<{ n: number }>())!.n).toBe(2);
  });

  it("ほかの管理の画面は開けない（403）", async () => {
    const cookie = await loginCookie(await makeRoster(await makeFamily("桜井")));
    for (const path of ["/admin/families", "/admin/games", "/admin/videos"]) {
      expect((await get(path, cookie)).status, path).toBe(403);
    }
  });

  it("自分を世話人にしたり、係を変えたりはできない", async () => {
    const r = await makeRoster(await makeFamily("桜井"));
    const cookie = await loginCookie(r);
    expect((await postForm(testApp(), `/admin/guardians/${r}/role`, { role: "sewanin" }, cookie)).status).toBe(403);
    expect((await postForm(testApp(), `/admin/guardians/${r}/job`, { job: "none" }, cookie)).status).toBe(403);
    const row = await env.DB.prepare("SELECT role, job FROM guardians WHERE id = ?").bind(r).first();
    expect(row).toEqual({ role: "parent", job: "roster" });
  });

  it("ほかの家庭の当番は、代わりに交代できない", async () => {
    const sakurai = await makeFamily("桜井");
    const nakajima = await makeFamily("中島");
    const higashino = await makeFamily("東野");
    const p = await env.DB.prepare(
      "INSERT INTO practices (date, start_time, end_time, place, division, duty1_family_id) VALUES ('2026-12-05', '12:00', '14:45', 'みなみ小', 'all', ?) RETURNING id",
    )
      .bind(nakajima)
      .first<{ id: number }>();
    const res = await postForm(testApp(), `/practices/${p!.id}/swap`, { slot: "1", to_family_id: String(higashino) }, await loginCookie(await makeRoster(sakurai)));
    expect(res.status).toBe(403);
    const row = await env.DB.prepare("SELECT duty1_family_id AS d FROM practices WHERE id = ?").bind(p!.id).first<{ d: number }>();
    expect(row!.d).toBe(nakajima);
  });

  it("下書きのお知らせは、保護者と同じく開けない", async () => {
    const n = await env.DB.prepare(
      "INSERT INTO notices (title, body, created_at, updated_at, draft, published_at) VALUES ('下書き', '', '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z', 1, NULL) RETURNING id",
    ).first<{ id: number }>();
    expect((await get(`/notices/${n!.id}`, await loginCookie(await makeRoster(await makeFamily("桜井"))))).status).toBe(404);
  });

  it("運用手順書を開けて、家庭タブにリンクが出る", async () => {
    const cookie = await loginCookie(await makeRoster(await makeFamily("桜井")));
    expect((await get("/manuals/sewanin.pdf", cookie)).status).toBe(200);
    expect(mainOf(await (await get("/family", cookie)).text())).toContain('href="/manuals/sewanin.pdf"');
  });
});

describe("係のない保護者は今までどおり", () => {
  it("管理タブは出ず、管理の画面も練習の登録も開けない", async () => {
    const cookie = await loginCookie(await makeGuardian(await makeFamily("中島")));
    expect(await (await get("/", cookie)).text()).not.toContain('href="/admin"');
    expect((await get("/admin", cookie)).status).toBe(403);
    expect((await get("/admin/practices", cookie)).status).toBe(403);
  });
});

describe("世話人が当番表係を付ける・外す", () => {
  const setup = async () => {
    const s = await makeGuardian(await makeFamily("たいら"), "sewanin");
    const f = await makeFamily("桜井");
    const g = await makeGuardian(f);
    return { s, f, g, cookie: await loginCookie(s) };
  };

  it("保護者の行に「当番表係にする」を出し、世話人の行には出さない", async () => {
    const { f, cookie } = await setup();
    await makeGuardian(f, "sewanin");
    const page = mainOf(await (await get(`/admin/families/${f}`, cookie)).text());
    expect(page.match(/当番表係にする/g)).toHaveLength(1);
  });

  it("当番表係にすると印が付き、外すと係なしに戻る", async () => {
    const { f, g, cookie } = await setup();
    const res = await postForm(testApp(), `/admin/guardians/${g}/job`, { job: "roster" }, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/admin/families/${f}`);
    expect(await jobOf(g)).toBe("roster");
    const page = mainOf(await (await get(`/admin/families/${f}`, cookie)).text());
    expect(page).toContain('<span class="chip">当番表係</span>');
    expect(page).toContain("当番表係を外す");
    await postForm(testApp(), `/admin/guardians/${g}/job`, { job: "none" }, cookie);
    expect(await jobOf(g)).toBeNull();
  });

  it("世話人には当番表係を付けられない", async () => {
    const { s, cookie } = await setup();
    expect((await postForm(testApp(), `/admin/guardians/${s}/job`, { job: "roster" }, cookie)).status).toBe(400);
    expect(await jobOf(s)).toBeNull();
  });

  it("知らない係の値は受け付けない", async () => {
    const { g, cookie } = await setup();
    expect((await postForm(testApp(), `/admin/guardians/${g}/job`, { job: "notices" }, cookie)).status).toBe(400);
    expect(await jobOf(g)).toBeNull();
  });

  it("当番表係を世話人にすると、係は外れる", async () => {
    const { cookie } = await setup();
    const r = await makeRoster(await makeFamily("東野"));
    await postForm(testApp(), `/admin/guardians/${r}/role`, { role: "sewanin" }, cookie);
    const row = await env.DB.prepare("SELECT role, job FROM guardians WHERE id = ?").bind(r).first();
    expect(row).toEqual({ role: "sewanin", job: null });
  });
});

describe("データベースの移行", () => {
  it("保護者の表は作り直さず、列を足すだけにする（ログイン状態と既読の記録を消さないため）", () => {
    const sql = migration.replace(/^\s*--.*$/gm, "");
    expect(sql).toMatch(/ALTER TABLE guardians ADD COLUMN job/);
    expect(sql).not.toMatch(/DROP|CREATE TABLE|DELETE/i);
  });

  it("今いる人は係なしで、決めた値のほかは入れられない", async () => {
    const g = await makeGuardian(await makeFamily("中島"));
    expect(await jobOf(g)).toBeNull();
    await expect(env.DB.prepare("UPDATE guardians SET job = 'notices' WHERE id = ?").bind(g).run()).rejects.toThrow();
  });
});

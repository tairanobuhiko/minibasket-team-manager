import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { setRole } from "../src/features/families/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const headerOf = (page: string) => page.slice(page.indexOf("<header>"), page.indexOf("</header>"));
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const markAppAdmin = (id: number) => env.DB.prepare("UPDATE guardians SET app_admin = 1 WHERE id = ?").bind(id).run();
const appAdminOf = async (id: number) =>
  (await env.DB.prepare("SELECT app_admin FROM guardians WHERE id = ?").bind(id).first<{ app_admin: number }>())!.app_admin;
/** 管理の家庭一覧の、その家庭の行 */
const listRowOf = (page: string, familyId: number) => {
  const start = page.indexOf(`href="/admin/families/${familyId}"`);
  return start < 0 ? "" : page.slice(start, page.indexOf("</a>", start));
};

/** 桜井（アプリ管理者 1 人）、中島（世話人 1 人）、東野（保護者 1 人） */
async function seed() {
  const sakurai = await makeFamily("桜井");
  const admin = await makeGuardian(sakurai, "sewanin");
  await markAppAdmin(admin);
  const nakajima = await makeFamily("中島");
  const sewanin = await makeGuardian(nakajima, "sewanin");
  const higashino = await makeFamily("東野");
  const parent = await makeGuardian(higashino);
  return {
    sakurai,
    admin,
    nakajima,
    sewanin,
    parent,
    adminCookie: await loginCookie(admin),
    sewaninCookie: await loginCookie(sewanin),
    parentCookie: await loginCookie(parent),
  };
}

describe("アプリ管理者の表示", () => {
  it("名前の横と管理の見出しに「アプリ管理者」と出す", async () => {
    const s = await seed();
    expect(headerOf(await text("/", s.adminCookie))).toContain('<span class="who-name">桜井 さん</span><span class="chip">アプリ管理者</span></a>');
    expect(mainOf(await text("/admin", s.adminCookie))).toContain("<h1>管理（アプリ管理者）</h1>");
  });

  it("印のない世話人は、今までどおり「世話人」と出す", async () => {
    const s = await seed();
    expect(headerOf(await text("/", s.sewaninCookie))).toContain('<span class="who-name">中島 さん</span><span class="chip">世話人</span></a>');
    expect(mainOf(await text("/admin", s.sewaninCookie))).toContain("<h1>管理（世話人）</h1>");
  });

  it("連絡先名簿で、アプリ管理者だけの家庭には「世話人」のバッジを出さない", async () => {
    const s = await seed();
    const page = mainOf(await text("/family/roster", s.parentCookie));
    expect(page).toContain('<h2 class="family-name">桜井</h2>');
    expect(page).toContain('<h2 class="family-name">中島<span class="chip">世話人</span></h2>');
  });

  it("アプリ管理者の家庭に印のない世話人もいれば、名簿に「世話人」のバッジを出す", async () => {
    const s = await seed();
    await makeGuardian(s.sakurai, "sewanin");
    const page = mainOf(await text("/family/roster", s.parentCookie));
    expect(page).toContain('<h2 class="family-name">桜井<span class="chip">世話人</span></h2>');
  });

  it("管理の家庭一覧で、アプリ管理者だけの家庭には「世話人」のバッジを出さない", async () => {
    const s = await seed();
    const page = await text("/admin/families", s.sewaninCookie);
    expect(listRowOf(page, s.sakurai)).not.toContain("世話人");
    expect(listRowOf(page, s.nakajima)).toContain('<span class="chip">世話人</span>');
  });

  it("管理の家庭の詳細で、役割を「アプリ管理者」と出す", async () => {
    const s = await seed();
    const page = mainOf(await text(`/admin/families/${s.sakurai}`, s.sewaninCookie));
    expect(page).toContain('<span class="chip">アプリ管理者</span>');
    expect(page).not.toContain('<span class="chip">世話人</span>');
    expect(page).toContain("保護者に戻す");
  });
});

describe("アプリ管理者の権限", () => {
  it("世話人と同じく、管理のすべての画面を開ける", async () => {
    const s = await seed();
    for (const path of ["/admin/families", "/admin/practices", "/admin/games", "/admin/videos"]) {
      expect((await get(path, s.adminCookie)).status).toBe(200);
    }
  });

  it("世話人でない人に印が付いていても、何も変わらない（呼び名も出さず、管理の画面も開けない）", async () => {
    const s = await seed();
    await markAppAdmin(s.parent);
    const parentCookie = await loginCookie(s.parent);
    const header = headerOf(await text("/", parentCookie));
    expect(header).toContain('<span class="who-name">東野 さん</span></a>');
    expect(header).not.toContain("アプリ管理者");
    expect((await get("/admin/families", parentCookie)).status).toBe(403);
    expect(mainOf(await text("/family/roster", s.sewaninCookie))).toContain('<h2 class="family-name">東野</h2>');
  });
});

describe("アプリ管理者の印の付け外し", () => {
  it("「保護者に戻す」を押すと印も外れ、もう一度「世話人にする」を押すと「世話人」と出る", async () => {
    const s = await seed();
    await postForm(testApp(), `/admin/guardians/${s.admin}/role`, { role: "parent" }, s.sewaninCookie);
    expect(await appAdminOf(s.admin)).toBe(0);
    expect(headerOf(await text("/", s.adminCookie))).not.toContain('class="chip"');
    await postForm(testApp(), `/admin/guardians/${s.admin}/role`, { role: "sewanin" }, s.sewaninCookie);
    expect(headerOf(await text("/", s.adminCookie))).toContain('<span class="chip">世話人</span>');
  });

  it("世話人が 0 人にならないようにする仕組みでは、アプリ管理者も世話人として数える", async () => {
    const s = await seed();
    await setRole(env.DB, s.sewanin, "parent");
    expect(await setRole(env.DB, s.admin, "parent")).toBe("last-sewanin");
    expect(await appAdminOf(s.admin)).toBe(1);
  });
});

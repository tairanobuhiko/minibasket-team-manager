import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { removeGuardian, setRole } from "../src/features/families/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

async function sewaninCookie() {
  const f = await makeFamily("せわにん");
  return loginCookie(await makeGuardian(f, "sewanin"));
}

describe("家庭と子どもの管理", () => {
  it("世話人は家庭を作り、今の学年で子どもを登録でき、卒団年度が入る", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const created = await postForm(app, "/admin/families", { display_name: "たいら" }, cookie);
    expect(created.status).toBe(302);
    const f = await env.DB.prepare("SELECT id FROM families WHERE display_name = 'たいら'").first<{ id: number }>();
    expect(created.headers.get("location")).toBe(`/admin/families/${f!.id}`);
    await postForm(app, `/admin/families/${f!.id}/children`, { name_kana: "たいら もり", gender: "girl", grade: "4" }, cookie);
    const c = await env.DB.prepare("SELECT name_kana, gender, graduation_year FROM children").first();
    expect(c).toEqual({ name_kana: "たいら もり", gender: "girl", graduation_year: 2028 });
    const page = await (await app.request(`/admin/families/${f!.id}`, { headers: { cookie } }, env)).text();
    expect(page).toContain("たいら もり");
    expect(page).toContain("4年");
  });

  it("漢字の名前は登録できず、理由を表示する", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const f = await makeFamily("たいら");
    const res = await postForm(app, `/admin/families/${f}/children`, { name_kana: "平もり", gender: "girl", grade: "4" }, cookie);
    expect(await res.text()).toContain("名前はひらがなかカタカナで入れてください");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM children").first<{ n: number }>())!.n).toBe(0);
  });

  it("学年が 1〜6 以外なら登録できない", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const f = await makeFamily("たいら");
    const res = await postForm(app, `/admin/families/${f}/children`, { name_kana: "たいら もり", gender: "girl", grade: "7" }, cookie);
    expect(await res.text()).toContain("学年は 1〜6 から選んでください");
  });

  it("同じ表示名の家庭は作れず、理由を表示する", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    await makeFamily("おおの");
    const res = await postForm(app, "/admin/families", { display_name: "おおの" }, cookie);
    expect(await res.text()).toContain("同じ名前の家庭があります");
  });

  it("家庭を削除すると子どもも消える", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const f = await makeFamily("たいら");
    await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const confirm = await app.request(`/admin/families/${f}/delete`, { headers: { cookie } }, env);
    expect(await confirm.text()).toContain("この家庭と子ども、回答をすべて消します");
    await postForm(app, `/admin/families/${f}/delete`, {}, cookie);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM children").first<{ n: number }>())!.n).toBe(0);
  });

  it("招待 URL は発行したときだけ表示される", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const f = await makeFamily("たいら");
    const issued = await (await postForm(app, `/admin/families/${f}/invites`, {}, cookie)).text();
    expect(issued).toContain("https://minibasket.example/invite/");
    expect(issued).toContain("14 日で使えなくなります");
    const page = await (await app.request(`/admin/families/${f}`, { headers: { cookie } }, env)).text();
    expect(page).not.toContain("https://minibasket.example/invite/");
  });

  it("保護者は家庭を作れない", async () => {
    const g = await makeGuardian(await makeFamily("たいら"));
    const res = await postForm(testApp(), "/admin/families", { display_name: "x" }, await loginCookie(g));
    expect(res.status).toBe(403);
  });
});

describe("世話人の任命", () => {
  it("最後の世話人は保護者に戻せないし、解除もできない", async () => {
    const s = await makeGuardian(await makeFamily("たいら"), "sewanin");
    expect(await setRole(env.DB, s, "parent")).toBe("last-sewanin");
    expect(await removeGuardian(env.DB, s)).toBe("last-sewanin");
    await makeGuardian(await makeFamily("おおの"), "sewanin");
    expect(await setRole(env.DB, s, "parent")).toBe("ok");
  });

  it("画面から最後の世話人を外そうとすると理由を表示する", async () => {
    const f = await makeFamily("たいら");
    const s = await makeGuardian(f, "sewanin");
    const res = await postForm(testApp(), `/admin/guardians/${s}/role`, { role: "parent" }, await loginCookie(s));
    expect(await res.text()).toContain("世話人が 1 人もいなくなるため");
  });

  it("世話人は保護者を世話人にできる", async () => {
    const s = await makeGuardian(await makeFamily("せわにん"), "sewanin");
    const f = await makeFamily("たいら");
    const g = await makeGuardian(f);
    await postForm(testApp(), `/admin/guardians/${g}/role`, { role: "sewanin" }, await loginCookie(s));
    expect((await env.DB.prepare("SELECT role FROM guardians WHERE id = ?").bind(g).first())!.role).toBe("sewanin");
  });
});

describe("自分の家庭", () => {
  it("自分の家庭の子どもと学年が見える", async () => {
    const f = await makeFamily("たいら");
    await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const g = await makeGuardian(f);
    const page = await (await testApp().request("/family", { headers: { cookie: await loginCookie(g) } }, env)).text();
    expect(page).toContain("たいら もり");
    expect(page).toContain("4年");
  });

  it("保護者は自分の家庭の子にだけ毎週の休みを設定できる", async () => {
    const mine = await makeFamily("たいら");
    const other = await makeFamily("おおの");
    const myChild = await makeChild(mine, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const otherChild = await makeChild(other, { nameKana: "おおの けん", gender: "boy", graduationYear: 2027 });
    const cookie = await loginCookie(await makeGuardian(mine));
    const app = testApp();
    const ng = await postForm(app, `/family/children/${otherChild}/offs`, { weekday: "1" }, cookie);
    expect(ng.status).toBe(403);
    await postForm(app, `/family/children/${myChild}/offs`, { weekday: ["1", "6"] }, cookie);
    const rows = await env.DB.prepare("SELECT weekday FROM child_off_weekdays WHERE child_id = ? ORDER BY weekday")
      .bind(myChild)
      .all<{ weekday: number }>();
    expect(rows.results.map((r) => r.weekday)).toEqual([1, 6]);
    await postForm(app, `/family/children/${myChild}/offs`, {}, cookie);
    const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM child_off_weekdays").first<{ n: number }>();
    expect(after!.n).toBe(0);
  });
});

describe("レビュー指摘の修正", () => {
  it("最後の世話人の家庭は削除できない", async () => {
    const f = await makeFamily("たいら");
    const s = await makeGuardian(f, "sewanin");
    const res = await postForm(testApp(), `/admin/families/${f}/delete`, {}, await loginCookie(s));
    expect(await res.text()).toContain("世話人が 1 人もいなくなるため");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM families").first<{ n: number }>())!.n).toBe(1);
  });

  it("ほかに世話人がいれば、世話人の家庭も削除できる", async () => {
    const f = await makeFamily("たいら");
    await makeGuardian(f, "sewanin");
    const other = await makeGuardian(await makeFamily("おおの"), "sewanin");
    await postForm(testApp(), `/admin/families/${f}/delete`, {}, await loginCookie(other));
    expect(await env.DB.prepare("SELECT id FROM families WHERE id = ?").bind(f).first()).toBeNull();
  });

  it("新 1 年生（4 月から 1 年）を登録でき、入団前と表示される", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const f = await makeFamily("たいら");
    await postForm(app, `/admin/families/${f}/children`, { name_kana: "たいら やま", gender: "girl", grade: "0" }, cookie);
    const c = await env.DB.prepare("SELECT graduation_year FROM children").first();
    expect(c!.graduation_year).toBe(2032);
    const page = await (await app.request(`/admin/families/${f}`, { headers: { cookie } }, env)).text();
    expect(page).toContain("入団前");
    expect(page).toContain("新1年生（4月から1年）");
  });

  it("入力欄の例は架空の名前を使う", async () => {
    const app = testApp();
    const cookie = await sewaninCookie();
    const list = await (await app.request("/admin/families", { headers: { cookie } }, env)).text();
    expect(list).toContain("「大野（く）」のように区別");
    expect(list).not.toContain("（茉）");
    const taken = await (await postForm(app, "/admin/families", { display_name: "せわにん" }, cookie)).text();
    expect(taken).toContain("大野（く）のように区別してください");
    const f = await makeFamily("たいら");
    const detail = await (await app.request(`/admin/families/${f}`, { headers: { cookie } }, env)).text();
    expect(detail).toContain('placeholder="なかじま しょう"');
    expect(detail).not.toContain("たいら もり");
  });
});

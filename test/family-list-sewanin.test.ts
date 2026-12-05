import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

/** 家庭の一覧のうち、その家庭へのリンクの行 */
function rowOf(html: string, familyId: number): string {
  const m = html.match(new RegExp(`<a href="/admin/families/${familyId}" class="list-row"[^>]*>([\\s\\S]*?)</a>`));
  if (!m) throw new Error(`家庭 ${familyId} の行がない`);
  return m[1];
}

describe("家庭の一覧の世話人チップ", () => {
  async function page() {
    const nakajima = await makeFamily("中島");
    await makeGuardian(nakajima, "sewanin");
    // 保護者が 2 人いて、1 人だけ世話人
    const sakurai = await makeFamily("桜井");
    await makeGuardian(sakurai, "parent");
    await makeGuardian(sakurai, "sewanin");
    // 保護者だけ
    const higashino = await makeFamily("東野");
    await makeGuardian(higashino, "parent");
    // まだだれもログインしていない
    const oono = await makeFamily("おおの");
    // 当番表係は世話人ではない
    const taira = await makeFamily("たいら");
    const roster = await makeGuardian(taira, "parent");
    await env.DB.prepare("UPDATE guardians SET job = 'roster' WHERE id = ?").bind(roster).run();
    // 世話人のいるコーチの家庭
    const coach = await makeFamily("コーチ中島");
    await env.DB.prepare("UPDATE families SET kind = 'coach' WHERE id = ?").bind(coach).run();
    await makeGuardian(coach, "sewanin");

    const cookie = await loginCookie(await makeGuardian(nakajima, "sewanin"));
    const html = await (await testApp().request("/admin/families", { headers: { cookie } }, env)).text();
    return { html, nakajima, sakurai, higashino, oono, taira, coach };
  }

  it("世話人のいる家庭の行に「世話人」のチップを出す", async () => {
    const { html, nakajima } = await page();
    expect(rowOf(html, nakajima)).toContain('<span class="chip">世話人</span>');
  });

  it("保護者が 2 人いて 1 人だけ世話人の家庭にも出す", async () => {
    const { html, sakurai } = await page();
    expect(rowOf(html, sakurai)).toContain('<span class="chip">世話人</span>');
  });

  it("世話人のいない家庭（保護者だけ、だれもいない、当番表係だけ）には出さない", async () => {
    const { html, higashino, oono, taira } = await page();
    for (const id of [higashino, oono, taira]) expect(rowOf(html, id)).not.toContain("世話人");
  });

  it("コーチの家庭は「コーチ」のあとに「世話人」を出す", async () => {
    const { html, coach } = await page();
    const row = rowOf(html, coach);
    expect(row).toContain('<span class="chip">世話人</span>');
    expect(row.indexOf("コーチ</span>")).toBeLessThan(row.indexOf("世話人</span>"));
  });

  it("チップは名前の横ではなく、右側の「子ども 何人」の手前にまとめて置く（チップの右端がそろう）", async () => {
    const { html, sakurai } = await page();
    expect(rowOf(html, sakurai)).toBe(
      '<span>桜井</span><span class="row-end"><span class="chip">世話人</span><span class="muted count">子ども 0人</span></span>',
    );
  });

  it("コーチの家庭も「子ども 何人」の場所を空けておき、チップの位置をほかの行とそろえる", async () => {
    const { html, coach } = await page();
    expect(rowOf(html, coach)).toBe(
      '<span>コーチ中島</span><span class="row-end"><span class="chip">コーチ</span><span class="chip">世話人</span><span class="muted count"></span></span>',
    );
  });

  it("家庭を探す欄の検索用の文字には「世話人」を入れない", async () => {
    const { html } = await page();
    expect(html).not.toMatch(/data-search="[^"]*世話人/);
  });
});

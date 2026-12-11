import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { consumeInviteAndLink, issueInvite, findUsableInvite, removeGuardian, setFamilyKind, setLineDisplayName } from "../src/features/families/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const get = (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const familyPage = async (cookie: string) => mainOf(await (await get("/family", cookie)).text());
const rosterPage = async (cookie: string) => mainOf(await (await get("/family/roster", cookie)).text());
/** 名簿の家庭のカード（家庭の見出しから、次の家庭の見出しまで） */
const cardOf = (page: string, family: string) => {
  const start = page.indexOf(`<h2 class="family-name">${family}`);
  const next = page.indexOf('<h2 class="family-name">', start + 1);
  return start < 0 ? "" : page.slice(start, next < 0 ? undefined : next);
};
const setMain = (guardianId: number, cookie: string) => postForm(testApp(), "/family/main-contact", { guardian_id: String(guardianId) }, cookie);
const ALERT = '<div class="warn" id="main-contact-alert">';

/** 桜井（母と父の 2 人）、中島（1 人） */
async function seed() {
  const sakurai = await makeFamily("桜井");
  const mother = await makeGuardian(sakurai);
  const father = await makeGuardian(sakurai);
  await setLineDisplayName(env.DB, mother, "さくらい母");
  await setLineDisplayName(env.DB, father, "さくらい父");
  const nakajima = await makeFamily("中島");
  const solo = await makeGuardian(nakajima);
  await setLineDisplayName(env.DB, solo, "なかじま");
  return { sakurai, mother, father, nakajima, solo, motherCookie: await loginCookie(mother), fatherCookie: await loginCookie(father) };
}

describe("家庭タブでメイン窓口を決める", () => {
  it("保護者が 2 人以上いて決まっていない家庭は、家庭タブの上に注意を出し、保護者を選ぶ欄を出す", async () => {
    const s = await seed();
    const page = await familyPage(s.motherCookie);
    expect(page).toContain(ALERT);
    expect(page.indexOf(ALERT)).toBeLessThan(page.indexOf("連絡先名簿を見る"));
    expect(page).toContain("メイン窓口が決まっていません");
    expect(page).toContain("<p>保護者が 2 人います。ほかの家庭の保護者が連絡先名簿で誰に連絡すればよいか分かるよう、メイン窓口の人を決めてください。</p>");
    expect(page).toContain('<a href="#main-contact" class="button">メイン窓口を決める</a>');
    expect(page).toContain('<form method="post" action="/family/main-contact"');
    expect(page).toMatch(new RegExp(`<input type="radio" name="guardian_id" value="${s.mother}"/>さくらい母（あなた）`));
    expect(page).toMatch(new RegExp(`<input type="radio" name="guardian_id" value="${s.father}"/>さくらい父`));
  });

  it("保護者が 1 人の家庭には、注意も選ぶ欄も出さない", async () => {
    const s = await seed();
    const page = await familyPage(await loginCookie(s.solo));
    expect(page).not.toContain(ALERT);
    expect(page).not.toContain("/family/main-contact");
  });

  it("コーチの家庭には、保護者が 2 人いても注意も選ぶ欄も出さない（名簿に載らないため）", async () => {
    const coach = await makeFamily("東野");
    await setFamilyKind(env.DB, coach, "coach");
    const g = await makeGuardian(coach);
    await makeGuardian(coach);
    const page = await familyPage(await loginCookie(g));
    expect(page).not.toContain(ALERT);
    expect(page).not.toContain("/family/main-contact");
  });

  it("選んで保存すると家庭タブに戻り、注意が消えて、選んだ人に印が付く", async () => {
    const s = await seed();
    const res = await setMain(s.father, s.motherCookie);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/family");
    const page = await familyPage(s.motherCookie);
    expect(page).not.toContain(ALERT);
    expect(page).toMatch(new RegExp(`<input type="radio" name="guardian_id" value="${s.father}" checked=""/>さくらい父`));
  });

  it("家庭のほかの保護者も選び直せる", async () => {
    const s = await seed();
    await setMain(s.father, s.motherCookie);
    await setMain(s.mother, s.fatherCookie);
    const page = await familyPage(s.fatherCookie);
    expect(page).toMatch(new RegExp(`value="${s.mother}" checked=""/>さくらい母`));
  });

  it("ほかの家庭の保護者は選べず、何も変わらない", async () => {
    const s = await seed();
    const res = await setMain(s.solo, s.motherCookie);
    expect(res.status).toBe(400);
    expect(await familyPage(s.motherCookie)).toContain(ALERT);
  });

  it("メイン窓口の人の登録が消えると決まっていない状態に戻り、保護者がまだ 2 人以上なら注意がまた出る", async () => {
    const s = await seed();
    const third = await makeGuardian(s.sakurai);
    await setMain(third, s.motherCookie);
    expect(await familyPage(s.motherCookie)).not.toContain(ALERT);
    await removeGuardian(env.DB, third);
    expect(await familyPage(s.motherCookie)).toContain(ALERT);
  });

  it("メイン窓口の人が招待リンクでほかの家庭に移ると、元の家庭ではメイン窓口でなくなる", async () => {
    const s = await seed();
    const third = await makeGuardian(s.sakurai);
    await setMain(third, s.motherCookie);
    const raw = await issueInvite(env.DB, s.nakajima, NOW);
    const invite = (await findUsableInvite(env.DB, raw, NOW))!;
    const line = (await env.DB.prepare("SELECT line_user_id FROM guardians WHERE id = ?").bind(third).first<{ line_user_id: string }>())!;
    await consumeInviteAndLink(env.DB, invite.id, s.nakajima, line.line_user_id, NOW);
    expect(await familyPage(s.motherCookie)).toContain(ALERT);
  });
});

describe("連絡先名簿のバッジ", () => {
  it("メイン窓口の人の LINE の表示名の横に「メイン窓口」のバッジを出す（ほかの人には出さない）", async () => {
    const s = await seed();
    await setMain(s.father, s.motherCookie);
    const card = cardOf(await rosterPage(s.motherCookie), "桜井");
    expect(card).toContain('<div class="roster-main"><span>LINE: さくらい父</span><span class="chip">メイン窓口</span></div>');
    expect(card).toContain("<div>LINE: さくらい母</div>");
    expect(card.match(/メイン窓口/g)?.length).toBe(1);
  });

  it("保護者が 1 人になった家庭には、メイン窓口のバッジを出さない", async () => {
    const s = await seed();
    await setMain(s.father, s.motherCookie);
    await removeGuardian(env.DB, s.mother);
    const card = cardOf(await rosterPage(s.fatherCookie), "桜井");
    expect(card).toContain("さくらい父");
    expect(card).not.toContain("メイン窓口");
  });

  it("世話人がいる家庭は、家庭名の横に「世話人」のバッジを出す", async () => {
    const s = await seed();
    const taira = await makeFamily("たいら");
    await makeGuardian(taira, "sewanin");
    const page = await rosterPage(s.motherCookie);
    expect(page).toContain('<h2 class="family-name">たいら<span class="chip">世話人</span></h2>');
    expect(page).toContain('<h2 class="family-name">桜井</h2>');
  });
});

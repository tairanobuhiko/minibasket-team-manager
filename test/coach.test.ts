import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const PRACTICE: NewPractice = {
  date: "2026-12-05",
  startTime: "12:00",
  endTime: "14:45",
  place: "みなみ小",
  division: "all",
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
};

const get = async (path: string, cookie: string) => testApp().request(path, { headers: { cookie } }, env);
const text = async (path: string, cookie: string) => (await get(path, cookie)).text();
const mainOf = (page: string) => page.slice(page.indexOf("<main>"), page.indexOf("</main>"));
const kindOf = async (id: number) => (await env.DB.prepare("SELECT kind FROM families WHERE id = ?").bind(id).first<{ kind: string }>())!.kind;

async function makeCoach(name = "なかじまコーチ") {
  const id = await makeFamily(name);
  await env.DB.prepare("UPDATE families SET kind = 'coach' WHERE id = ?").bind(id).run();
  return id;
}

async function setup() {
  const sakurai = await makeFamily("桜井");
  await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  const oono = await makeFamily("おおの");
  await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
  const sewanin = await loginCookie(await makeGuardian(sakurai, "sewanin"));
  return { sakurai, oono, sewanin };
}

describe("コーチの家庭の登録", () => {
  it("家庭を追加するときに種類を選べ、コーチは子どもなしで登録できる。今の家庭は部員の家庭のまま", async () => {
    const s = await setup();
    const page = mainOf(await text("/admin/families", s.sewanin));
    expect(page).toContain('<input type="radio" name="kind" value="member" checked=""/>');
    expect(page).toContain('<input type="radio" name="kind" value="coach"/>');
    const res = await postForm(testApp(), "/admin/families", { display_name: "なかじまコーチ", kind: "coach" }, s.sewanin);
    expect(res.status).toBe(302);
    const id = Number(res.headers.get("location")!.split("/").pop());
    expect(await kindOf(id)).toBe("coach");
    expect(await kindOf(s.sakurai)).toBe("member");
  });

  it("家庭の一覧で、コーチの家庭には「コーチ」のチップを付け、子どもの人数は出さない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    const page = mainOf(await text("/admin/families", s.sewanin));
    const row = page.slice(page.indexOf(`<a href="/admin/families/${coach}"`), page.indexOf("</a>", page.indexOf(`<a href="/admin/families/${coach}"`)));
    expect(row).toContain('<span class="chip">コーチ</span>');
    expect(row).not.toContain("子ども 0人");
  });

  it("コーチの家庭の詳細では、子どもの欄を出さず、招待リンクの発行と世話人の任命は今までどおり使える", async () => {
    const s = await setup();
    const coach = await makeCoach();
    const g = await makeGuardian(coach);
    const page = mainOf(await text(`/admin/families/${coach}`, s.sewanin));
    expect(page).not.toContain("子どもを追加する");
    expect(page).toContain("コーチとして登録されています。");
    expect(page).toContain(`action="/admin/families/${coach}/invites"`);
    const res = await postForm(testApp(), `/admin/guardians/${g}/role`, { role: "sewanin" }, s.sewanin);
    expect(res.status).toBe(302);
    expect((await get("/admin", await loginCookie(g))).status).toBe(200);
  });

  it("家庭の詳細で種類を切り替えられる。子どもが登録されている家庭はコーチにできない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    const back = await postForm(testApp(), `/admin/families/${coach}/kind`, { kind: "member" }, s.sewanin);
    expect(back.status).toBe(302);
    expect(await kindOf(coach)).toBe("member");
    const ng = await postForm(testApp(), `/admin/families/${s.oono}/kind`, { kind: "coach" }, s.sewanin);
    expect(ng.status).toBe(400);
    expect(await ng.text()).toContain("子どもが登録されている家庭は、コーチにできません。");
    expect(await kindOf(s.oono)).toBe("member");
  });

  it("コーチの「家庭」の画面には、子どもがいない注意ではなく、コーチである案内を出す", async () => {
    await setup();
    const coach = await makeCoach();
    const page = mainOf(await text("/family", await loginCookie(await makeGuardian(coach))));
    expect(page).toContain("コーチとして登録されています。");
    expect(page).not.toContain("子どもが登録されていません");
  });

  it("子どもがいない家庭の「家庭」の画面には、子ども向けの案内（名前や学年、画像）を出さない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    const empty = await makeFamily("あたらしい");
    for (const familyId of [coach, empty]) {
      const page = mainOf(await text("/family", await loginCookie(await makeGuardian(familyId))));
      expect(page).not.toContain("名前や学年が違うときは");
      expect(page).not.toContain("画像は、ログインしたチームの家庭だけが");
    }
    // 子どもがいる家庭には、今までどおり出す
    const member = mainOf(await text("/family", await loginCookie(await makeGuardian(s.sakurai))));
    expect(member).toContain("名前や学年が違うときは、世話人に連絡してください。");
    expect(member).toContain("画像は、ログインしたチームの家庭だけが");
  });
});

describe("当番の家庭から外す", () => {
  it("1 枠ずつ追加と編集の当番の選択肢に、コーチの家庭を出さない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    await insertPractices(env.DB, [PRACTICE]);
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    for (const path of ["/admin/practices?m=2026-12", `/admin/practices/${id}`]) {
      const page = mainOf(await text(path, s.sewanin));
      expect(page, path).toContain(`<option value="${s.oono}">おおの</option>`);
      expect(page, path).not.toContain(`<option value="${coach}"`);
    }
  });

  it("コーチの家庭を当番にして保存しようとしても、保存しない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    const res = await postForm(
      testApp(),
      "/admin/practices",
      { date: "2026-12-05", start_time: "12:00", end_time: "14:45", place: "みなみ小", division: "all", duty1_family_id: String(coach), bag: "none" },
      s.sewanin,
    );
    expect(res.status).toBe(400);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM practices").first<{ n: number }>())!.n).toBe(0);
  });

  it("当番表の貼り付けで、コーチの家庭の名前は当番として照らし合わせない", async () => {
    const s = await setup();
    await makeCoach("なかじま");
    const res = await postForm(testApp(), "/admin/practices/paste", { year: "2026", rows: "12/5\t12:00\t14:45\tみなみ小\t合同\tなかじま\t桜井\t\t\t\t" }, s.sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("当番「なかじま」という家庭がありません。");
  });

  it("当番の交代の相手に、コーチの家庭を出さず、選んでも交代しない", async () => {
    const s = await setup();
    const coach = await makeCoach();
    await insertPractices(env.DB, [{ ...PRACTICE, duty1FamilyId: s.sakurai }]);
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const page = mainOf(await text(`/practices/${id}`, s.sewanin));
    expect(page).not.toContain(`<option value="${coach}"`);
    const res = await postForm(testApp(), `/practices/${id}/swap`, { slot: "1", to_family_id: String(coach) }, s.sewanin);
    expect(await res.text()).toContain("交代先の家庭が見つかりません。");
    const p = await env.DB.prepare("SELECT duty1_family_id AS d FROM practices").first<{ d: number }>();
    expect(p!.d).toBe(s.sakurai);
  });
});

describe("お知らせの既読状況から外す", () => {
  it("コーチの家庭は、既読状況の家庭の数に入れない", async () => {
    const s = await setup();
    await makeGuardian(s.oono);
    const coach = await makeCoach();
    await makeGuardian(coach);
    const n = await env.DB.prepare("INSERT INTO notices (title, created_at, updated_at) VALUES ('体育館の使い方', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z') RETURNING id").first<{ id: number }>();
    // 本文の画面を開いた世話人の家庭だけが既読
    const page = mainOf(await text(`/notices/${n!.id}`, s.sewanin));
    expect(page).toContain("既読 1 / 2 家庭");
  });
});

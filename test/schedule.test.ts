import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { deleteFamily } from "../src/features/families/repo";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

function practice(over: Partial<NewPractice>): NewPractice {
  return {
    date: "2026-12-05",
    startTime: "12:00",
    endTime: "14:45",
    place: "みなみ小",
    division: "all",
    duty1FamilyId: null,
    duty2FamilyId: null,
    bag: "sat",
    bagPickupPlace: "みなみ小",
    bagPickupDate: "2026-11-29",
    memo: "",
    ...over,
  };
}

async function onlyPracticeId() {
  return (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
}

it("予定一覧に日付・区分・当番の家庭名が出る", async () => {
  const hira = await makeFamily("平");
  const suzuki = await makeFamily("鈴木");
  await insertPractices(env.DB, [practice({ duty1FamilyId: hira, duty2FamilyId: suzuki })]);
  const g = await makeGuardian(hira);
  const page = await (await testApp().request("/schedule?m=2026-12", { headers: { cookie: await loginCookie(g) } }, env)).text();
  expect(page).toContain("12/5(土)");
  expect(page).toContain("合同");
  expect(page).toContain("平");
  expect(page).toContain("鈴木");
});

it("当番の家庭が消えても一覧と詳細は開け、当番は「未定」と出る", async () => {
  const hira = await makeFamily("平");
  await insertPractices(env.DB, [practice({ duty1FamilyId: hira })]);
  await deleteFamily(env.DB, hira);
  const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら")));
  const app = testApp();
  const list = await app.request("/schedule?m=2026-12", { headers: { cookie } }, env);
  expect(list.status).toBe(200);
  const detail = await app.request(`/practices/${await onlyPracticeId()}`, { headers: { cookie } }, env);
  expect(detail.status).toBe(200);
  expect(await detail.text()).toContain("未定");
});

it("当番の家庭は自分の枠を別の家庭に替えられ、記録が残る", async () => {
  const hira = await makeFamily("平");
  const taira = await makeFamily("たいら");
  await insertPractices(env.DB, [practice({ duty1FamilyId: hira })]);
  const id = await onlyPracticeId();
  const cookie = await loginCookie(await makeGuardian(hira));
  const app = testApp();
  const res = await postForm(app, `/practices/${id}/swap`, { slot: "1", to_family_id: String(taira) }, cookie);
  expect(res.status).toBe(302);
  const row = await env.DB.prepare("SELECT duty1_family_id AS d FROM practices WHERE id = ?").bind(id).first();
  expect(row!.d).toBe(taira);
  const page = await (await app.request(`/practices/${id}`, { headers: { cookie } }, env)).text();
  expect(page).toContain("平 さんから たいら さんに交代（平 さんが操作）");
});

it("当番でない保護者は交代できない", async () => {
  const hira = await makeFamily("平");
  const taira = await makeFamily("たいら");
  await insertPractices(env.DB, [practice({ duty1FamilyId: hira })]);
  const cookie = await loginCookie(await makeGuardian(taira));
  const res = await postForm(testApp(), `/practices/${await onlyPracticeId()}/swap`, { slot: "1", to_family_id: String(taira) }, cookie);
  expect(res.status).toBe(403);
});

it("もう一方の当番と同じ家庭には替えられない", async () => {
  const hira = await makeFamily("平");
  const suzuki = await makeFamily("鈴木");
  await insertPractices(env.DB, [practice({ duty1FamilyId: hira, duty2FamilyId: suzuki })]);
  const cookie = await loginCookie(await makeGuardian(hira));
  const res = await postForm(testApp(), `/practices/${await onlyPracticeId()}/swap`, { slot: "1", to_family_id: String(suzuki) }, cookie);
  expect(await res.text()).toContain("もう一方の当番と同じ家庭です");
});

it("世話人はどちらの枠でも替えられる", async () => {
  const hira = await makeFamily("平");
  const taira = await makeFamily("たいら");
  await insertPractices(env.DB, [practice({ duty2FamilyId: hira })]);
  const cookie = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
  await postForm(testApp(), `/practices/${await onlyPracticeId()}/swap`, { slot: "2", to_family_id: String(taira) }, cookie);
  const row = await env.DB.prepare("SELECT duty2_family_id AS d FROM practices").first();
  expect(row!.d).toBe(taira);
});

import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

async function setup() {
  const hira = await makeFamily("平");
  const suzuki = await makeFamily("鈴木");
  await insertPractices(env.DB, [
    {
      date: "2026-12-05",
      startTime: "12:00",
      endTime: "14:45",
      place: "みなみ小",
      division: "all",
      duty1FamilyId: null,
      duty2FamilyId: suzuki,
      bag: "none",
      bagPickupPlace: "",
      bagPickupDate: "",
      memo: "",
    },
  ]);
  const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
  const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
  return { id, hira, suzuki, sewanin, app: testApp() };
}

const pageOf = async (s: Awaited<ReturnType<typeof setup>>) =>
  (await s.app.request(`/practices/${s.id}`, { headers: { cookie: s.sewanin } }, env)).text();

it("当番が未定の枠では「未定 さん」と出さず、家庭を当番に入れる欄を出す", async () => {
  const s = await setup();
  const page = await pageOf(s);
  expect(page).not.toContain("未定 さん");
  expect(page).toContain("当番 1 はまだ決まっていません。入れる家庭:");
  expect(page).toContain("当番に入れる");
});

it("当番が決まっている枠は、今までどおり「○○ さんの代わりに」と「交代する」", async () => {
  const s = await setup();
  const page = await pageOf(s);
  expect(page).toContain("鈴木 さんの代わりに");
  expect(page).toContain("交代する");
});

it("未定の枠に家庭を入れると、記録は「○○ さんを当番に入れました」になる", async () => {
  const s = await setup();
  const res = await postForm(s.app, `/practices/${s.id}/swap`, { slot: "1", to_family_id: String(s.hira) }, s.sewanin);
  expect(res.status).toBe(302);
  const page = await pageOf(s);
  expect(page).toContain("平 さんを当番に入れました（せわにん さんが操作）");
  expect(page).not.toContain("未定 さんから");
});

it("決まっている当番の交代の記録は、今までどおり", async () => {
  const s = await setup();
  await postForm(s.app, `/practices/${s.id}/swap`, { slot: "2", to_family_id: String(s.hira) }, s.sewanin);
  expect(await pageOf(s)).toContain("鈴木 さんから 平 さんに交代（せわにん さんが操作）");
});

it("前の書き方（交代前が「未定」）で残っている記録も、新しい文で出す", async () => {
  const s = await setup();
  await env.DB.prepare(
    "INSERT INTO duty_changes (practice_id, from_name, to_name, changed_by_name, changed_at) VALUES (?, '未定', '平', 'せわにん', '2026-12-01T00:00:00Z')",
  )
    .bind(s.id)
    .run();
  const page = await pageOf(s);
  expect(page).toContain("平 さんを当番に入れました（せわにん さんが操作）");
  expect(page).not.toContain("未定 さんから");
});

import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM practices").first<{ n: number }>())!.n;

it("世話人が貼り付けると練習の枠が入り、一覧に出る", async () => {
  const s = await makeGuardian(await makeFamily("平"), "sewanin");
  await makeFamily("鈴木");
  const cookie = await loginCookie(s);
  const app = testApp();
  const res = await postForm(
    app,
    "/admin/practices/paste",
    { year: "2026", rows: "12/5\t12:00\t14:45\tみなみ小\t合同\t平\t鈴木\t土\tみなみ小\t11/29\t\n12/7\t16:00\t18:15\tみなみ小\t合同\t\t\t月\t\t\t" },
    cookie,
  );
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("2 件登録しました");
  expect(await count()).toBe(2);
  const page = await (await app.request("/admin/practices?m=2026-12", { headers: { cookie } }, env)).text();
  expect(page).toContain("12/5(土)");
  expect(page).toContain("平");
});

it("誤りがあれば 1 件も入れず、行番号つきで誤りを表示し、貼り付けた内容を残す", async () => {
  const s = await makeGuardian(await makeFamily("平"), "sewanin");
  const text = "12/5,12:00,14:45,みなみ小,合同,平,,,,,\n12/6,12:00,14:45,みなみ小,合同,佐藤,,,,,";
  const res = await postForm(testApp(), "/admin/practices/paste", { year: "2026", rows: text }, await loginCookie(s));
  const page = await res.text();
  expect(page).toContain("2 行目");
  expect(page).toContain("佐藤");
  expect(page).toContain("12/6,12:00");
  expect(await count()).toBe(0);
});

it("世話人は 1 枠を直したり消したりできる", async () => {
  const s = await makeGuardian(await makeFamily("平"), "sewanin");
  const cookie = await loginCookie(s);
  const app = testApp();
  await postForm(app, "/admin/practices/paste", { year: "2026", rows: "12/5,12:00,14:45,みなみ小,合同,,,,,," }, cookie);
  const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
  await postForm(
    app,
    `/admin/practices/${id}`,
    { date: "2026-12-05", start_time: "13:00", end_time: "14:45", place: "大野特別支援学校", division: "girls", duty1_family_id: "", duty2_family_id: "", bag: "none", bag_pickup_place: "", bag_pickup_date: "", memo: "時間変更" },
    cookie,
  );
  const row = await env.DB.prepare("SELECT start_time, place, division, memo FROM practices WHERE id = ?").bind(id).first();
  expect(row).toEqual({ start_time: "13:00", place: "大野特別支援学校", division: "girls", memo: "時間変更" });
  await postForm(app, `/admin/practices/${id}/delete`, {}, cookie);
  expect(await count()).toBe(0);
});

it("保護者は練習を登録できない", async () => {
  const g = await makeGuardian(await makeFamily("平"));
  const res = await postForm(testApp(), "/admin/practices/paste", { year: "2026", rows: "12/5,12:00,14:45,みなみ小,合同,,,,,," }, await loginCookie(g));
  expect(res.status).toBe(403);
  expect(await count()).toBe(0);
});

it("当番表をそのまま貼ると、登録した件数と、飛ばした大会の行が画面に出る", async () => {
  const s = await makeGuardian(await makeFamily("平"), "sewanin");
  await makeFamily("鈴木");
  const rows = "12/19(土)\t対象者\t区民大会U10＠〇〇区総合体育館（詳細別途）\n\t合同\tみなみ小\t12:00 ～ 14:45\t平 ・ 鈴木\tみなみ小\t12/13(日)\t土バック";
  const res = await postForm(testApp(), "/admin/practices/paste", { year: "2026", rows }, await loginCookie(s));
  const page = await res.text();
  expect(page).toContain("1 件登録しました");
  expect(page).toContain("練習ではないので飛ばした行");
  expect(page).toContain("区民大会U10");
  expect(await count()).toBe(1);
});

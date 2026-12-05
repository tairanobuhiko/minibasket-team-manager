import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

/** 2026-12-05(土) 12:00〜 の合同練習を 1 枠作る */
async function saturdayPractice(): Promise<number> {
  await insertPractices(env.DB, [
    {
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
    },
  ]);
  return (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
}

const BEFORE = new Date("2026-12-04T03:00:00Z"); // 前日 12:00
const LATE = new Date("2026-12-05T02:45:00Z"); // 当日 11:45（開始 15 分前）

it("保護者は自分の子の欠席を登録でき、枠の詳細にメモつきで出る", async () => {
  const p = await saturdayPractice();
  const f = await makeFamily("たいら");
  const mori = await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const cookie = await loginCookie(await makeGuardian(f));
  const app = testApp(BEFORE);
  const res = await postForm(app, `/practices/${p}/absences`, { child_id: String(mori), kind: "late", memo: "13時に着きます" }, cookie);
  expect(res.status).toBe(302);
  const page = await (await app.request(`/practices/${p}`, { headers: { cookie } }, env)).text();
  expect(page).toContain('<span class="num">1</span><span class="label">遅刻</span>');
  expect(page).toContain("たいら もり");
  expect(page).toContain("13時に着きます");
});

it("ほかの家庭の保護者にも欠席一覧が見える", async () => {
  const p = await saturdayPractice();
  const f = await makeFamily("たいら");
  await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028, offWeekdays: [6] });
  const other = await loginCookie(await makeGuardian(await makeFamily("おおの")));
  const page = await (await testApp(BEFORE).request(`/practices/${p}`, { headers: { cookie: other } }, env)).text();
  expect(page).toContain('<span class="num">1</span><span class="label">欠席</span>');
  expect(page).toContain("毎週の休み");
});

it("ほかの家庭の子の欠席は登録できない", async () => {
  const p = await saturdayPractice();
  const theirs = await makeChild(await makeFamily("おおの"), { nameKana: "おおの けん", gender: "boy", graduationYear: 2027 });
  const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら")));
  const res = await postForm(testApp(BEFORE), `/practices/${p}/absences`, { child_id: String(theirs), kind: "absent", memo: "" }, cookie);
  expect(res.status).toBe(403);
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM absences").first<{ n: number }>())!.n).toBe(0);
});

it("登録した欠席を取り消すと記録が消える", async () => {
  const p = await saturdayPractice();
  const f = await makeFamily("たいら");
  const mori = await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const cookie = await loginCookie(await makeGuardian(f));
  const app = testApp(BEFORE);
  await postForm(app, `/practices/${p}/absences`, { child_id: String(mori), kind: "absent", memo: "" }, cookie);
  await postForm(app, `/practices/${p}/absences/${mori}/cancel`, {}, cookie);
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM absences").first<{ n: number }>())!.n).toBe(0);
});

it("毎週の休みの日に取り消すと attend が入り、一覧から消える", async () => {
  const p = await saturdayPractice();
  const f = await makeFamily("たいら");
  const mori = await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028, offWeekdays: [6] });
  const cookie = await loginCookie(await makeGuardian(f));
  const app = testApp(BEFORE);
  await postForm(app, `/practices/${p}/absences/${mori}/cancel`, {}, cookie);
  const row = await env.DB.prepare("SELECT kind FROM absences WHERE child_id = ?").bind(mori).first();
  expect(row!.kind).toBe("attend");
  const page = await (await app.request(`/practices/${p}`, { headers: { cookie } }, env)).text();
  expect(page).toContain('<span class="num">0</span><span class="label">欠席</span>');
});

it("開始 30 分前を過ぎると、当番へ直接連絡するよう案内が出る", async () => {
  const p = await saturdayPractice();
  const f = await makeFamily("たいら");
  await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  const cookie = await loginCookie(await makeGuardian(f));
  const MESSAGE = "開始 30 分前を過ぎたら、当番へ LINE で直接連絡してください";
  const before = await (await testApp(BEFORE).request(`/practices/${p}`, { headers: { cookie } }, env)).text();
  expect(before).not.toContain(MESSAGE);
  const late = await (await testApp(LATE).request(`/practices/${p}`, { headers: { cookie } }, env)).text();
  expect(late).toContain(MESSAGE);
});

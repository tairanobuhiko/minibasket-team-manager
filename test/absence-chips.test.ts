import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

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

const text = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();

/** その練習のカード（<a href="/practices/{id}"> から </a> まで） */
function cardOf(page: string, practiceId: number): string {
  const start = page.indexOf(`<a href="/practices/${practiceId}" class="card-link">`);
  expect(start, `練習 ${practiceId} のカード`).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf("</a>", start));
}

const chips = (card: string) => [...card.matchAll(/<span class="chip alert">([^<]*)<\/span>/g)].map((m) => m[1]);

async function absence(practiceId: number, childId: number, kind: string) {
  await env.DB.prepare("INSERT INTO absences (practice_id, child_id, kind, created_at) VALUES (?, ?, ?, 'x')").bind(practiceId, childId, kind).run();
}

async function setup() {
  const sakurai = await makeFamily("桜井");
  const sho = await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  const umi = await makeChild(sakurai, { nameKana: "さくらい うみ", gender: "girl", graduationYear: 2028 });
  const sora = await makeChild(sakurai, { nameKana: "さくらい そら", gender: "boy", graduationYear: 2030 });
  // うみは毎週月曜日が休み
  await env.DB.prepare("INSERT INTO child_off_weekdays (child_id, weekday) VALUES (?, 1)").bind(umi).run();
  const oono = await makeFamily("おおの");
  const natsu = await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
  await insertPractices(env.DB, [
    { ...PRACTICE, date: "2026-12-05", duty1FamilyId: sakurai }, // 土・合同（桜井が当番）
    { ...PRACTICE, date: "2026-12-06", division: "girls" }, // 日・女子
    { ...PRACTICE, date: "2026-12-07" }, // 月・合同
    { ...PRACTICE, date: "2026-12-14" }, // 月・合同
    { ...PRACTICE, date: "2026-12-19" }, // 土・合同（連絡なし）
  ]);
  const ids = (await env.DB.prepare("SELECT id FROM practices ORDER BY date").all<{ id: number }>()).results.map((r) => r.id);
  return { sakurai, sho, umi, sora, natsu, ids, cookie: await loginCookie(await makeGuardian(sakurai)) };
}

describe("予定のカードの欠席のチップ", () => {
  it("連絡がある子の分だけ、下の名前と種類の赤系のチップを出す（連絡がない子とほかの家庭の子は出さない）", async () => {
    const s = await setup();
    await absence(s.ids[0], s.sho, "absent");
    await absence(s.ids[0], s.sora, "late");
    await absence(s.ids[0], s.natsu, "absent");
    const card = cardOf(await text("/schedule?m=2026-12", s.cookie), s.ids[0]);
    // 並び順は家庭の画面と同じ子どもの順（ここでは中身だけを確かめる）
    expect(chips(card).sort()).toEqual(["ショー 欠席", "そら 遅刻"].sort());
  });

  it("早退もチップにする", async () => {
    const s = await setup();
    await absence(s.ids[0], s.umi, "early");
    expect(chips(cardOf(await text("/schedule?m=2026-12", s.cookie), s.ids[0]))).toEqual(["うみ 早退"]);
  });

  it("練習の対象でない子（女子の練習の男子）のチップは出さない", async () => {
    const s = await setup();
    await absence(s.ids[1], s.sora, "absent");
    await absence(s.ids[1], s.sho, "late");
    expect(chips(cardOf(await text("/schedule?m=2026-12", s.cookie), s.ids[1]))).toEqual(["ショー 遅刻"]);
  });

  it("毎週休む曜日の練習は「欠席」のチップを出し、「取り消して参加にする」を押した練習には出さない", async () => {
    const s = await setup();
    await absence(s.ids[3], s.umi, "attend");
    const page = await text("/schedule?m=2026-12", s.cookie);
    expect(chips(cardOf(page, s.ids[2]))).toEqual(["うみ 欠席"]);
    expect(chips(cardOf(page, s.ids[3]))).toEqual([]);
  });

  it("連絡がない練習のカードには、チップを出さない", async () => {
    const s = await setup();
    expect(cardOf(await text("/schedule?m=2026-12", s.cookie), s.ids[4])).not.toContain("chip alert");
  });

  it("ホームの「自分の家庭の当番」のカードにも、同じチップを出す", async () => {
    const s = await setup();
    await absence(s.ids[0], s.sho, "absent");
    const page = await text("/", s.cookie);
    expect(chips(cardOf(page, s.ids[0]))).toEqual(["ショー 欠席"]);
  });

  it("ほかの家庭の人の画面には、その家庭の子どものチップは出ない", async () => {
    const s = await setup();
    await absence(s.ids[0], s.sho, "absent");
    const other = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    expect(cardOf(await text("/schedule?m=2026-12", other), s.ids[0])).not.toContain("chip alert");
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const BEFORE = new Date("2026-12-04T03:00:00Z"); // 前日 12:00

const slot = (date: string, startTime: string, endTime: string, division: NewPractice["division"] = "all"): NewPractice => ({
  date,
  startTime,
  endTime,
  place: "みなみ小",
  division,
  duty1FamilyId: null,
  duty2FamilyId: null,
  bag: "none",
  bagPickupPlace: "",
  bagPickupDate: "",
  memo: "",
});

/** 12/6(日) に前半・後半と男子だけの枠、12/7(月) に別の日の枠 */
async function setup(offWeekdays: number[] = []) {
  await insertPractices(env.DB, [
    slot("2026-12-06", "09:00", "11:30"),
    slot("2026-12-06", "11:30", "13:45"),
    slot("2026-12-06", "13:45", "15:00", "boys"),
    slot("2026-12-07", "16:00", "18:15"),
  ]);
  const ids = (await env.DB.prepare("SELECT id FROM practices ORDER BY date, start_time").all<{ id: number }>()).results.map((r) => r.id);
  const f = await makeFamily("たいら");
  const mori = await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028, offWeekdays });
  const cookie = await loginCookie(await makeGuardian(f));
  return { first: ids[0], second: ids[1], boys: ids[2], nextDay: ids[3], mori, cookie, app: testApp(BEFORE) };
}

const recordsOf = async (childId: number) =>
  (await env.DB.prepare("SELECT practice_id, kind, memo FROM absences WHERE child_id = ? ORDER BY practice_id").bind(childId).all()).results;

describe("同じ日の欠席の連動", () => {
  it("前半で欠席を連絡すると、同じ日の対象の練習も同じメモで欠席になる（男子だけの枠と別の日には入らない）", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "absent", memo: "発熱のため" }, s.cookie);
    expect(await recordsOf(s.mori)).toEqual([
      { practice_id: s.first, kind: "absent", memo: "発熱のため" },
      { practice_id: s.second, kind: "absent", memo: "発熱のため" },
    ]);
  });

  it("遅刻・早退は、押した練習だけに入る", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "late", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.second}/absences`, { child_id: String(s.mori), kind: "early", memo: "" }, s.cookie);
    expect(await recordsOf(s.mori)).toEqual([
      { practice_id: s.first, kind: "late", memo: "" },
      { practice_id: s.second, kind: "early", memo: "" },
    ]);
  });

  it("後半に早退が入っていても、前半の欠席で欠席に上書きする", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.second}/absences`, { child_id: String(s.mori), kind: "early", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "absent", memo: "" }, s.cookie);
    expect((await recordsOf(s.mori)).map((r) => r.kind)).toEqual(["absent", "absent"]);
  });

  it("欠席を取り消すと、同じ日のほかの練習の欠席も取り消す", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "absent", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.second}/absences/${s.mori}/cancel`, {}, s.cookie);
    expect(await recordsOf(s.mori)).toEqual([]);
  });

  it("欠席を取り消しても、同じ日のほかの練習の遅刻・早退は残す", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "absent", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.second}/absences`, { child_id: String(s.mori), kind: "late", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.first}/absences/${s.mori}/cancel`, {}, s.cookie);
    expect(await recordsOf(s.mori)).toEqual([{ practice_id: s.second, kind: "late", memo: "" }]);
  });

  it("遅刻を取り消しても、同じ日のほかの練習には触れない", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "late", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.second}/absences`, { child_id: String(s.mori), kind: "early", memo: "" }, s.cookie);
    await postForm(s.app, `/practices/${s.first}/absences/${s.mori}/cancel`, {}, s.cookie);
    expect(await recordsOf(s.mori)).toEqual([{ practice_id: s.second, kind: "early", memo: "" }]);
  });

  it("毎週休む曜日の欠席を取り消すと、同じ日のほかの練習にも「参加」の印を入れる", async () => {
    const s = await setup([0]); // 日曜が毎週の休み
    await postForm(s.app, `/practices/${s.first}/absences/${s.mori}/cancel`, {}, s.cookie);
    expect((await recordsOf(s.mori)).map((r) => [r.practice_id, r.kind])).toEqual([
      [s.first, "attend"],
      [s.second, "attend"],
    ]);
  });
});

describe("画面の案内", () => {
  it("同じ日にほかの練習がある日は、欠席にすると同じ日の練習も欠席になると案内する", async () => {
    const s = await setup();
    const page = await (await s.app.request(`/practices/${s.first}`, { headers: { cookie: s.cookie } }, env)).text();
    expect(page).toContain("「欠席」で連絡すると、同じ日の 11:30〜13:45 の練習も欠席になります。");
    expect(page).toContain('class="muted sameday-note"');
  });

  it("同じ日にほかの練習がない日は、案内を出さない", async () => {
    const s = await setup();
    const page = await (await s.app.request(`/practices/${s.nextDay}`, { headers: { cookie: s.cookie } }, env)).text();
    expect(page).not.toContain("sameday-note");
  });

  it("欠席の連絡済みの日は、取り消すと同じ日の欠席も取り消すと案内する", async () => {
    const s = await setup();
    await postForm(s.app, `/practices/${s.first}/absences`, { child_id: String(s.mori), kind: "absent", memo: "" }, s.cookie);
    const page = await (await s.app.request(`/practices/${s.second}`, { headers: { cookie: s.cookie } }, env)).text();
    expect(page).toContain("同じ日のほかの練習の欠席も取り消します。");
  });
});

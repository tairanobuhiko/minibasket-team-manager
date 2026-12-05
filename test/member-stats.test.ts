import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Child } from "../src/features/families/repo";
import { memberStats } from "../src/features/families/stats";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

// 2026-11-27 時点（2026 年度）: 卒団年度 2026 は 6 年、2031 は 1 年、2032 は入団前、2025 は卒団
const child = (id: number, gender: Child["gender"], graduationYear: number): Child => ({
  id,
  familyId: 1,
  nameKana: `こ${id}`,
  gender,
  graduationYear,
  offWeekdays: [],
  iconVersion: null,
});

describe("在籍部員の数え方", () => {
  it("1〜6 年の子を、男女別・学年別に数え、入団前と卒団した子は数えない", () => {
    const s = memberStats(
      [child(1, "boy", 2026), child(2, "girl", 2026), child(3, "girl", 2026), child(4, "boy", 2031), child(5, "girl", 2032), child(6, "boy", 2025)],
      "2026-11-27",
    );
    expect(s).toMatchObject({ total: 4, boys: 2, girls: 2, beforeEntry: 1 });
    expect(s.byGrade).toEqual([
      { grade: 1, boys: 1, girls: 0 },
      { grade: 2, boys: 0, girls: 0 },
      { grade: 3, boys: 0, girls: 0 },
      { grade: 4, boys: 0, girls: 0 },
      { grade: 5, boys: 0, girls: 0 },
      { grade: 6, boys: 1, girls: 2 },
    ]);
  });

  it("子どもがいないときは 0 人", () => {
    expect(memberStats([], "2026-11-27")).toMatchObject({ total: 0, boys: 0, girls: 0, beforeEntry: 0 });
  });
});

describe("家庭と子どもの画面の在籍部員の欄", () => {
  it("一番上に開閉できる欄があり、はじめは閉じて、見出しに合計と男女の人数を出す", async () => {
    const f = await makeFamily("平");
    await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    await makeChild(f, { nameKana: "たいら そら", gender: "boy", graduationYear: 2030 });
    await makeChild(f, { nameKana: "たいら やま", gender: "girl", graduationYear: 2033 });
    const cookie = await loginCookie(await makeGuardian(f, "sewanin"));
    const page = await (await testApp().request("/admin/families", { headers: { cookie } }, env)).text();
    expect(page).toMatch(/<details class="members"><summary><span>在籍部員 2人 <span class="chips"><span class="chip">男子 1<\/span><span class="chip">女子 1<\/span><\/span><\/span><\/summary>/);
    expect(page).not.toContain("男子 1・女子 1");
    expect(page.indexOf('class="members"')).toBeLessThan(page.indexOf("家庭を追加する"));
    expect(page).toContain("<th>学年</th><th>男子</th><th>女子</th><th>計</th>");
    expect(page).toContain("<tr><td>4年</td><td>0</td><td>1</td><td>1</td></tr>");
    expect(page).toContain("<tr><td>2年</td><td>1</td><td>0</td><td>1</td></tr>");
    expect(page).toContain("<tr><th>合計</th><th>1</th><th>1</th><th>2</th></tr>");
    expect(page).toContain("ほかに入団前 1人");
  });
});

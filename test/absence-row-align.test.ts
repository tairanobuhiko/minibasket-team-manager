import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

async function page() {
  const sakurai = await makeFamily("桜井");
  const sho = await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  await insertPractices(env.DB, [
    {
      date: "2026-12-07",
      startTime: "16:00",
      endTime: "18:15",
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
  const { id } = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!;
  await env.DB.prepare("INSERT INTO absences (practice_id, child_id, kind, memo, created_at) VALUES (?, ?, 'absent', '毎週の休み', 'x')")
    .bind(id, sho)
    .run();
  const cookie = await loginCookie(await makeGuardian(sakurai));
  return (await testApp().request(`/practices/${id}`, { headers: { cookie } }, env)).text();
}

describe("練習の画面の欠席の連絡の一覧", () => {
  it("一覧の表に専用の印を付ける（ほかの表の見た目は変えない）", async () => {
    const html = await page();
    expect(html).toContain('<table class="absences">');
    expect(html).toContain("毎週の休み");
  });

  it("名前と同じく、種類とひとことも行の上下中央にそろえる", async () => {
    expect(await page()).toContain("table.absences td { vertical-align: middle; }");
  });

  it("名前と種類は折り返さず、ひとことだけを折り返す（ひとことが長いと「早／退」のように 1 文字ずつ割れるため）", async () => {
    expect(await page()).toContain("table.absences td:not(:last-child) { white-space: nowrap; }");
  });

  it("最後の行の下には線を引かない（枠の下の端と線が二重に見えるため）", async () => {
    expect(await page()).toContain("table.absences tr:last-child td { border-bottom: 0; }");
  });
});

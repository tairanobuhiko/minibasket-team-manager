import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { clearDb, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS c FROM ${table}`).first<{ c: number }>())!.c;

it("家庭を消すと子ども・保護者も消え、当番欄は空になる", async () => {
  const f = await makeFamily("たいら");
  await makeChild(f, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
  await makeGuardian(f);
  await env.DB.prepare(
    "INSERT INTO practices (date, start_time, end_time, place, division, duty1_family_id) VALUES ('2026-12-05', '12:00', '14:45', 'みなみ小', 'all', ?)",
  )
    .bind(f)
    .run();
  await env.DB.prepare("DELETE FROM families WHERE id = ?").bind(f).run();
  expect(await count("children")).toBe(0);
  expect(await count("guardians")).toBe(0);
  const p = await env.DB.prepare("SELECT duty1_family_id AS d FROM practices").first<{ d: number | null }>();
  expect(p!.d).toBeNull();
});

it("家庭の表示名は重複できない", async () => {
  await makeFamily("おおの");
  await expect(makeFamily("おおの")).rejects.toThrow();
});

it("GET /health は ok を返す", async () => {
  const res = await testApp().request("/health", {}, env);
  expect(await res.text()).toBe("ok");
});

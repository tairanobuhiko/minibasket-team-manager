import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import seed from "../scripts/seed-dev.sql?raw";
import { clearDb } from "./helpers";

beforeEach(clearDb);

/** 見本データの SQL を、文ごとに分けて流す（コメントの行は除く） */
async function runSeed() {
  const sql = seed
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  const statements = sql.split(/;\s*\n/).map((s) => s.trim().replace(/;$/, "")).filter(Boolean);
  await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
}

const names = async (sql: string) => (await env.DB.prepare(sql).all<{ n: string }>()).results.map((r) => r.n);

describe("手元の見本データ", () => {
  it("家庭は「たいら」「おおの」「桜井」で、「平」は使わない", async () => {
    await runSeed();
    expect(await names("SELECT display_name AS n FROM families ORDER BY id")).toEqual(["たいら", "おおの", "桜井"]);
  });

  it("子どもは「たいら うみ」と「さくらい ショー」がいて、「たいら もり」「ひがし トキョー」はいない", async () => {
    await runSeed();
    const kids = await names("SELECT name_kana AS n FROM children ORDER BY id");
    expect(kids).toContain("たいら うみ");
    expect(kids).toContain("さくらい ショー");
    expect(kids).not.toContain("たいら もり");
    expect(kids).not.toContain("ひがし トキョー");
  });

  it("当番表係（id = 3、桜井）がいて、開発用ログインで当番表係として試せる", async () => {
    await runSeed();
    const row = await env.DB.prepare("SELECT family_id, role, job FROM guardians WHERE id = 3").first();
    expect(row).toEqual({ family_id: 3, role: "parent", job: "roster" });
  });

  it("何度流しても同じ状態になる", async () => {
    await runSeed();
    await runSeed();
    expect(await names("SELECT display_name AS n FROM families ORDER BY id")).toEqual(["たいら", "おおの", "桜井"]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM children").first<{ n: number }>())!.n).toBe(4);
  });
});

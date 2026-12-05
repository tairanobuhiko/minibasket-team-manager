import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { createSession } from "../src/auth/session";
import { cleanup } from "../src/cron/cleanup";
import { issueInvite } from "../src/features/families/repo";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { clearDb, makeChild, makeFamily, makeGuardian } from "./helpers";

beforeEach(clearDb);

const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const jst = (s: string) => new Date(`${s}+09:00`);

it("卒団年度 2026 の子は 2027-04-30 までは残り、2027-05-01 に家庭ごと消える", async () => {
  const f = await makeFamily("そつだん");
  await makeChild(f, { nameKana: "そつだん", gender: "girl", graduationYear: 2026 });
  await makeGuardian(f);
  await cleanup(env.DB, jst("2027-04-30T12:00:00"));
  expect(await count("children")).toBe(1);
  const result = await cleanup(env.DB, jst("2027-05-01T03:00:00"));
  expect(result).toMatchObject({ children: 1, families: 1 });
  expect(await count("children")).toBe(0);
  expect(await count("families")).toBe(0);
  expect(await count("guardians")).toBe(0);
});

it("子どもを登録する前の家庭は消さない", async () => {
  await makeFamily("あたらしい");
  await cleanup(env.DB, jst("2027-05-01T03:00:00"));
  expect(await count("families")).toBe(1);
});

it("きょうだいが残っている家庭は消さない", async () => {
  const f = await makeFamily("たいら");
  await makeChild(f, { nameKana: "あに", gender: "boy", graduationYear: 2026 });
  await makeChild(f, { nameKana: "いもうと", gender: "girl", graduationYear: 2028 });
  await cleanup(env.DB, jst("2027-05-01T03:00:00"));
  expect(await count("children")).toBe(1);
  expect(await count("families")).toBe(1);
});

it("366 日前の練習とその欠席連絡が消え、365 日前は残る", async () => {
  const f = await makeFamily("たいら");
  const child = await makeChild(f, { nameKana: "もり", gender: "girl", graduationYear: 2028 });
  const p = (date: string): NewPractice => ({
    date,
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
  });
  await insertPractices(env.DB, [p("2025-11-26"), p("2025-11-27")]);
  const old = (await env.DB.prepare("SELECT id FROM practices WHERE date = '2025-11-26'").first<{ id: number }>())!.id;
  await env.DB.prepare("INSERT INTO absences (practice_id, child_id, kind, created_at) VALUES (?, ?, 'absent', 'x')").bind(old, child).run();
  await env.DB.prepare(
    "INSERT INTO games (title, date, meet_time, place, target_division, deadline) VALUES ('古い試合', '2025-11-26', '09:00', 'x', 'all', '2025-11-20T20:00')",
  ).run();
  const result = await cleanup(env.DB, jst("2026-11-27T03:00:00"));
  expect(result).toMatchObject({ practices: 1, games: 1 });
  const left = await env.DB.prepare("SELECT date FROM practices").all<{ date: string }>();
  expect(left.results.map((r) => r.date)).toEqual(["2025-11-27"]);
  expect(await count("absences")).toBe(0);
});

it("期限切れ・使用済みの招待と、期限切れのセッションが消える", async () => {
  const f = await makeFamily("たいら");
  const g = await makeGuardian(f);
  await issueInvite(env.DB, f, new Date("2026-01-01T00:00:00Z"));
  await createSession(env.DB, g, new Date("2026-01-01T00:00:00Z"));
  await createSession(env.DB, g, new Date("2026-11-20T00:00:00Z"));
  const result = await cleanup(env.DB, new Date("2026-11-27T00:00:00Z"));
  expect(result).toMatchObject({ invites: 1, sessions: 1 });
  expect(await count("invites")).toBe(0);
  expect(await count("sessions")).toBe(1);
});

it("世話人がいる家庭は、子どもが卒団しても家庭とアカウントを残す", async () => {
  const f = await makeFamily("せわにん");
  await makeChild(f, { nameKana: "そつだん", gender: "girl", graduationYear: 2026 });
  await makeGuardian(f, "sewanin");
  await cleanup(env.DB, jst("2027-05-01T03:00:00"));
  expect(await count("children")).toBe(0);
  expect(await count("families")).toBe(1);
  expect(await count("guardians")).toBe(1);
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

const GAME: Omit<Game, "id"> = {
  title: "練習試合",
  date: "2026-12-13",
  meetTime: "08:45",
  endTime: "",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "all",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-12-10T20:00",
  askCar: false,
  answerBy: "child",
  extraChildIds: [],
};

const text = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const navOf = (page: string) => page.slice(page.indexOf('<nav class="tabs"'), page.indexOf("</nav>"));
/** 下のタブの「お知らせ」のリンクの中身 */
const noticeTabOf = (page: string) => navOf(page).match(/<a href="\/notices"[^>]*>([\s\S]*?)<\/a>/)![1];

async function addNotice(fields: { draft?: boolean; publishedAt?: string } = {}) {
  const at = "2026-11-26T00:00:00.000Z";
  const r = await env.DB.prepare(
    "INSERT INTO notices (title, body, created_at, updated_at, draft, published_at) VALUES ('練習のお知らせ', '', ?, ?, ?, ?) RETURNING id",
  )
    .bind(at, at, fields.draft ? 1 : 0, fields.publishedAt ?? at)
    .first<{ id: number }>();
  return r!.id;
}

async function setup() {
  const sakurai = await makeFamily("桜井");
  await makeChild(sakurai, { nameKana: "さくらい ショー", gender: "girl", graduationYear: 2029 });
  const guardian = await makeGuardian(sakurai);
  return { guardian, cookie: await loginCookie(guardian) };
}

const read = (noticeId: number, guardianId: number) =>
  env.DB.prepare("INSERT INTO notice_reads (notice_id, guardian_id, read_at) VALUES (?, ?, '2026-11-26T01:00:00.000Z')").bind(noticeId, guardianId).run();

describe("下のタブの「お知らせ」の未読の数のバッジ", () => {
  it("未読が 3 件なら「3」のバッジを出し、読み上げでも数が分かる。赤い点は出さない", async () => {
    const { cookie } = await setup();
    for (let i = 0; i < 3; i++) await addNotice();
    const tab = noticeTabOf(await text("/", cookie));
    expect(tab).toContain('<span class="badge" aria-label="未読 3 件">3</span>');
    expect(tab).not.toContain('class="dot"');
  });

  it("未読のお知らせと回答が必要な試合を足した数を出す", async () => {
    const { cookie } = await setup();
    await addNotice();
    await addNotice();
    await createGame(env.DB, GAME);
    expect(noticeTabOf(await text("/", cookie))).toContain('<span class="badge" aria-label="未読 3 件">3</span>');
  });

  it("回答が必要な試合だけでも出す", async () => {
    const { cookie } = await setup();
    await createGame(env.DB, GAME);
    expect(noticeTabOf(await text("/", cookie))).toContain('<span class="badge" aria-label="未読 1 件">1</span>');
  });

  it("9 件までは数をそのまま出す", async () => {
    const { cookie } = await setup();
    for (let i = 0; i < 9; i++) await addNotice();
    expect(noticeTabOf(await text("/", cookie))).toContain('<span class="badge" aria-label="未読 9 件">9</span>');
  });

  it("10 件以上は「9+」と出し、読み上げでは本当の数を言う", async () => {
    const { cookie } = await setup();
    for (let i = 0; i < 11; i++) await addNotice();
    await createGame(env.DB, GAME);
    expect(noticeTabOf(await text("/", cookie))).toContain('<span class="badge" aria-label="未読 12 件">9+</span>');
  });

  it("読んだお知らせ、下書き、予約中のお知らせは数えない", async () => {
    const { guardian, cookie } = await setup();
    await read(await addNotice(), guardian);
    await addNotice({ draft: true });
    await addNotice({ publishedAt: "2026-12-01T00:00:00.000Z" });
    await addNotice();
    expect(noticeTabOf(await text("/", cookie))).toContain('<span class="badge" aria-label="未読 1 件">1</span>');
  });

  it("すべて読み、回答も要らないときはバッジを出さない", async () => {
    const { guardian, cookie } = await setup();
    await read(await addNotice(), guardian);
    expect(noticeTabOf(await text("/", cookie))).not.toContain("badge");
  });

  it("お知らせの一覧の行の未読の丸は今のまま出す", async () => {
    const { cookie } = await setup();
    await addNotice();
    expect(await text("/notices", cookie)).toContain('<span class="dot" aria-label="未読"></span>');
  });
});

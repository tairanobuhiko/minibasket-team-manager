import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type NewGame } from "../src/features/games/repo";
import { insertPractices } from "../src/features/practices/repo";
import { isYoutubeUrl } from "../src/features/videos/routes";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const NOW = new Date("2026-12-01T03:00:00Z"); // 2026-12-01(火) 12:00

const GAME: NewGame = {
  title: "練習試合",
  date: "2026-12-20",
  meetTime: "08:45",
  endTime: "",
  place: "第一小",
  dress: "",
  items: "",
  notes: "",
  targetDivision: "girls",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-12-10T20:00",
  askCar: true,
  answerBy: "child",
  extraChildIds: [],
};

describe("ホーム", () => {
  async function setup() {
    const taira = await makeFamily("たいら");
    const mori = await makeChild(taira, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });
    const cookie = await loginCookie(await makeGuardian(taira));
    await insertPractices(env.DB, [
      { date: "2026-12-05", startTime: "12:00", endTime: "14:45", place: "みなみ小", division: "all", duty1FamilyId: taira, duty2FamilyId: null, bag: "sat", bagPickupPlace: "みなみ小", bagPickupDate: "2026-11-29", memo: "" },
      { date: "2026-12-26", startTime: "09:00", endTime: "12:00", place: "みなみ小", division: "girls", duty1FamilyId: null, duty2FamilyId: taira, bag: "none", bagPickupPlace: "", bagPickupDate: "", memo: "" },
    ]);
    return { taira, mori, cookie };
  }

  it("今週の予定、自分の家庭の当番、回答が必要な試合が出る", async () => {
    const s = await setup();
    const gameId = await createGame(env.DB, GAME);
    const page = await (await testApp(NOW).request("/", { headers: { cookie: s.cookie } }, env)).text();
    expect(page).toContain("今週の予定");
    expect(page).toContain("12/5(土)");
    expect(page).toContain("自分の家庭の当番");
    expect(page).toContain("12/26(土)");
    expect(page).toContain("回答してください");
    expect(page).toContain(`/games/${gameId}`);
  });

  it("回答済みの試合と締め切り後の試合は「回答してください」に出ない", async () => {
    const s = await setup();
    const answered = await createGame(env.DB, GAME);
    await env.DB.prepare("INSERT INTO game_child_answers (game_id, child_id, answer, updated_at) VALUES (?, ?, 'yes', 'x')").bind(answered, s.mori).run();
    await createGame(env.DB, { ...GAME, title: "締め切った試合", deadline: "2026-11-30T20:00" });
    const page = await (await testApp(NOW).request("/", { headers: { cookie: s.cookie } }, env)).text();
    expect(page).not.toContain("回答してください");
  });
});

describe("動画", () => {
  it("YouTube の URL だけを受け付ける", () => {
    expect(isYoutubeUrl("https://youtu.be/abc")).toBe(true);
    expect(isYoutubeUrl("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(isYoutubeUrl("https://youtube.com/watch?v=abc")).toBe(true);
    expect(isYoutubeUrl("https://www.youtube.com/live/abc")).toBe(true);
    expect(isYoutubeUrl("https://example.com/watch?v=abc")).toBe(false);
    expect(isYoutubeUrl("https://www.youtube.com.evil.example/watch?v=abc")).toBe(false);
    expect(isYoutubeUrl("javascript:alert(1)")).toBe(false);
  });

  it("再生リストのリンクと、スマホ版（m.youtube.com）のリンクも受け付ける", () => {
    expect(isYoutubeUrl("https://youtube.com/playlist?list=PLabc")).toBe(true);
    expect(isYoutubeUrl("https://www.youtube.com/playlist?list=PLabc&si=xyz")).toBe(true);
    expect(isYoutubeUrl("https://m.youtube.com/playlist?list=PLabc")).toBe(true);
    expect(isYoutubeUrl("https://m.youtube.com/watch?v=abc")).toBe(true);
  });

  it("list が空の再生リストと、http の再生リストは受け付けない", () => {
    expect(isYoutubeUrl("https://youtube.com/playlist?list=")).toBe(false);
    expect(isYoutubeUrl("https://youtube.com/playlist")).toBe(false);
    expect(isYoutubeUrl("http://youtube.com/playlist?list=PLabc")).toBe(false);
  });

  it("再生リストを登録すると、動画の一覧から再生リストが別のタブで開く", async () => {
    const s = await makeGuardian(await makeFamily("せわにん"), "sewanin");
    const app = testApp(NOW);
    const res = await postForm(app, "/admin/videos", { title: "〇〇区大会", date: "2026-11-23", youtube_url: "https://youtube.com/playlist?list=PLabc123" }, await loginCookie(s));
    expect(res.status).toBe(302);
    const page = await (await app.request("/videos", { headers: { cookie: await loginCookie(s) } }, env)).text();
    expect(page).toContain('<a href="https://youtube.com/playlist?list=PLabc123" class="list-row" target="_blank" rel="noopener noreferrer">');
  });

  it("世話人が登録した動画を、ログインした人が限定公開の注意書きつきで見られる", async () => {
    const s = await makeGuardian(await makeFamily("せわにん"), "sewanin");
    const app = testApp(NOW);
    const res = await postForm(app, "/admin/videos", { title: "〇〇区大会 1 回戦", date: "2026-11-23", youtube_url: "https://youtu.be/abc123" }, await loginCookie(s));
    expect(res.status).toBe(302);
    const parent = await loginCookie(await makeGuardian(await makeFamily("たいら")));
    const page = await (await app.request("/videos", { headers: { cookie: parent } }, env)).text();
    expect(page).toContain("〇〇区大会 1 回戦");
    expect(page).toContain("https://youtu.be/abc123");
    expect(page).toContain("リンクをチームの外に送らないでください");
  });

  it("YouTube 以外の URL は登録できない", async () => {
    const s = await makeGuardian(await makeFamily("せわにん"), "sewanin");
    const res = await postForm(testApp(NOW), "/admin/videos", { title: "x", date: "2026-11-23", youtube_url: "https://example.com/x" }, await loginCookie(s));
    expect(await res.text()).toContain("YouTube のリンクを入れてください");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM videos").first<{ n: number }>())!.n).toBe(0);
  });

  it("ログインしていないと動画一覧は見られない", async () => {
    const res = await testApp(NOW).request("/videos", {}, env);
    expect(res.status).toBe(302);
  });
});

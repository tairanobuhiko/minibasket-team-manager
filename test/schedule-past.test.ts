import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type NewGame } from "../src/features/games/repo";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { NOW, clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

// NOW は日本の時刻で 2026-11-27 12:00

function practice(date: string, over: Partial<NewPractice> = {}): NewPractice {
  return {
    date,
    startTime: "09:00",
    endTime: "10:00",
    place: "みなみ小",
    division: "all",
    duty1FamilyId: null,
    duty2FamilyId: null,
    bag: "sat",
    bagPickupPlace: "みなみ小",
    bagPickupDate: date,
    memo: "",
    ...over,
  };
}

function game(date: string, over: Partial<NewGame> = {}): NewGame {
  return {
    title: "練習試合",
    date,
    meetTime: "08:45",
    endTime: "15:00",
    place: "みなみ小",
    dress: "",
    items: "",
    notes: "",
    targetDivision: "all",
    gradeMin: 1,
    gradeMax: 6,
    deadline: `${date}T08:00`,
    askCar: false,
    answerBy: "child",
    extraChildIds: [],
    ...over,
  };
}

async function practiceId(date: string): Promise<number> {
  return (await env.DB.prepare("SELECT id FROM practices WHERE date = ?").bind(date).first<{ id: number }>())!.id;
}

/** 予定のカードのリンクの中にある、カードの class */
function cardClass(page: string, href: string): string | undefined {
  return page.match(new RegExp(`<a href="${href}" class="card-link"><div class="([^"]*)">`))?.[1];
}

/** 見る人の保護者（ログインの記録は、開く時刻ごとに作る） */
const viewer = async () => makeGuardian(await makeFamily("桜井"));

async function page(path: string, guardianId?: number, now: Date = NOW): Promise<string> {
  const cookie = await loginCookie(guardianId ?? (await viewer()), now);
  return (await testApp(now).request(path, { headers: { cookie } }, env)).text();
}

/** <main> の中だけ（画面の CSS を除く） */
const mainOf = (html: string) => html.slice(html.indexOf("<main>"), html.indexOf("</main>"));

describe("予定タブで過ぎた予定を薄く出す", () => {
  it("今日より前の日付の練習のカードは薄くし、今日と先の日付のカードは今までどおり出す", async () => {
    // 今日の練習は 10:00 に終わっているが、日付が今日なので薄くしない
    await insertPractices(env.DB, [practice("2026-11-26"), practice("2026-11-27"), practice("2026-11-28")]);
    const html = await page("/schedule?m=2026-11");
    expect(cardClass(html, `/practices/${await practiceId("2026-11-26")}`)).toBe("card practice past");
    expect(cardClass(html, `/practices/${await practiceId("2026-11-27")}`)).toBe("card practice");
    expect(cardClass(html, `/practices/${await practiceId("2026-11-28")}`)).toBe("card practice");
  });

  it("試合とお手伝いのカードも、過ぎていれば同じように薄くする", async () => {
    const pastGame = await createGame(env.DB, game("2026-11-20"));
    const pastHelp = await createGame(env.DB, game("2026-11-21", { title: "会場の準備", answerBy: "family" }));
    const nextGame = await createGame(env.DB, game("2026-11-29"));
    const nextHelp = await createGame(env.DB, game("2026-11-30", { title: "会場の準備", answerBy: "family" }));
    const html = await page("/schedule?m=2026-11");
    expect(cardClass(html, `/games/${pastGame}`)).toBe("card game past");
    expect(cardClass(html, `/games/${pastHelp}`)).toBe("card help past");
    expect(cardClass(html, `/games/${nextGame}`)).toBe("card game");
    expect(cardClass(html, `/games/${nextHelp}`)).toBe("card help");
  });

  it("今日かどうかは日本の時刻の日付で決める", async () => {
    await insertPractices(env.DB, [practice("2026-11-27")]);
    const href = `/practices/${await practiceId("2026-11-27")}`;
    const g = await viewer();
    // 日本の時刻で 11/27 の 23:30。まだ今日なので薄くしない
    expect(cardClass(await page("/schedule?m=2026-11", g, new Date("2026-11-27T14:30:00Z")), href)).toBe("card practice");
    // 日本の時刻で 11/28 の 0:30（世界標準時ではまだ 11/27）。もう過ぎたので薄くする
    expect(cardClass(await page("/schedule?m=2026-11", g, new Date("2026-11-27T15:30:00Z")), href)).toBe("card practice past");
  });

  it("過ぎた月を開くとすべてのカードが薄く、先の月を開くとどのカードも薄くならない", async () => {
    await insertPractices(env.DB, [practice("2026-10-10"), practice("2026-10-17"), practice("2026-12-05"), practice("2026-12-12")]);
    const g = await viewer();
    const october = await page("/schedule?m=2026-10", g);
    expect(cardClass(october, `/practices/${await practiceId("2026-10-10")}`)).toBe("card practice past");
    expect(cardClass(october, `/practices/${await practiceId("2026-10-17")}`)).toBe("card practice past");
    const december = await page("/schedule?m=2026-12", g);
    expect(cardClass(december, `/practices/${await practiceId("2026-12-05")}`)).toBe("card practice");
    expect(cardClass(december, `/practices/${await practiceId("2026-12-12")}`)).toBe("card practice");
  });

  it("薄く出たカードも、押せば詳しい画面が開く", async () => {
    await insertPractices(env.DB, [practice("2026-11-26")]);
    const href = `/practices/${await practiceId("2026-11-26")}`;
    const g = await viewer();
    expect(cardClass(await page("/schedule?m=2026-11", g), href)).toBe("card practice past");
    const res = await testApp().request(href, { headers: { cookie: await loginCookie(g) } }, env);
    expect(res.status).toBe(200);
  });

  it("ホームの「自分の家庭の当番」と「今週の予定」のカードは薄くしない", async () => {
    const f = await makeFamily("桜井");
    await insertPractices(env.DB, [practice("2026-11-27", { duty1FamilyId: f }), practice("2026-11-28", { duty1FamilyId: f })]);
    const html = await page("/", await makeGuardian(f));
    const today = `/practices/${await practiceId("2026-11-27")}`;
    const tomorrow = `/practices/${await practiceId("2026-11-28")}`;
    expect(cardClass(html, today)).toBe("card practice");
    expect(cardClass(html, tomorrow)).toBe("card practice");
    expect(mainOf(html)).not.toContain("past");
  });

  it("薄いカードは不透明度 0.65 で出す（日付と題名の文字の濃さの差を、ライトとダークの両方で 4.5 以上に保つ）", async () => {
    const html = await page("/schedule?m=2026-11");
    expect(html).toContain(".card.past { opacity: 0.65; }");
  });
});

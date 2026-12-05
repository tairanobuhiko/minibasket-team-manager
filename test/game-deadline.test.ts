import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame } from "../src/features/games/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const FORM = {
  title: "〇〇区民大会",
  date: "2026-12-19",
  meet_time: "8:30",
  end_time: "",
  place: "〇〇区総合体育館",
  dress: "",
  items: "",
  notes: "",
  target_division: "all",
  grade_min: "1",
  grade_max: "4",
  deadline: "2026-12-12T20:00",
};
const ERROR = "回答の締め切りは、試合の集合時刻までにしてください。";

const sewaninCookie = async () => loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
const countGames = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM games").first<{ n: number }>())!.n;

describe("回答の締め切りと試合の日", () => {
  it("締め切りが試合の集合時刻より後なら、保存せずにエラーを出す", async () => {
    const res = await postForm(testApp(), "/admin/games", { ...FORM, deadline: "2026-12-20T08:00" }, await sewaninCookie());
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(ERROR);
    expect(await countGames()).toBe(0);
  });

  it("同じ日でも、集合時刻より後の締め切りはエラーにする", async () => {
    const res = await postForm(testApp(), "/admin/games", { ...FORM, deadline: "2026-12-19T08:31" }, await sewaninCookie());
    expect(res.status).toBe(400);
    expect(await countGames()).toBe(0);
  });

  it("締め切りがちょうど集合時刻なら保存する", async () => {
    const res = await postForm(testApp(), "/admin/games", { ...FORM, deadline: "2026-12-19T08:30" }, await sewaninCookie());
    expect(res.status).toBe(302);
    expect(await countGames()).toBe(1);
  });

  it("確かめのための過去の日付は、今までどおり保存できる", async () => {
    const res = await postForm(testApp(), "/admin/games", { ...FORM, date: "2026-10-01", deadline: "2026-09-30T20:00" }, await sewaninCookie());
    expect(res.status).toBe(302);
    expect(await countGames()).toBe(1);
  });

  it("エラーで戻っても、入れていた内容を残し、エラーの文の位置へ画面を動かす", async () => {
    const res = await postForm(
      testApp(),
      "/admin/games",
      {
        ...FORM,
        end_time: "17:00",
        dress: "白ユニフォーム",
        items: "水筒",
        notes: "会場準備をお願いします。",
        target_division: "girls",
        grade_min: "3",
        grade_max: "5",
        ask_car: "1",
        deadline: "2026-12-20T08:00",
      },
      await sewaninCookie(),
    );
    const page = await res.text();
    expect(page).toContain('<form method="post" action="/admin/games#game-error">');
    expect(page).toContain('<p class="error" id="game-error">回答の締め切りは、試合の集合時刻までにしてください。</p>');
    expect(page).toContain('<input name="title" value="〇〇区民大会"');
    expect(page).toContain('<input type="date" name="date" value="2026-12-19"');
    expect(page).toContain('<input type="time" name="meet_time" value="8:30"');
    expect(page).toContain('<input type="time" name="end_time" value="17:00"');
    expect(page).toContain('<input name="place" value="〇〇区総合体育館"');
    expect(page).toContain(">白ユニフォーム</textarea>");
    expect(page).toContain(">水筒</textarea>");
    expect(page).toContain(">会場準備をお願いします。</textarea>");
    expect(page).toMatch(/<option value="girls" selected="">/);
    expect(page).toMatch(/<select name="grade_min">.*?<option value="3" selected="">/s);
    expect(page).toMatch(/<select name="grade_max">.*?<option value="5" selected="">/s);
    expect(page).toContain('<input type="checkbox" name="ask_car" value="1" checked=""/>');
    expect(page).toContain('<input type="datetime-local" name="deadline" value="2026-12-20T08:00"');
  });

  it("エラーで戻っても、個別に加えた子どもの選択が残る", async () => {
    // 2026-12-19 に 6 年の子（学年 1〜4 の範囲の外なので、個別に加える欄に出る）
    const sora = await makeChild(await makeFamily("中島"), { nameKana: "なかじま そら", gender: "girl", graduationYear: 2026 });
    const res = await postForm(
      testApp(),
      "/admin/games",
      { ...FORM, extra_child_ids: [String(sora)], deadline: "2026-12-20T08:00" },
      await sewaninCookie(),
    );
    expect(await res.text()).toContain(`<input type="checkbox" name="extra_child_ids" value="${sora}" checked=""/>`);
  });

  it("直すときも、締め切りが集合時刻より後ならエラーにする", async () => {
    const id = await createGame(env.DB, {
      title: "練習試合",
      date: "2026-12-19",
      meetTime: "08:30",
      endTime: "",
      place: "みなみ小",
      dress: "",
      items: "",
      notes: "",
      targetDivision: "all",
      gradeMin: 1,
      gradeMax: 6,
      deadline: "2026-12-12T20:00",
      askCar: false,
      answerBy: "child",
      extraChildIds: [],
    });
    const res = await postForm(testApp(), `/admin/games/${id}`, { ...FORM, title: "直した名前", deadline: "2026-12-25T20:00" }, await sewaninCookie());
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain(ERROR);
    // 直していた内容が残り、送り先は直す試合のまま
    expect(page).toContain('<input name="title" value="直した名前"');
    expect(page).toContain(`<form method="post" action="/admin/games/${id}#game-error">`);
    expect((await env.DB.prepare("SELECT deadline FROM games").first<{ deadline: string }>())!.deadline).toBe("2026-12-12T20:00");
  });
});

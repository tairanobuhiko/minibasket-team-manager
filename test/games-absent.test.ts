import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game } from "../src/features/games/repo";
import { ABSENT_SCRIPT } from "../src/features/games/routes";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const GAME: Omit<Game, "id"> = {
  title: "練習試合",
  date: "2027-01-10",
  meetTime: "08:45",
  endTime: "17:30",
  place: "体育館",
  dress: "白ユニフォーム",
  items: "水筒",
  notes: "",
  targetDivision: "girls",
  gradeMin: 1,
  gradeMax: 6,
  deadline: "2026-11-30T20:00",
  askCar: true,
  answerBy: "child",
  extraChildIds: [],
};
const ERROR_CAR = "子どもが全員「×」のときは、引率は「なし」、車出しは「出せない」を選んでください。";
const ERROR = "子どもが全員「×」のときは、引率は「なし」を選んでください。";

/** 桜井の家庭に、対象の女子 2 人と対象外の男子 1 人がいる */
async function setup(game: Partial<Game> = {}) {
  const gameId = await createGame(env.DB, { ...GAME, ...game });
  const sakurai = await makeFamily("桜井");
  const mei = await makeChild(sakurai, { nameKana: "さくらい めい", gender: "girl", graduationYear: 2028 });
  const rin = await makeChild(sakurai, { nameKana: "さくらい りん", gender: "girl", graduationYear: 2030 });
  const sou = await makeChild(sakurai, { nameKana: "さくらい そう", gender: "boy", graduationYear: 2029 });
  const cookie = await loginCookie(await makeGuardian(sakurai));
  return { gameId, sakurai, mei, rin, sou, cookie };
}

const answer = (s: Awaited<ReturnType<typeof setup>>, form: Record<string, string>, path = `/games/${s.gameId}/answer`, cookie = s.cookie) =>
  postForm(testApp(), path, { memo: "", seats: "0", ...form }, cookie);
const savedFamily = () => env.DB.prepare("SELECT escort, car FROM game_family_answers").first();

describe("対象の子どもが全員欠席なら、引率は「なし」、車出しは「出せない」だけ", () => {
  it("2 人とも「×」で引率が「なし」以外なら、保存せずにエラーを出す", async () => {
    const s = await setup();
    for (const escort of ["mother", "father", "both", "undecided"]) {
      const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort, car: "no" });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(ERROR_CAR);
    }
    expect(await savedFamily()).toBeNull();
  });

  it("2 人とも「×」で車出しが「出せない」以外なら、保存せずにエラーを出す", async () => {
    const s = await setup();
    for (const car of ["yes", "undecided"]) {
      const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort: "none", car, seats: "3" });
      expect(res.status).toBe(400);
    }
    expect(await savedFamily()).toBeNull();
  });

  it("2 人とも「×」で引率「なし」、車出し「出せない」なら保存する", async () => {
    const s = await setup();
    const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort: "none", car: "no" });
    expect(res.status).toBe(302);
    expect(await savedFamily()).toEqual({ escort: "none", car: "no" });
  });

  it("1 人でも「○」か「△」なら、今までどおり引率と車出しを選べる", async () => {
    const s = await setup();
    for (const other of ["yes", "maybe"]) {
      const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: other, escort: "mother", car: "yes", seats: "2" });
      expect(res.status).toBe(302);
    }
    expect(await savedFamily()).toEqual({ escort: "mother", car: "yes" });
  });

  it("対象でない子どもの回答は数えない（男子の「○」を混ぜても、女子 2 人が「×」なら引率は「なし」だけ）", async () => {
    const s = await setup();
    const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", [`answer_${s.sou}`]: "yes", escort: "mother", car: "no" });
    expect(res.status).toBe(400);
  });

  it("対象の子どもが 1 人だけの家庭でも同じ", async () => {
    const s = await setup({ gradeMin: 3, gradeMax: 6 }); // 2027-01 時点で 2028 卒は 4 年、2030 卒は 2 年
    const res = await answer(s, { [`answer_${s.mei}`]: "no", escort: "father", car: "no" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(ERROR_CAR);
    expect(await savedFamily()).toBeNull();
  });

  it("車出しを聞かない試合では、引率だけを確かめる", async () => {
    const s = await setup({ askCar: false });
    const ng = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort: "mother" });
    expect(ng.status).toBe(400);
    expect(await ng.text()).toContain(ERROR);
    const ok = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort: "none" });
    expect(ok.status).toBe(302);
  });

  it("世話人が家庭の代わりに回答するときも同じ", async () => {
    const s = await setup();
    const sewanin = await loginCookie(await makeGuardian(await makeFamily("中島"), "sewanin"));
    const path = `/games/${s.gameId}/answer?family_id=${s.sakurai}`;
    const res = await answer(s, { [`answer_${s.mei}`]: "no", [`answer_${s.rin}`]: "no", escort: "mother", car: "no" }, path, sewanin);
    expect(res.status).toBe(400);
    expect(await savedFamily()).toBeNull();
  });

  it("回答の画面に、全員「×」のときの案内とスクリプトを入れる", async () => {
    const s = await setup();
    const page = await (await testApp().request(`/games/${s.gameId}`, { headers: { cookie: s.cookie } }, env)).text();
    expect(page).toContain("data-absent-lock");
    expect(page).toContain("子どもが全員「×」なので、引率は「なし」、車出しは「出せない」になります。");
    expect(page).toContain(`<script>${ABSENT_SCRIPT}</script>`);
    expect(page).toContain(".choices label:has(input:disabled), input:disabled { opacity: 0.4; }");
  });
});

describe("回答の画面で、全員「×」を選んだら引率と車出しを決める", () => {
  type Input = { name: string; value: string; checked: boolean; disabled: boolean };
  /** 回答のフォームの代わり。子ども 2 人、引率、車出し、人数の欄 */
  function loadForm() {
    const radio = (name: string, value: string, checked = false): Input => ({ name, value, checked, disabled: false });
    const inputs = [
      ...["yes", "maybe", "no"].flatMap((v) => [radio("answer_1", v), radio("answer_2", v)]),
      ...["mother", "father", "both", "none", "undecided"].map((v) => radio("escort", v, v === "mother")),
      ...["yes", "no", "undecided"].map((v) => radio("car", v, v === "yes")),
    ];
    const seats = { value: "3", disabled: false };
    const note = { hidden: true };
    let onChange = () => {};
    const form = {
      querySelectorAll: (sel: string) => (sel.includes('name^="answer_"') ? inputs.filter((i) => i.name.startsWith("answer_")) : inputs.filter((i) => i.name === /name="(\w+)"/.exec(sel)![1])),
      querySelector: (sel: string) => (sel.includes("seats") ? seats : note),
      addEventListener: (_: string, f: () => void) => (onChange = f),
    };
    const document = { querySelector: () => form };
    new Function("document", ABSENT_SCRIPT)(document);
    const pick = (name: string, value: string) => {
      for (const i of inputs) if (i.name === name) i.checked = i.value === value;
      onChange();
    };
    const state = (name: string) => ({
      checked: inputs.find((i) => i.name === name && i.checked)?.value,
      enabled: inputs.filter((i) => i.name === name && !i.disabled).map((i) => i.value),
    });
    return { pick, state, seats, note };
  }

  it("2 人とも「×」にすると、引率は「なし」、車出しは「出せない」になり、ほかは押せない", () => {
    const f = loadForm();
    f.pick("answer_1", "no");
    expect(f.state("escort").enabled).toHaveLength(5); // 1 人だけではまだ決めない
    f.pick("answer_2", "no");
    expect(f.state("escort")).toEqual({ checked: "none", enabled: ["none"] });
    expect(f.state("car")).toEqual({ checked: "no", enabled: ["no"] });
    expect(f.seats).toEqual({ value: "0", disabled: true });
    expect(f.note.hidden).toBe(false);
  });

  it("「○」か「△」に戻すと、また選べる（選んだ値はそのまま）", () => {
    const f = loadForm();
    f.pick("answer_1", "no");
    f.pick("answer_2", "no");
    f.pick("answer_2", "maybe");
    expect(f.state("escort")).toEqual({ checked: "none", enabled: ["mother", "father", "both", "none", "undecided"] });
    expect(f.state("car").enabled).toEqual(["yes", "no", "undecided"]);
    expect(f.seats.disabled).toBe(false);
    expect(f.note.hidden).toBe(true);
  });
});

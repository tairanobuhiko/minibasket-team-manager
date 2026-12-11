import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createGame, type Game } from "../src/features/games/repo";
import { insertPractices, type NewPractice } from "../src/features/practices/repo";
import { PICK_ALL_SCRIPT } from "../src/views/bulk-delete";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const PRACTICE: NewPractice = {
  date: "2026-12-05",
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
};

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

const PICK_ALL = '<label class="pick-all"><input type="checkbox" id="pick-all"/>この月の枠をすべて選ぶ</label>';

const sewaninCookie = async () => loginCookie(await makeGuardian(await makeFamily("桜井"), "sewanin"));
const text = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const mainOf = (html: string) => html.slice(html.indexOf("<main>"), html.indexOf("</main>"));
const practiceCount = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM practices").first<{ n: number }>())!.n;

describe("練習と当番の登録の画面の「すべて選ぶ」", () => {
  it("月の枠の一覧の上に「この月の枠をすべて選ぶ」の欄を置き、動かすスクリプトを読み込む", async () => {
    await insertPractices(env.DB, [PRACTICE, { ...PRACTICE, date: "2026-12-12" }]);
    const html = mainOf(await text("/admin/practices?m=2026-12", await sewaninCookie()));
    expect(html).toContain(PICK_ALL);
    // 見出しと月を移るボタンの下、まとめて削除のフォームの中で、最初の枠の選ぶ欄より前
    const at = html.indexOf(PICK_ALL);
    expect(html.indexOf("<h2>12月の枠（2 件）</h2>")).toBeLessThan(at);
    expect(html.indexOf('href="/admin/practices?m=2027-01"')).toBeLessThan(at);
    expect(html.indexOf('action="/admin/practices/bulk-delete#bulk-error"')).toBeLessThan(at);
    expect(at).toBeLessThan(html.indexOf('name="ids"'));
    expect(html).toContain(`<script>${PICK_ALL_SCRIPT}</script>`);
  });

  it("「すべて選ぶ」の欄は名前を持たず、削除の送信に入らない", async () => {
    await insertPractices(env.DB, [PRACTICE]);
    const html = mainOf(await text("/admin/practices?m=2026-12", await sewaninCookie()));
    expect(html).toMatch(/<input type="checkbox" id="pick-all"\/>/);
    expect(html.match(/<input type="checkbox" name="ids"/g)?.length).toBe(1);
  });

  it("枠が 1 件もない月には出さない", async () => {
    await insertPractices(env.DB, [PRACTICE]);
    const html = mainOf(await text("/admin/practices?m=2027-01", await sewaninCookie()));
    expect(html).not.toContain('id="pick-all"');
    expect(html).not.toContain(PICK_ALL_SCRIPT);
  });

  it("すべて選んで削除すると、確認の画面にその月の全件が出て、その月の枠だけが消える", async () => {
    await insertPractices(env.DB, [PRACTICE, { ...PRACTICE, date: "2026-12-12" }, { ...PRACTICE, date: "2026-12-19" }, { ...PRACTICE, date: "2027-01-09" }]);
    const cookie = await sewaninCookie();
    const html = mainOf(await text("/admin/practices?m=2026-12", cookie));
    const ids = [...html.matchAll(/name="ids" value="(\d+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(3);
    const fields = { m: "2026-12", ids };
    const confirm = await postForm(testApp(), "/admin/practices/bulk-delete", fields, cookie);
    expect(await confirm.text()).toContain("3 件の練習を削除します");
    const res = await postForm(testApp(), "/admin/practices/bulk-delete/confirm", fields, cookie);
    expect(res.status).toBe(302);
    expect(await practiceCount()).toBe(1);
    const left = await env.DB.prepare("SELECT date FROM practices").first<{ date: string }>();
    expect(left!.date).toBe("2027-01-09");
  });

  it("「すべて選ぶ」の欄も、押せる範囲を 44px の高さにする", async () => {
    const html = await text("/admin/practices?m=2026-12", await sewaninCookie());
    expect(html).toMatch(/label\.pick-all \{[^}]*min-height: 44px;/);
  });
});

describe("試合の登録と集計の画面", () => {
  it("試合があっても「すべて選ぶ」は出さない", async () => {
    await createGame(env.DB, GAME);
    const cookie = await sewaninCookie();
    const html = mainOf(await text("/admin/games", cookie));
    expect(html).toContain('name="ids"');
    expect(html).not.toContain('id="pick-all"');
    expect(html).not.toContain(PICK_ALL_SCRIPT);
  });
});

describe("「すべて選ぶ」のスクリプト", () => {
  type Box = { checked: boolean; indeterminate: boolean; on: Record<string, () => void>; addEventListener(type: string, f: () => void): void };
  const box = (checked = false): Box => ({
    checked,
    indeterminate: false,
    on: {},
    addEventListener(type, f) {
      this.on[type] = f;
    },
  });

  /** 枠の選ぶ欄を initial の状態で並べ、スクリプトを動かす */
  function run(initial: boolean[]) {
    const boxes = initial.map((c) => box(c));
    const all = { ...box(), form: { querySelectorAll: (sel: string) => (sel === 'input[name="ids"]' ? boxes : []) } };
    const document = { getElementById: (id: string) => (id === "pick-all" ? all : null) };
    new Function("document", PICK_ALL_SCRIPT)(document);
    /** 押したときと同じく、チェックを切り替えてから change を起こす */
    const click = (b: Box) => {
      b.checked = !b.checked;
      b.on.change();
    };
    return { all, boxes, click };
  }

  it("「すべて選ぶ」を押すと全部の枠が選ばれ、もう一度押すと全部外れる", () => {
    const { all, boxes, click } = run([false, true, false]);
    click(all);
    expect(boxes.map((b) => b.checked)).toEqual([true, true, true]);
    expect(all.indeterminate).toBe(false);
    click(all);
    expect(boxes.map((b) => b.checked)).toEqual([false, false, false]);
    expect(all.indeterminate).toBe(false);
  });

  it("1 つずつ全部選ぶと「すべて選ぶ」にもチェックが付き、一部だけなら「一部を選んでいる」の印、全部外すとどちらも消える", () => {
    const { all, boxes, click } = run([false, false, false]);
    click(boxes[0]);
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    click(boxes[1]);
    click(boxes[2]);
    expect([all.checked, all.indeterminate]).toEqual([true, false]);
    click(boxes[1]);
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    click(boxes[0]);
    click(boxes[2]);
    expect([all.checked, all.indeterminate]).toEqual([false, false]);
  });

  it("開いたときにもう選ばれている枠があれば（戻るで戻ったときなど）、「すべて選ぶ」の印をそれに合わせる", () => {
    expect((({ all }) => [all.checked, all.indeterminate])(run([true, false]))).toEqual([false, true]);
    expect((({ all }) => [all.checked, all.indeterminate])(run([true, true]))).toEqual([true, false]);
  });

  it("「すべて選ぶ」の欄がない画面では何もしない", () => {
    expect(() => new Function("document", PICK_ALL_SCRIPT)({ getElementById: () => null })).not.toThrow();
  });
});

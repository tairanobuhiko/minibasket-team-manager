import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { listChildren, listFamilies } from "../src/features/families/repo";
import { insertPractices } from "../src/features/practices/repo";
import { compareKana } from "../src/lib/names";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

describe("かなの名前の比べ方", () => {
  it("カタカナはひらがなと同じ位置に並べる", () => {
    expect(["さくらい ショー", "さくらい そら", "おおの なつ", "さくらい しずく"].sort(compareKana)).toEqual([
      "おおの なつ",
      "さくらい しずく",
      "さくらい ショー",
      "さくらい そら",
    ]);
  });

  it("全角の空白は半角の空白と同じに扱い、短い苗字を先にする", () => {
    expect(["さくらいやし あお", "さくらい　そら"].sort(compareKana)).toEqual(["さくらい　そら", "さくらいやし あお"]);
  });
});

describe("子どもの並び順", () => {
  it("カタカナの名前も、ひらがなと同じ位置に並ぶ", async () => {
    const sakurai = await makeFamily("桜井");
    for (const nameKana of ["さくらい ショー", "さくらい そら", "さくらい しずく"]) await makeChild(sakurai, { nameKana, gender: "girl", graduationYear: 2029 });
    expect((await listChildren(env.DB)).map((c) => c.nameKana)).toEqual(["さくらい しずく", "さくらい ショー", "さくらい そら"]);
    expect((await listChildren(env.DB, sakurai)).map((c) => c.nameKana)).toEqual(["さくらい しずく", "さくらい ショー", "さくらい そら"]);
  });
});

describe("家庭の並び順", () => {
  it("子どもの名前（かな）の順に並べ、子どもがいない家庭は後ろに家庭名の順で並べる", async () => {
    await makeFamily("東野");
    const nakajima = await makeFamily("緑");
    const sakurai = await makeFamily("桜井");
    const oono = await makeFamily("おおの");
    await env.DB.prepare("INSERT INTO families (display_name, kind) VALUES ('コーチ', 'coach')").run();
    await makeChild(nakajima, { nameKana: "なかじま はると", gender: "boy", graduationYear: 2029 });
    // きょうだいは、名前の順でいちばん前の子で比べる。カタカナの名前もひらがなと同じに比べる
    await makeChild(sakurai, { nameKana: "クロバ ソラ", gender: "boy", graduationYear: 2030 });
    await makeChild(sakurai, { nameKana: "さくらい あお", gender: "girl", graduationYear: 2028 });
    await makeChild(oono, { nameKana: "おおの なつ", gender: "girl", graduationYear: 2027 });
    expect((await listFamilies(env.DB)).map((f) => f.displayName)).toEqual(["おおの", "桜井", "緑", "コーチ", "東野"]);
  });
});

describe("練習の画面の男女分け", () => {
  async function page() {
    const sakurai = await makeFamily("桜井");
    const nakajima = await makeFamily("緑");
    await makeChild(sakurai, { nameKana: "さくらい うみ", gender: "girl", graduationYear: 2029 });
    await makeChild(sakurai, { nameKana: "さくらい そら", gender: "boy", graduationYear: 2030 });
    await makeChild(nakajima, { nameKana: "なかじま ショー", gender: "girl", graduationYear: 2028 });
    await makeChild(nakajima, { nameKana: "なかじま はると", gender: "boy", graduationYear: 2029 });
    const absent = await makeChild(nakajima, { nameKana: "なかじま あお", gender: "girl", graduationYear: 2027 });
    const late = await makeChild(sakurai, { nameKana: "さくらい けん", gender: "boy", graduationYear: 2028 });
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
    const add = env.DB.prepare("INSERT INTO absences (practice_id, child_id, kind, memo, created_at) VALUES (?, ?, ?, '', 'x')");
    await env.DB.batch([add.bind(id, absent, "absent"), add.bind(id, late, "late")]);
    const cookie = await loginCookie(await makeGuardian(sakurai));
    return (await testApp().request(`/practices/${id}`, { headers: { cookie } }, env)).text();
  }
  /** 見出し（男子、女子）と、その下の子の名前を、出てくる順に */
  const outline = (html: string) => [...html.matchAll(/<(?:th colspan="3"|div) class="group">([^<]*)<\/(?:th|div)>|(?:<\/span>|<span>)([ぁ-ゖァ-ヺー ]+)(?:<span class="muted">|<\/span>)/g)].map((m) => m[1] ?? m[2]);

  it("参加予定を男子、女子の順に分け、それぞれの人数を出す（遅刻の子も参加予定に入る）", async () => {
    const html = await page();
    expect(outline(html.slice(html.indexOf("<h2>参加予定")))).toEqual([
      "男子（3人）",
      "さくらい けん",
      "さくらい そら",
      "なかじま はると",
      "女子（2人）",
      "さくらい うみ",
      "なかじま ショー",
    ]);
    expect(html).toContain("<h2>参加予定（5人）</h2>");
    // 欠席の連絡の一覧と同じく、1 つの枠の中に見出しを入れる
    expect(html.slice(html.indexOf("<h2>参加予定")).match(/<div class="card">/g)).toHaveLength(1);
  });

  it("欠席の連絡の一覧も、男子、女子の順に分ける", async () => {
    const html = await page();
    const section = html.slice(html.indexOf("<h2>欠席の連絡"), html.indexOf("<h2>自分の家庭の連絡"));
    expect(outline(section)).toEqual(["男子（1人）", "さくらい けん", "女子（1人）", "なかじま あお"]);
    // 男子と女子で列の位置がずれないよう、1 つの表に入れる
    expect(section.match(/<table/g)).toHaveLength(1);
  });
});

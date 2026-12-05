import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

// 世話人と係の入力画面で、エラーのときに入れていた内容を残し、エラーの文の位置まで画面を動かす（#99）

async function setup() {
  const sakurai = await makeFamily("桜井");
  const nakajima = await makeFamily("中島");
  return { sakurai, nakajima, sewanin: await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin")) };
}

const get = async (path: string, cookie: string) => (await testApp().request(path, { headers: { cookie } }, env)).text();
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe("練習の枠", () => {
  // 終了が開始より前になっている（エラーになる）入力
  const practice = (s: Awaited<ReturnType<typeof setup>>) => ({
    date: "2026-12-12",
    start_time: "14:00",
    end_time: "13:00",
    place: "〇〇区総合体育館",
    division: "girls",
    duty1_family_id: String(s.sakurai),
    duty2_family_id: String(s.nakajima),
    bag: "sat",
    bag_receiver_slot: "2",
    bag_pickup_place: "みなみ小",
    bag_pickup_date: "2026-12-06",
    memo: "体育館シューズを忘れずに",
  });

  function expectKept(page: string, s: Awaited<ReturnType<typeof setup>>) {
    expect(page).toContain('<input type="date" name="date" value="2026-12-12" required=""/>');
    expect(page).toContain('<input type="time" name="start_time" value="14:00" required=""/>');
    expect(page).toContain('<input type="time" name="end_time" value="13:00" required=""/>');
    expect(page).toContain('<input name="place" value="〇〇区総合体育館" required=""/>');
    expect(page).toContain('<option value="girls" selected="">');
    expect(page).toMatch(new RegExp(`<select name="duty1_family_id">.*?<option value="${s.sakurai}" selected="">`, "s"));
    expect(page).toMatch(new RegExp(`<select name="duty2_family_id">.*?<option value="${s.nakajima}" selected="">`, "s"));
    expect(page).toContain('<option value="sat" selected="">');
    expect(page).toContain('<option value="2" selected="">当番 2</option>');
    expect(page).toContain('<input name="bag_pickup_place" value="みなみ小" placeholder="みなみ小"/>');
    expect(page).toContain('<input type="date" name="bag_pickup_date" value="2026-12-06"/>');
    expect(page).toContain('<input name="memo" value="体育館シューズを忘れずに"/>');
    expect(page).toContain('<p class="error" id="practice-error">終了が開始より前になっています。</p>');
  }

  it("1 枠ずつ追加でエラーになったら、入力欄を開いたまま入れていた内容を残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/admin/practices", practice(s), s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expectKept(page, s);
    expect(page).toContain('<form method="post" action="/admin/practices#practice-error">');
    expect(page).toMatch(/<details open="">\s*<summary>入力欄を開く<\/summary>/);
    expect(await count("practices")).toBe(0);
  });

  it("1 枠ずつ追加で時間が重なったときも、警告の位置まで画面を動かす", async () => {
    const s = await setup();
    const ok = { ...practice(s), start_time: "13:00", end_time: "15:00" };
    await postForm(testApp(), "/admin/practices", ok, s.sewanin);
    const res = await postForm(testApp(), "/admin/practices", { ...ok, start_time: "14:00", end_time: "16:00" }, s.sewanin);
    const page = await res.text();
    expect(page).toContain('<div class="warn" id="practice-error">');
    expect(page).toContain('<input type="time" name="start_time" value="14:00" required=""/>');
  });

  it("枠を直してエラーになったら、保存してある内容ではなく、入れていた内容を残す", async () => {
    const s = await setup();
    await postForm(testApp(), "/admin/practices", { ...practice(s), date: "2026-12-05", start_time: "9:00", place: "みなみ小", memo: "" }, s.sewanin);
    const id = (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
    const res = await postForm(testApp(), `/admin/practices/${id}`, practice(s), s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expectKept(page, s);
    expect(page).toContain(`<form method="post" action="/admin/practices/${id}#practice-error">`);
  });

  it("貼り付けでエラーになったら、貼り付けた行に加えて年も残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/admin/practices/paste?m=2026-12", { year: "2027", rows: "1/9,12:00,14:45,みなみ小,合同,佐藤,,,,," }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain('<input name="year" type="number" value="2027" required=""/>');
    expect(page).toContain("1/9,12:00");
    expect(page).toContain('<form method="post" action="/admin/practices/paste#paste-error">');
    expect(page).toContain('<div class="warn" id="paste-error">');
  });
});

describe("動画", () => {
  it("エラーになったら、タイトル、日付、リンクを残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/admin/videos", { title: "〇〇区大会 1 回戦", date: "2026-11-23", youtube_url: "https://example.com/v" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain('<form method="post" action="/admin/videos#video-error">');
    expect(page).toContain('<input name="title" value="〇〇区大会 1 回戦" required="" placeholder="〇〇区大会 1 回戦"/>');
    expect(page).toContain('<input type="date" name="date" value="2026-11-23" required=""/>');
    expect(page).toContain('<input name="youtube_url" value="https://example.com/v" required="" placeholder="https://youtu.be/..."/>');
    expect(page).toContain('<p class="error" id="video-error">YouTube のリンクを入れてください');
    expect(await count("videos")).toBe(0);
  });
});

describe("家庭と子ども", () => {
  it("家庭の追加でエラーになったら、表示名に加えて種類も残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/admin/families", { display_name: "桜井", kind: "coach" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain('<form method="post" action="/admin/families#family-error">');
    expect(page).toContain('<input name="display_name" value="桜井" required=""/>');
    expect(page).toContain('<input type="radio" name="kind" value="coach" checked=""/>');
    expect(page).toContain('<input type="radio" name="kind" value="member"/>');
    expect(page).toContain('<p class="error" id="family-error">同じ名前の家庭があります。');
  });

  it("家庭の名前を変えてエラーになったら、入れた名前を残し、名前の欄の下にエラーの文を出してそこまで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), `/admin/families/${s.sakurai}/rename`, { display_name: "中島" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toMatch(
      new RegExp(
        `<form method="post" action="/admin/families/${s.sakurai}/rename#rename-error" class="inline">\\s*<input name="display_name" value="中島" required=""/>`,
      ),
    );
    expect(page).toContain('<p class="error" id="rename-error">同じ名前の家庭があります。');
    expect(page.match(/同じ名前の家庭があります/g)?.length).toBe(1);
  });

  it("子どもの追加でエラーになったら、入力欄を開いたまま名前、性別、学年を残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), `/admin/families/${s.sakurai}/children`, { name_kana: "桜井はな", gender: "girl", grade: "3" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toMatch(
      new RegExp(`<details open="">\\s*<summary>子どもを追加する</summary>\\s*<form method="post" action="/admin/families/${s.sakurai}/children#child-error">`),
    );
    expect(page).toContain('<input name="name_kana" value="桜井はな" required="" placeholder="なかじま しょう"/>');
    expect(page).toContain('<input type="radio" name="gender" value="girl" checked="" required=""/>');
    expect(page).toContain('<option value="3" selected="">3年</option>');
    expect(page).toContain('<p class="error" id="child-error">名前はひらがなかカタカナで入れてください');
    expect(page.match(/名前はひらがなかカタカナで/g)?.length).toBe(1);
  });

  it("子どもを直してエラーになったら、その子の欄だけを開いて入れていた内容を残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const hana = await makeChild(s.sakurai, { nameKana: "さくらい はな", gender: "girl", graduationYear: 2028 });
    await makeChild(s.sakurai, { nameKana: "さくらい そら", gender: "boy", graduationYear: 2030 });
    const res = await postForm(testApp(), `/admin/children/${hana}`, { name_kana: "桜井 花", gender: "girl", grade: "5" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toMatch(
      new RegExp(`<details open="">\\s*<summary>直す</summary>\\s*<form method="post" action="/admin/children/${hana}#child-error">`),
    );
    expect(page.match(/<details open="">/g)?.length).toBe(1);
    expect(page).toContain('<input name="name_kana" value="桜井 花" required="" placeholder="なかじま しょう"/>');
    expect(page).toContain('<option value="5" selected="">5年</option>');
    expect(page).toContain('<p class="error" id="child-error">名前はひらがなかカタカナで入れてください');
    expect((await env.DB.prepare("SELECT name_kana FROM children WHERE id = ?").bind(hana).first<{ name_kana: string }>())!.name_kana).toBe(
      "さくらい はな",
    );
  });

  it("エラーがないときは、子どもの入力欄は閉じたまま、今の内容を出す", async () => {
    const s = await setup();
    await makeChild(s.sakurai, { nameKana: "さくらい はな", gender: "girl", graduationYear: 2028 });
    const page = await get(`/admin/families/${s.sakurai}`, s.sewanin);
    expect(page).not.toContain('<details open="">');
    expect(page).toContain('<input name="name_kana" value="さくらい はな" required="" placeholder="なかじま しょう"/>');
    expect(page).toContain('<option value="1" selected="">1年</option>');
  });
});

describe("お知らせ", () => {
  it("書いてエラーになったら、入れていた内容は今までどおり残し、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    const res = await postForm(testApp(), "/notices", { title: "", body: "靴をそろえてください。", action: "publish" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain('<form method="post" action="/notices#notice-error">');
    expect(page).toContain("靴をそろえてください。");
    expect(page).toContain('<p class="error" id="notice-error">タイトルを入れてください。</p>');
  });

  it("直してエラーになったときも、エラーの文まで画面を動かす", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", { title: "体育館の使い方", body: "", action: "publish" }, s.sewanin);
    const id = (await env.DB.prepare("SELECT id FROM notices").first<{ id: number }>())!.id;
    const res = await postForm(testApp(), `/notices/${id}`, { title: "", body: "直した本文", action: "publish" }, s.sewanin);
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain(`<form method="post" action="/notices/${id}#notice-error">`);
    expect(page).toContain("直した本文");
  });
});

describe("画面を動かす先", () => {
  it("エラーの文が上に固定した見出しの下に隠れないよう、飛び先の上に見出しの分の余白をとる", async () => {
    const s = await setup();
    expect(await get("/admin/videos", s.sewanin)).toMatch(/html \{[^}]*scroll-padding-top: 5rem;/);
  });
});

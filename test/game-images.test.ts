import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import ops from "../docs/運用手順書.md?raw";
import privacy from "../docs/個人情報の取り扱い.md?raw";
import readme from "../README.md?raw";
import { cleanup } from "../src/cron/cleanup";
import { gameImageLimitMessage, gameImageResultMessage, MAX_IMAGES_PER_GAME } from "../src/features/games/images";
import { createGame, type Game } from "../src/features/games/repo";
import { MAX_NOTICE_IMAGE_BYTES } from "../src/features/notices/images";
import { clearDb, loginCookie, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

const GAME: Omit<Game, "id"> = {
  title: "冬季大会",
  date: "2026-12-12",
  meetTime: "08:45",
  endTime: "15:00",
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

/** 登録の画面から送る値（image_ids は、載せた画像の番号） */
const FORM = {
  answer_by: "child",
  title: "冬季大会",
  date: "2026-12-12",
  meet_time: "08:45",
  end_time: "15:00",
  place: "みなみ小",
  dress: "",
  items: "",
  notes: "",
  target_division: "all",
  grade_min: "1",
  grade_max: "6",
  deadline: "2026-12-10T20:00",
};

/** JPEG の先頭と末尾だけを持つ小さなデータ（中身の絵は問わない） */
function jpeg(size = 64): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  b.set([0xff, 0xd9], size - 2);
  return b;
}

/** 画面のスクリプトと同じく、画像をファイルとして multipart で送る */
function postImage(bytes: Uint8Array, cookie: string, type = "image/jpeg") {
  const body = new FormData();
  body.append("image", new File([bytes], "image.jpg", { type }));
  return testApp().request("/admin/games/images", { method: "POST", headers: { origin: "https://minibasket.example", cookie }, body }, env);
}

const get = (path: string, cookie = "") => testApp().request(path, { headers: { cookie } }, env);
const imagesOf = async (gameId: number | null) =>
  (
    await env.DB.prepare(`SELECT id FROM game_images WHERE game_id ${gameId === null ? "IS NULL" : "= ?"} ORDER BY id`)
      .bind(...(gameId === null ? [] : [gameId]))
      .all<{ id: number }>()
  ).results.map((r) => r.id);
const lastGameId = async () => (await env.DB.prepare("SELECT id FROM games ORDER BY id DESC").first<{ id: number }>())!.id;

async function setup() {
  const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
  const parent = await loginCookie(await makeGuardian(await makeFamily("桜井")));
  return { sewanin, parent };
}

/** 画像を送り、返ってきた画像の番号を返す */
async function upload(cookie: string): Promise<number> {
  const res = await postImage(jpeg(), cookie);
  expect(res.status).toBe(200);
  return Number(await res.text());
}

describe("試合の画像を送る", () => {
  it("試合の管理ができる人が JPEG を送ると、保存して画像の番号を返す（まだどの試合にも付いていない）", async () => {
    const s = await setup();
    const id = await upload(s.sewanin);
    expect(await imagesOf(null)).toEqual([id]);
  });

  it("保護者は送れない", async () => {
    const s = await setup();
    expect((await postImage(jpeg(), s.parent)).status).toBe(403);
    expect(await imagesOf(null)).toEqual([]);
  });

  it("JPEG でないものと、大きすぎるものは断る", async () => {
    const s = await setup();
    expect((await postImage(new TextEncoder().encode("<svg/>"), s.sewanin, "image/svg+xml")).status).toBe(400);
    expect((await postImage(new TextEncoder().encode("not a jpeg"), s.sewanin)).status).toBe(400);
    expect((await postImage(jpeg(MAX_NOTICE_IMAGE_BYTES + 1), s.sewanin)).status).toBe(400);
    expect(await imagesOf(null)).toEqual([]);
  });
});

describe("試合に画像を付けて保存する", () => {
  it("登録すると、送った画像が選んだ順に試合に付く", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    const b = await upload(s.sewanin);
    expect((await postForm(testApp(), "/admin/games", { ...FORM, image_ids: [String(a), String(b)] }, s.sewanin)).status).toBe(302);
    expect(await imagesOf(await lastGameId())).toEqual([a, b]);
  });

  it("6 枚以上は保存せず、理由を出す。載せた画像は入力の画面に残す", async () => {
    const s = await setup();
    const ids: string[] = [];
    for (let i = 0; i < MAX_IMAGES_PER_GAME + 1; i++) ids.push(String(await upload(s.sewanin)));
    const res = await postForm(testApp(), "/admin/games", { ...FORM, image_ids: ids }, s.sewanin);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(`画像は 1 つの試合に ${MAX_IMAGES_PER_GAME} 枚までです。× で外してから保存してください。`);
    for (const id of ids) expect(html).toContain(`<input type="hidden" name="image_ids" value="${id}"/>`);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM games").first<{ n: number }>())!.n).toBe(0);
  });

  it("直す画面に今の画像が並び、外して保存すると、その画像は消える", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    const b = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: [String(a), String(b)] }, s.sewanin);
    const id = await lastGameId();
    const edit = await (await get(`/admin/games/${id}/edit`, s.sewanin)).text();
    expect(edit).toContain(`<img src="/games/images/${a}" alt=""/><input type="hidden" name="image_ids" value="${a}"/>`);
    expect(edit).toContain(`<input type="hidden" name="image_ids" value="${b}"/>`);
    await postForm(testApp(), `/admin/games/${id}`, { ...FORM, image_ids: String(b) }, s.sewanin);
    expect(await imagesOf(id)).toEqual([b]);
    expect(await imagesOf(null)).toEqual([]);
  });

  it("ほかの試合の画像の番号を送っても、取り上げない", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: String(a) }, s.sewanin);
    const first = await lastGameId();
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: String(a) }, s.sewanin);
    expect(await imagesOf(first)).toEqual([a]);
    expect(await imagesOf(await lastGameId())).toEqual([]);
  });

  it("試合を消すと、画像も消える", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: String(a) }, s.sewanin);
    await postForm(testApp(), `/admin/games/${await lastGameId()}/delete`, {}, s.sewanin);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM game_images").first<{ n: number }>())!.n).toBe(0);
  });

  it("試合を複製しても、画像は写さない", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: String(a) }, s.sewanin);
    const copy = await (await get(`/admin/games/${await lastGameId()}/copy`, s.sewanin)).text();
    expect(copy).not.toContain('name="image_ids"');
    expect(copy).toContain("data-game-image-upload");
  });
});

describe("登録の画面の画像の欄", () => {
  it("写真を何枚でも選べるボタンと、5 枚までと子どもの写真を載せない注意を出す。家庭ごとに聞く募集でも出す", async () => {
    const s = await setup();
    const page = await (await get("/admin/games/new", s.sewanin)).text();
    const field = page.slice(page.indexOf("data-game-image-upload"));
    expect(field).toContain('<input type="file" accept="image/*" multiple=""/>');
    expect(field).toContain(`1 つの試合に ${MAX_IMAGES_PER_GAME} 枚まで`);
    expect(field).toContain("子どもが写った写真は載せないでください。");
    // 注意事項のすぐ下に置き、家庭ごとに聞くときに隠す欄（data-child-only）には入れない
    const between = page.slice(page.indexOf('name="notes"'), page.indexOf("data-game-image-upload"));
    expect(between).not.toContain("data-child-only");
    expect(between).not.toContain('name="target_division"');
  });

  it("画像のスクリプトは、長い辺 1280px の JPEG に作り直して送り、ブラウザが JavaScript として読める", async () => {
    const s = await setup();
    const page = await (await get("/admin/games/new", s.sewanin)).text();
    const start = page.indexOf("<script>", page.indexOf("data-game-image-upload")) + "<script>".length;
    const code = page.slice(start, page.indexOf("</script>", start));
    expect(code).toContain("1280");
    expect(code).toContain('"image/jpeg"');
    expect(code).toContain('"image_ids"');
    expect(() => new Function(code)).not.toThrow();
  });

  it("選びすぎたときと、送り終えたときの案内", () => {
    expect(gameImageLimitMessage(0, 5, 5)).toBeNull();
    expect(gameImageLimitMessage(0, 6, 5)).toBe("6 枚選びましたが、画像は 1 つの試合に 5 枚までです。どの画像も載せていません。5 枚以内で選び直してください。");
    expect(gameImageLimitMessage(3, 3, 5)).toBe(
      "3 枚選びましたが、画像は 1 つの試合に 5 枚までです。どの画像も載せていません。もう 3 枚あるので、あと 2 枚以内で選び直してください。",
    );
    expect(gameImageLimitMessage(5, 1, 5)).toBe("1 枚選びましたが、画像は 1 つの試合に 5 枚までです。どの画像も載せていません。もう 5 枚あるので、× で外してから選んでください。");
    expect(gameImageResultMessage(2, 0)).toBe("画像を 2 枚載せました。保存すると、試合の案内に出ます。");
    expect(gameImageResultMessage(3, 1)).toBe("3 枚のうち 1 枚は載せられませんでした。電波のよいところでもう一度選ぶか、別の画像を選んでください。");
    expect(gameImageResultMessage(1, 1)).toBe("この画像は載せられませんでした。電波のよいところでもう一度選ぶか、別の画像を選んでください。");
  });
});

describe("試合の案内の画面", () => {
  it("画像を、会場の枠のすぐ下に横に並べ、何枚目かを出す。押すと画像だけを開いて拡大できる", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    const b = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, notes: "雨天決行", image_ids: [String(a), String(b)] }, s.sewanin);
    const html = await (await get(`/games/${await lastGameId()}`, s.parent)).text();
    expect(html).toContain(
      `<div class="game-images-track"><a href="/games/images/${a}" target="_blank" rel="noopener"><img src="/games/images/${a}" alt="試合の画像 1 / 2" loading="lazy"/></a><a href="/games/images/${b}"`,
    );
    expect(html).toContain('<p class="muted game-images-count" aria-hidden="true">1 / 2</p>');
    const at = html.indexOf('class="game-images-track"');
    expect(at).toBeGreaterThan(html.indexOf("みなみ小"));
    expect(at).toBeLessThan(html.indexOf("<h2>注意事項</h2>"));
  });

  it("画像がない試合には、画像の欄を出さない", async () => {
    const s = await setup();
    const id = await createGame(env.DB, GAME);
    expect(await (await get(`/games/${id}`, s.parent)).text()).not.toContain('class="game-images"');
  });

  it("画像は、ログインした人だけが開ける。共有の場所には残さない", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    const res = await get(`/games/images/${a}`, s.parent);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
    expect((await get(`/games/images/${a}`)).status).toBe(302);
    expect((await get("/games/images/999", s.parent)).status).toBe(404);
  });
});

describe("掃除", () => {
  it("どの試合にも付かないまま 1 日たった画像を消し、試合に付いた画像は残す", async () => {
    const s = await setup();
    const loose = await upload(s.sewanin);
    const kept = await upload(s.sewanin);
    await postForm(testApp(), "/admin/games", { ...FORM, image_ids: String(kept) }, s.sewanin);
    await env.DB.prepare("UPDATE game_images SET created_at = '2026-11-25T00:00:00.000Z'").run();
    const result = await cleanup(env.DB, new Date("2026-11-27T00:00:00Z"));
    expect(result.gameImages).toBe(1);
    expect(await imagesOf(null)).toEqual([]);
    expect(await imagesOf(await lastGameId())).toEqual([kept]);
    expect(loose).not.toBe(kept);
  });
});

describe("資料", () => {
  it("運用手順書、個人情報の取り扱い、README に試合の画像のことを書く", () => {
    expect(ops).toContain("トーナメント表");
    expect(privacy).toContain("| 試合の画像（トーナメント表やタイムテーブルなど） | 試合を登録した人 |");
    expect(privacy).toContain("| 試合の画像 | 見られる | 見られる |");
    expect(privacy).toContain("| 試合の画像 | 試合と一緒に消えます。外した画像と、保存しなかった画像も、自動で消えます |");
    expect(readme).toContain("試合の画像");
  });
});

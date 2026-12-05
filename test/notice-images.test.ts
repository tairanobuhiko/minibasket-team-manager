import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup } from "../src/cron/cleanup";
import { MAX_NOTICE_IMAGE_BYTES } from "../src/features/notices/images";
import { clearDb, loginCookie, makeFamily, makeGuardian, NOW, postForm, testApp } from "./helpers";

beforeEach(clearDb);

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
  return testApp().request("/notices/images", { method: "POST", headers: { origin: "https://minibasket.example", cookie }, body }, env);
}

const get = (path: string, cookie = "") => testApp().request(path, { headers: { cookie } }, env);
const count = async (where = "1 = 1") => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM notice_images WHERE ${where}`).first<{ n: number }>())!.n;
const lastNoticeId = async () => (await env.DB.prepare("SELECT id FROM notices ORDER BY id DESC").first<{ id: number }>())!.id;

async function setup() {
  const sewanin = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
  const parent = await loginCookie(await makeGuardian(await makeFamily("桜井")));
  return { sewanin, parent };
}

/** 画像を送り、本文に入れる書き方（![](/notices/images/番号)）を返す */
async function upload(cookie: string): Promise<string> {
  const res = await postImage(jpeg(), cookie);
  expect(res.status).toBe(200);
  return res.text();
}

describe("画像を送る", () => {
  it("世話人が JPEG を送ると、保存して本文に入れる書き方を返す（まだどのお知らせにも付いていない）", async () => {
    const s = await setup();
    const snippet = await upload(s.sewanin);
    expect(snippet).toMatch(/^!\[\]\(\/notices\/images\/\d+\)$/);
    expect(await count("notice_id IS NULL")).toBe(1);
  });

  it("ログインしていないと送れない", async () => {
    expect((await postImage(jpeg(), "")).status).toBe(302);
    expect(await count()).toBe(0);
  });

  it("JPEG でないものと、大きすぎるものは断る", async () => {
    const s = await setup();
    expect((await postImage(new TextEncoder().encode("<svg/>"), s.sewanin, "image/svg+xml")).status).toBe(400);
    expect((await postImage(new TextEncoder().encode("not a jpeg"), s.sewanin)).status).toBe(400);
    expect((await postImage(jpeg(MAX_NOTICE_IMAGE_BYTES + 1), s.sewanin)).status).toBe(400);
    expect(await count()).toBe(0);
  });
});

describe("画像を見る", () => {
  it("ログインした人は開ける", async () => {
    const s = await setup();
    const id = (await upload(s.sewanin)).match(/\d+/)![0];
    const res = await get(`/notices/images/${id}`, s.parent);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg());
  });

  it("ログインしていないと開けない", async () => {
    const s = await setup();
    const id = (await upload(s.sewanin)).match(/\d+/)![0];
    const res = await get(`/notices/images/${id}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
  });
});

describe("お知らせと画像", () => {
  it("本文に入れた画像は、投稿するとそのお知らせのものになり、お知らせの画面に出る", async () => {
    const s = await setup();
    const snippet = await upload(s.sewanin);
    expect((await postForm(testApp(), "/notices", { title: "会場の地図", body: `体育館はここです。\n\n${snippet}` }, s.sewanin)).status).toBe(302);
    const id = await lastNoticeId();
    expect(await count(`notice_id = ${id}`)).toBe(1);
    const page = await (await get(`/notices/${id}`, s.parent)).text();
    expect(page).toMatch(/<img src="\/notices\/images\/\d+" alt="" loading="lazy">/);
  });

  it("画像は 1 つのお知らせに 5 枚まで。6 枚あると投稿せず、理由を出す", async () => {
    const s = await setup();
    const snippets = [];
    for (let i = 0; i < 6; i++) snippets.push(await upload(s.sewanin));
    const res = await postForm(testApp(), "/notices", { title: "写真", body: snippets.join("\n") }, s.sewanin);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("画像は 1 つのお知らせに 5 枚までです。");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM notices").first<{ n: number }>())!.n).toBe(0);
    const ok = await postForm(testApp(), "/notices", { title: "写真", body: snippets.slice(0, 5).join("\n") }, s.sewanin);
    expect(ok.status).toBe(302);
  });

  it("直すときに本文から消した画像は消し、残した画像と新しく入れた画像は付ける", async () => {
    const s = await setup();
    const [a, b, c] = [await upload(s.sewanin), await upload(s.sewanin), await upload(s.sewanin)];
    await postForm(testApp(), "/notices", { title: "地図", body: `${a}\n${b}` }, s.sewanin);
    const id = await lastNoticeId();
    await postForm(testApp(), `/notices/${id}`, { title: "地図", body: `${b}\n${c}` }, s.sewanin);
    const left = await env.DB.prepare(`SELECT id FROM notice_images WHERE notice_id = ? ORDER BY id`).bind(id).all<{ id: number }>();
    expect(left.results.map((r) => `![](/notices/images/${r.id})`)).toEqual([b, c]);
    expect(await count()).toBe(2);
  });

  it("ほかのお知らせの画像の書き方を本文に写しても、その画像を取り上げない", async () => {
    const s = await setup();
    const a = await upload(s.sewanin);
    await postForm(testApp(), "/notices", { title: "1 つ目", body: a }, s.sewanin);
    const first = await lastNoticeId();
    await postForm(testApp(), "/notices", { title: "2 つ目", body: a }, s.sewanin);
    await postForm(testApp(), `/notices/${await lastNoticeId()}`, { title: "2 つ目", body: "" }, s.sewanin);
    expect(await count(`notice_id = ${first}`)).toBe(1);
  });

  it("お知らせを消すと、画像も消える", async () => {
    const s = await setup();
    await postForm(testApp(), "/notices", { title: "地図", body: await upload(s.sewanin) }, s.sewanin);
    await postForm(testApp(), `/notices/${await lastNoticeId()}/delete`, {}, s.sewanin);
    expect(await count()).toBe(0);
  });
});

describe("毎日の掃除", () => {
  it("どのお知らせにも付いていない画像は、送ってから 1 日たったら消す", async () => {
    const s = await setup();
    const old = (await upload(s.sewanin)).match(/\d+/)![0];
    await env.DB.prepare("UPDATE notice_images SET created_at = ? WHERE id = ?").bind("2026-11-26T02:59:00.000Z", old).run();
    await upload(s.sewanin);
    await postForm(testApp(), "/notices", { title: "地図", body: await upload(s.sewanin) }, s.sewanin);
    await env.DB.prepare("UPDATE notice_images SET created_at = ? WHERE notice_id IS NOT NULL").bind("2026-01-01T00:00:00.000Z").run();
    const result = await cleanup(env.DB, NOW);
    expect(result).toMatchObject({ noticeImages: 1 });
    expect(await count()).toBe(2);
    expect(await count(`id = ${old}`)).toBe(0);
  });
});

describe("お知らせの入力画面", () => {
  it("「画像を載せる」の欄があり、送り先と、子どもが写った写真は載せない決まりを書く", async () => {
    const s = await setup();
    const page = await (await get("/notices/new", s.sewanin)).text();
    expect(page).toContain('<div class="notice-image-upload" data-notice-image-upload="/notices/images">');
    expect(page).toContain('<input type="file" accept="image/*" multiple=""/>');
    expect(page).toContain("子どもが写った写真は載せないでください。");
    expect(page).toContain("1 つのお知らせに 5 枚まで");
  });

  it("画像のスクリプトは、長い辺 1280px の JPEG に作り直して送り、ブラウザが JavaScript として読める", async () => {
    const s = await setup();
    const page = await (await get("/notices/new", s.sewanin)).text();
    const start = page.indexOf("<script>", page.indexOf("data-notice-image-upload")) + "<script>".length;
    const code = page.slice(start, page.indexOf("</script>", start));
    expect(code).toContain("1280");
    expect(code).toContain('"image/jpeg"');
    expect(() => new Function(code)).not.toThrow();
  });
});

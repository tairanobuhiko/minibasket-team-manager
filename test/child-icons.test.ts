import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup } from "../src/cron/cleanup";
import { deleteChild, deleteFamily } from "../src/features/families/repo";
import { insertPractices } from "../src/features/practices/repo";
import { clearDb, loginCookie, makeChild, makeFamily, makeGuardian, postForm, testApp } from "./helpers";

beforeEach(clearDb);

/** JPEG の先頭と末尾だけを持つ小さなデータ（中身の絵は問わない） */
function jpeg(size = 64): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  b.set([0xff, 0xd9], size - 2);
  return b;
}

/** 画面のスクリプトと同じく、画像をファイルとして multipart で送る */
function postIcon(path: string, bytes: Uint8Array, cookie: string, type = "image/jpeg") {
  const body = new FormData();
  body.append("icon", new File([bytes], "icon.jpg", { type }));
  return testApp().request(path, { method: "POST", headers: { origin: "https://minibasket.example", cookie }, body }, env);
}

async function iconCount(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM child_icons").first<{ n: number }>())!.n;
}

async function setup() {
  const mine = await makeFamily("たいら");
  const sora = await makeChild(mine, { nameKana: "たいら そら", gender: "boy", graduationYear: 2030 });
  const parent = await loginCookie(await makeGuardian(mine));
  const other = await makeFamily("おおの");
  const ken = await makeChild(other, { nameKana: "おおの けん", gender: "boy", graduationYear: 2029 });
  const sewanin = await loginCookie(await makeGuardian(await makeFamily("せわにん"), "sewanin"));
  return { mine, sora, parent, other, ken, sewanin };
}

describe("子どものアイコン画像", () => {
  it("家庭は自分の子に画像を登録でき、ログインした人は画像を開ける", async () => {
    const s = await setup();
    const res = await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    expect(res.status).toBe(200);
    const img = await testApp().request(`/children/${s.sora}/icon`, { headers: { cookie: s.sewanin } }, env);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(img.headers.get("cache-control")).toContain("private");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(jpeg());
  });

  it("登録し直すと画像が差し替わる", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(64), s.parent);
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(80), s.parent);
    expect(await iconCount()).toBe(1);
    const img = await testApp().request(`/children/${s.sora}/icon`, { headers: { cookie: s.parent } }, env);
    expect((await img.arrayBuffer()).byteLength).toBe(80);
  });

  it("ログインしていないと画像を開けない", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    const res = await testApp().request(`/children/${s.sora}/icon`, {}, env);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
  });

  it("画像のない子は 404", async () => {
    const s = await setup();
    const res = await testApp().request(`/children/${s.sora}/icon`, { headers: { cookie: s.parent } }, env);
    expect(res.status).toBe(404);
  });

  it("ほかの家庭の子には登録も削除もできない（世話人の登録もできない）", async () => {
    const s = await setup();
    expect((await postIcon(`/family/children/${s.ken}/icon`, jpeg(), s.parent)).status).toBe(403);
    expect((await postIcon(`/family/children/${s.ken}/icon`, jpeg(), s.sewanin)).status).toBe(403);
    await postIcon(`/family/children/${s.ken}/icon`, jpeg(), await loginCookie(await makeGuardian(s.other)));
    expect((await postForm(testApp(), `/family/children/${s.ken}/icon/delete`, {}, s.parent)).status).toBe(403);
    expect(await iconCount()).toBe(1);
  });

  it("家庭は自分の子の画像を消せる", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    const res = await postForm(testApp(), `/family/children/${s.sora}/icon/delete`, {}, s.parent);
    expect(res.status).toBe(302);
    expect(await iconCount()).toBe(0);
  });

  it("世話人はほかの家庭の子の画像を消せる", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.ken}/icon`, jpeg(), await loginCookie(await makeGuardian(s.other)));
    const res = await postForm(testApp(), `/admin/children/${s.ken}/icon/delete`, {}, s.sewanin);
    expect(res.status).toBe(302);
    expect(await iconCount()).toBe(0);
  });

  it("保護者は世話人用の削除を使えない", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.ken}/icon`, jpeg(), await loginCookie(await makeGuardian(s.other)));
    expect((await postForm(testApp(), `/admin/children/${s.ken}/icon/delete`, {}, s.parent)).status).toBe(403);
    expect(await iconCount()).toBe(1);
  });

  it("JPEG 以外と 100KB を超える画像は受け付けない", async () => {
    const s = await setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    expect((await postIcon(`/family/children/${s.sora}/icon`, png, s.parent, "image/png")).status).toBe(400);
    expect((await postIcon(`/family/children/${s.sora}/icon`, png, s.parent, "image/jpeg")).status).toBe(400);
    expect((await postIcon(`/family/children/${s.sora}/icon`, jpeg(100 * 1024 + 1), s.parent)).status).toBe(400);
    expect((await postIcon(`/family/children/${s.sora}/icon`, jpeg(100 * 1024), s.parent)).status).toBe(200);
    expect(await iconCount()).toBe(1);
  });

  it("子ども・家庭の削除と、卒団後の自動削除で画像も消える", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    await deleteChild(env.DB, s.sora);
    expect(await iconCount()).toBe(0);

    await postIcon(`/family/children/${s.ken}/icon`, jpeg(), await loginCookie(await makeGuardian(s.other)));
    await deleteFamily(env.DB, s.other);
    expect(await iconCount()).toBe(0);

    const f = await makeFamily("なかじま");
    const grad = await makeChild(f, { nameKana: "なかじま しょう", gender: "boy", graduationYear: 2025 });
    await postIcon(`/family/children/${grad}/icon`, jpeg(), await loginCookie(await makeGuardian(f)));
    await cleanup(env.DB, new Date("2026-05-01T03:00:00Z"));
    expect(await iconCount()).toBe(0);
  });
});

describe("画像を出す画面", () => {
  async function practice(): Promise<number> {
    await insertPractices(env.DB, [
      {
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
      },
    ]);
    return (await env.DB.prepare("SELECT id FROM practices").first<{ id: number }>())!.id;
  }

  it("練習の画面に参加予定の子が並び、画像のある子だけ画像が出る。欠席の子は欠席の一覧に画像つきで出る", async () => {
    const s = await setup();
    const p = await practice();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    await postIcon(`/family/children/${s.ken}/icon`, jpeg(), await loginCookie(await makeGuardian(s.other)));
    const app = testApp(new Date("2026-12-04T03:00:00Z"));
    await postForm(app, `/practices/${p}/absences`, { child_id: String(s.ken), kind: "absent", memo: "" }, await loginCookie(await makeGuardian(s.other)));
    const noIcon = await makeChild(s.mine, { nameKana: "たいら もり", gender: "girl", graduationYear: 2028 });

    const page = await (await app.request(`/practices/${p}`, { headers: { cookie: s.parent } }, env)).text();
    const attending = page.slice(page.indexOf("参加予定"));
    expect(attending).toContain(`src="/children/${s.sora}/icon?v=`);
    expect(attending).toContain("たいら もり");
    expect(attending).not.toContain(`/children/${noIcon}/icon`);
    expect(attending).not.toContain("おおの けん");
    const absent = page.slice(page.indexOf("欠席の連絡"), page.indexOf("参加予定"));
    expect(absent).toContain(`src="/children/${s.ken}/icon?v=`);
  });

  it("家庭の画面に自分の子の画像と登録の欄が出る", async () => {
    const s = await setup();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    const page = await (await testApp().request("/family", { headers: { cookie: s.parent } }, env)).text();
    expect(page).toContain(`src="/children/${s.sora}/icon?v=`);
    expect(page).toContain('accept="image/*"');
    expect(page).toContain(`action="/family/children/${s.sora}/icon/delete"`);
    expect(page).not.toContain("似顔絵");
    expect(page).toContain("お当番さんが顔・名前を覚えやすくする目的で、なるべく顔のアップショットの設定をお願いいたします。");
  });

  it("ホームと予定の一覧には画像を出さない", async () => {
    const s = await setup();
    await practice();
    await postIcon(`/family/children/${s.sora}/icon`, jpeg(), s.parent);
    for (const path of ["/", "/schedule?m=2026-12"]) {
      const page = await (await testApp().request(path, { headers: { cookie: s.parent } }, env)).text();
      expect(page).not.toContain("/icon");
    }
  });
});
